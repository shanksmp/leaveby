import { TextInput, View } from "react-native";
import { Pending, T, Tap } from "./controls";
import { colors as c, s } from "./theme";
import type { LineId } from "@/lib/types";
import { useCallback, useEffect, useContext, useMemo, useRef, useState } from "react";
import { findAddresses, loadStreets, looksLikeAddress, readAddress, type Address, type Street } from "@/lib/address";
import { LINES } from "@/lib/lines";
import { findPlaces, loadPlaces, looksLikePlace, type Place } from "@/lib/places";
import type { Network } from "@/lib/network";
import { findStations, plain } from "@/lib/search";
import { branchOf, fullName } from "@/lib/start";
import { LineDots } from "./bits";

/** A type-to-search list of stations and, where it helps, Chicago addresses and well-known places. Several stations share a name, so the line colours always show. */
export default function StationPicker({ net, label, value, onPick, autoFocus, hideLabel, addresses, fill }: {
  net: Network; label: string; value: string | null; onPick(id: string): void; autoFocus?: boolean; hideLabel?: boolean; /** Also take street addresses and the names of places. */ addresses?: boolean; /** A form field: a whole name typed counts as picked. */ fill?: boolean;
}) {
  const [query, setQuery] = useState<string | null>(null), input = useRef<React.ComponentRef<typeof TextInput>>(null);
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
  const open = query !== null, pending = useContext(Pending);
  const exact = useCallback(() => {
    const q = fill && query ? plain(query) : "";
    if (!q) return null;
    const same = net.stations.filter(s => plain(s.name) === q);
    if (same.length) return same.length === 1 ? same[0].id : null;
    const matches = Array.isArray(places) ? places.filter(p => p.names[0] === q) : [];
    const p = matches[0];
    return matches.length === 1 ? `${p.x},${p.y},${p.name}` : null;
  }, [fill, query, net, places]);
  useEffect(() => {
    if (!pending || !open) return;
    const read = () => ({ label, id: exact() });
    pending.current = read;
    return () => { if (pending.current === read) pending.current = null; };
  }, [pending, open, label, exact]);

  // A result owns the touch until onPress, even if native focus moved first.
  const pressing = useRef(false), blurred = useRef(false), picked = useRef(false);
  const leave = () => {
    if (picked.current) return;
    const id = exact();
    if (id) onPick(id);
    setQuery(null);
  };
  const pick = (id: string) => {
    picked.current = true;
    setQuery(null);
    input.current?.blur();
    onPick(id);
  };
  const option = (id: string, title: string, note: string, lines?: LineId[]) => (
    <Tap key={id} label={`${title}, ${note}`} selected={id === value} style={[s.row, s.item]}
      onPressIn={() => { pressing.current = true; }}
      onPressOut={() => {
        pressing.current = false;
        if (blurred.current) requestAnimationFrame(leave);
      }} onPress={() => pick(id)}>
      <View style={s.grow}><T style={s.semi}>{title}</T><T fine>{note}</T></View>
      {lines && <LineDots lines={lines} />}
    </Tap>
  );
  return <View style={s.stack}>
    {!hideLabel && <T style={s.semi}>{label}</T>}
    <View style={[s.row, { borderWidth: 1, borderColor: open ? c.blue : c.rule, borderRadius: 10, paddingHorizontal: 10 }]}>
      <TextInput ref={input} accessibilityRole="combobox" accessibilityLabel={label} accessibilityState={{ expanded: open }}
        style={[s.text, s.grow, { minHeight: 46, paddingVertical: 10 }]} multiline scrollEnabled={false} submitBehavior="submit"
        autoCorrect={false} autoComplete="off" autoFocus={autoFocus} returnKeyType="done" placeholderTextColor="#5f7078"
        placeholder={addresses ? "Type a station, place or address" : "Type a station"}
        value={query ?? (chosen ? fullName(chosen) : address) ?? ""}
        onFocus={() => { picked.current = pressing.current = blurred.current = false; setQuery(""); }}
        onChangeText={setQuery} onBlur={() => { blurred.current = true; if (!pressing.current) leave(); }}
        onSubmitEditing={() => all.length ? pick(all[0].id) : input.current?.blur()} />
      {!open && chosen && <LineDots lines={chosen.lines} />}
    </View>
    {open && <View>
      {homes.slice(0, 20).map(a => option(a.id, a.label, "Address, Chicago"))}
      {homes.length >= 20 && <T fine>Add the street name to shorten this list.</T>}
      {close && !homes.length && <T fine>Did you mean:</T>}
      {found.slice(0, Math.max(0, 20 - homes.length)).map(a => option(a.id, a.name,
        a.lines.map(l => LINES[l].name).join(", ") + (branchOf(a.id) ? `, ${branchOf(a.id)}` : ""), a.lines))}
      {spots.slice(0, Math.max(0, 20 - homes.length - found.length)).map(p => option(p.id, p.label, p.note))}
      {!all.length && <T fine>{!addresses ? <>No station matches “{query}”.</> : /^\s*\d+\s*$/.test(query) ? <>Now add the street name, such as {query.trim()} S Michigan Ave.</>
        : named && !places ? "Looking up places…" : named && places === "failed" ? "Places didn't load. Check your connection, or type a station or address."
        : !housey ? <>We can&apos;t find “{query}” in Chicago. Try its address, starting with the house number.</>
        : streets === "failed" ? "Addresses didn't load. Check your connection, or pick a station." : !streets ? "Looking up addresses…" : <>We can&apos;t find “{query}” in Chicago. Check the house number and the street name. Suburbs aren&apos;t included.</>}</T>}
    </View>}
  </View>;
}
