"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { findAddresses, loadStreets, looksLikeAddress, readAddress, type Address, type Street } from "@/lib/address";
import { LINES } from "@/lib/lines";
import type { Network } from "@/lib/network";
import { findStations, plain } from "@/lib/search";
import { LineDots } from "./bits";

/** A type-to-search list of stations and, where it helps, Chicago addresses. Several stations share a name, so the line colours always show. */
export default function StationPicker({ net, label, value, onPick, autoFocus, hideLabel, addresses }: {
  net: Network; label: string; value: string | null; onPick(id: string): void; autoFocus?: boolean; hideLabel?: boolean; /** Also take street addresses. */ addresses?: boolean;
}) {
  const id = useId(), [query, setQuery] = useState<string | null>(null), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null);
  const chosen = value ? net.stations[net.byId.get(value) ?? -1] ?? null : null, address = value && !chosen ? readAddress(value)?.label : null;
  const [streets, setStreets] = useState<Street[] | "failed" | null>(null), housey = !!addresses && query !== null && looksLikeAddress(query);
  useEffect(() => { if (!housey || (streets && streets !== "failed")) return; let on = true; loadStreets().then((s) => on && setStreets(s), () => on && setStreets("failed")); return () => { on = false; }; }, [housey]); // eslint-disable-line react-hooks/exhaustive-deps
  const { found, close } = useMemo(() => (query === null ? { found: [], close: false } : findStations(net, query)), [net, query]);
  const homes = useMemo((): Address[] => (housey && Array.isArray(streets) ? findAddresses(streets, query!) : []), [housey, streets, query]);
  const all: { id: string }[] = [...homes, ...found];
  const pick = (i: number) => { const s = all[i]; if (s) { onPick(s.id); setQuery(null); } };
  const step = (d: number) => {
    const n = Math.max(0, Math.min(all.length - 1, at + d)); setAt(n);
    list.current?.querySelectorAll("[role=option]")[n]?.scrollIntoView({ block: "nearest" });
  };
  /** Typing a whole name and moving on counts as picking it, as long as only one station has that name. */
  const leave = () => { const same = query ? net.stations.filter((s) => plain(s.name) === plain(query)) : []; if (same.length === 1) onPick(same[0].id); setQuery(null); };
  const open = query !== null;
  return (
    <div className="picker">
      <label htmlFor={id} className={hideLabel ? "sr" : undefined}>{label}</label>
      <div className="picker-box">
        <input
          id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          aria-activedescendant={open && all[at] ? `${id}-${at}` : undefined} autoFocus={autoFocus}
          placeholder={addresses ? "Type a station or address" : "Type a station"} value={query ?? chosen?.name ?? address ?? ""}
          onFocus={() => { setQuery(""); setAt(0); }} onBlur={leave} onChange={(e) => { setQuery(e.target.value); setAt(0); }}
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
          {close && !homes.length && <li className="none" role="presentation">Did you mean:</li>}
          {found.map((s, k) => { const i = homes.length + k; return (
            <li key={s.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()}
              onClick={() => { pick(i); (document.activeElement as HTMLElement | null)?.blur(); }}>
              <span>{s.name}<small>{s.lines.map((l) => LINES[l].name).join(", ")}</small></span><LineDots lines={s.lines} />
            </li>
          ); })}
          {!all.length && <li className="none">{!housey ? <>No station matches “{query}”.{addresses && " For an address, start with the house number."}</>
            : streets === "failed" ? "Addresses didn't load. Check your connection, or pick a station." : !streets ? "Looking up addresses…" : <>No Chicago address matches “{query}”. Suburbs aren&apos;t included.</>}</li>}
        </ul>
      )}
    </div>
  );
}
