"use client";
import { useId, useMemo, useRef, useState } from "react";
import { LINES } from "@/lib/lines";
import type { Network } from "@/lib/network";
import { LineDots } from "./bits";

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A type-to-search station list. Several stations share a name, so the line colours always show. */
export default function StationPicker({ net, label, value, onPick, autoFocus, hideLabel }: {
  net: Network; label: string; value: string | null; onPick(id: string): void; autoFocus?: boolean; hideLabel?: boolean;
}) {
  const id = useId(), [query, setQuery] = useState<string | null>(null), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null);
  const chosen = value ? net.stations[net.byId.get(value)!] : null;
  const found = useMemo(() => {
    if (query === null) return [];
    const words = plain(query).split(" ").filter(Boolean);
    return net.stations.map((s) => ({ s, text: plain(`${s.name} ${s.lines.map((l) => LINES[l].name).join(" ")}`) }))
      .filter(({ text }) => words.every((w) => text.split(" ").some((t) => t.startsWith(w))))
      .sort((a, b) => Number(!a.text.startsWith(words[0] ?? "")) - Number(!b.text.startsWith(words[0] ?? ""))).map(({ s }) => s);
  }, [net, query]);
  const pick = (i: number) => { const s = found[i]; if (s) { onPick(s.id); setQuery(null); } };
  const step = (d: number) => {
    const n = Math.max(0, Math.min(found.length - 1, at + d)); setAt(n);
    list.current?.children[n]?.scrollIntoView({ block: "nearest" });
  };
  const open = query !== null;
  return (
    <div className="picker">
      <label htmlFor={id} className={hideLabel ? "sr" : undefined}>{label}</label>
      <div className="picker-box">
        <input
          id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" spellCheck={false}
          aria-activedescendant={open && found[at] ? `${id}-${found[at].id}` : undefined} autoFocus={autoFocus}
          placeholder="Type a station" value={query ?? chosen?.name ?? ""}
          onFocus={() => { setQuery(""); setAt(0); }} onBlur={() => setQuery(null)} onChange={(e) => { setQuery(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); step(1); } else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
            else if (e.key === "Enter" && open) { e.preventDefault(); pick(at); (e.target as HTMLElement).blur(); }
          }}
        />
        {!open && chosen && <LineDots lines={chosen.lines} />}
      </div>
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} ref={list}>
          {found.map((s, i) => (
            <li key={s.id} id={`${id}-${s.id}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()}
              onClick={() => { pick(i); (document.activeElement as HTMLElement | null)?.blur(); }}>
              <span>{s.name}<small>{s.lines.map((l) => LINES[l].name).join(", ")}</small></span><LineDots lines={s.lines} />
            </li>
          ))}
          {!found.length && <li className="none">No station matches “{query}”.</li>}
        </ul>
      )}
    </div>
  );
}
