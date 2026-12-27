"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { findAddresses, loadStreets, looksLikeAddress, readAddress, type Address, type Street } from "@/lib/address";
import { LINES } from "@/lib/lines";
import { findPlaces, loadPlaces, looksLikePlace, type Place } from "@/lib/places";
import { flushSync } from "react-dom";
import type { Network } from "@/lib/network";
import { findStations, plain } from "@/lib/search";
import { branchOf, fullName } from "@/lib/start";
import { LineDots } from "./bits";

/** A type-to-search list of stations and, where it helps, Chicago addresses and well-known places. Several stations share a name, so the line colours always show. */
export default function StationPicker({ net, label, value, onPick, autoFocus, hideLabel, addresses, fill }: {
  net: Network; label: string; value: string | null; onPick(id: string): void; autoFocus?: boolean; hideLabel?: boolean; /** Also take street addresses and the names of places. */ addresses?: boolean; /** A form field: a whole name typed counts as picked. */ fill?: boolean;
}) {
  const id = useId(), [query, setQuery] = useState<string | null>(null), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null);
  const chosen = value ? net.stations[net.byId.get(value) ?? -1] ?? null : null, address = value && !chosen ? readAddress(value)?.label : null;
  const [streets, setStreets] = useState<Street[] | "failed" | null>(null), housey = !!addresses && query !== null && looksLikeAddress(query);
  useEffect(() => { if (!housey || (streets && streets !== "failed")) return; let on = true; loadStreets().then((s) => on && setStreets(s), () => on && setStreets("failed")); return () => { on = false; }; }, [housey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [places, setPlaces] = useState<Place[] | "failed" | null>(null), named = !!addresses && query !== null && !housey && looksLikePlace(query);
  useEffect(() => { if (!named || (places && places !== "failed")) return; let on = true; loadPlaces(net.stations).then((p) => on && setPlaces(p), () => on && setPlaces("failed")); return () => { on = false; }; }, [named]); // eslint-disable-line react-hooks/exhaustive-deps
  // Stations come first. A place that fits as typed beats a station that is only spelt alike, and the other way round.
  const { found, spots, close } = useMemo(() => {
    const s = query === null ? { found: [], close: false } : findStations(net, query), p = named && Array.isArray(places) ? findPlaces(places, query!) : { found: [], close: false };
    // Once a station's whole name is typed, hotels and schools named after it would only be in the way.
    if (s.found.some((f) => plain(f.name) === plain(query!))) return { found: s.found, spots: [], close: false };
    const fits = p.found.length > 0 && !p.close;
    return { found: s.close && fits ? [] : s.found, spots: p.close && s.found.length ? [] : p.found, close: !fits && (s.close || (p.close && !s.found.length)) };
  }, [net, query, named, places]);
  const homes = useMemo((): Address[] => (housey && Array.isArray(streets) ? findAddresses(streets, query!) : []), [housey, streets, query]);
  const all: { id: string }[] = [...homes, ...found, ...spots];
  const pick = (i: number) => { const s = all[i]; if (s) { typed.current = null; onPick(s.id); setQuery(null); } };
  const step = (d: number) => {
    const n = Math.max(0, Math.min(all.length - 1, at + d)); setAt(n);
    list.current?.querySelectorAll("[role=option]")[n]?.scrollIntoView({ block: "nearest" });
  };
  // The list closes when you move on. If a tap did that, it waits for the tap to finish: closing sooner would slide the button away from under it.
  const typed = useRef<string | null>(null), pressed = useRef(false), leaving = useRef(false); typed.current = query;
  const leave = () => {
    leaving.current = false; const q = typed.current; typed.current = null;
    // In the trip form, typing a whole name counts as picking it, as long as only one station or place has that name.
    const same = fill && q ? net.stations.filter((s) => plain(s.name) === plain(q)) : [];
    const place = fill && q && !same.length && Array.isArray(places) ? places.filter((p) => p.names[0] === plain(q)) : [];
    if (same.length === 1) onPick(same[0].id); else if (place.length === 1) onPick(`${place[0].x},${place[0].y},${place[0].name}`);
    setQuery(null);
  };
  const last = useRef(leave); last.current = leave;
  useEffect(() => {
    let wait = 0;
    const down = () => { pressed.current = true; clearTimeout(wait); };
    const done = (e?: Event) => {
      pressed.current = false; clearTimeout(wait);
      // iPhones leave the text box before they report the tap. A tap on a choice must reach it, so the list may not close first.
      if (e && list.current?.contains(e.target as Node) && (e.target as Element).closest("[role=option]")) { leaving.current = false; return; }
      if (leaving.current) flushSync(() => last.current());
    };
    const up = () => { wait = window.setTimeout(() => done(), 400); }; // a drag, or a press that never became a click
    addEventListener("pointerdown", down, true); addEventListener("click", done, true); addEventListener("pointerup", up, true); addEventListener("pointercancel", up, true);
    return () => { clearTimeout(wait); removeEventListener("pointerdown", down, true); removeEventListener("click", done, true); removeEventListener("pointerup", up, true); removeEventListener("pointercancel", up, true); };
  }, []);
  const open = query !== null;
  return (
    <div className="picker">
      <label htmlFor={id} className={hideLabel ? "sr" : undefined}>{label}</label>
      <div className="picker-box">
        <input
          id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          aria-activedescendant={open && all[at] ? `${id}-${at}` : undefined} autoFocus={autoFocus}
          placeholder={addresses ? "Type a station, place or address" : "Type a station"} value={query ?? (chosen ? fullName(chosen) : address) ?? ""}
          onFocus={() => { leaving.current = false; setQuery(""); setAt(0); }} onBlur={() => { if (pressed.current && typed.current !== null) leaving.current = true; else leave(); }} onChange={(e) => { setQuery(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); step(1); } else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
            else if (e.key === "Enter" && open) { e.preventDefault(); pick(at); (e.target as HTMLElement).blur(); }
          }}
        />
        {!open && chosen && <LineDots lines={chosen.lines} />}
      </div>
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} ref={list}>
          {homes.map((a, i) => (
            <li key={a.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()}
              onClick={() => { pick(i); (document.activeElement as HTMLElement | null)?.blur(); }}>
              <span>{a.label}<small>Address, Chicago</small></span>
            </li>
          ))}
          {homes.length >= 20 && <li className="none" role="presentation">Add the street name to shorten this list.</li>}
          {close && !homes.length && <li className="none" role="presentation">Did you mean:</li>}
          {found.map((s, k) => { const i = homes.length + k; return (
            <li key={s.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()}
              onClick={() => { pick(i); (document.activeElement as HTMLElement | null)?.blur(); }}>
              <span>{s.name}<small>{s.lines.map((l) => LINES[l].name).join(", ")}{branchOf(s.id) && `, ${branchOf(s.id)}`}</small></span><LineDots lines={s.lines} />
            </li>
          ); })}
          {spots.map((p, k) => { const i = homes.length + found.length + k; return (
            <li key={p.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()}
              onClick={() => { pick(i); (document.activeElement as HTMLElement | null)?.blur(); }}>
              <span>{p.label}<small>{p.note}</small></span>
            </li>
          ); })}
          {!all.length && <li className="none">{!addresses ? <>No station matches “{query}”.</> : /^\s*\d+\s*$/.test(query) ? <>Now add the street name, such as {query.trim()} S Michigan Ave.</>
            : named && !places ? "Looking up places…" : named && places === "failed" ? "Places didn't load. Check your connection, or type a station or address."
            : !housey ? <>We can&apos;t find “{query}” in Chicago. Try its address, starting with the house number.</>
            : streets === "failed" ? "Addresses didn't load. Check your connection, or pick a station." : !streets ? "Looking up addresses…" : <>We can&apos;t find “{query}” in Chicago. Check the house number and the street name. Suburbs aren&apos;t included.</>}</li>}
        </ul>
      )}
    </div>
  );
}
