import type { Network } from "@/lib/network";
import type { Places } from "@/lib/trip";
import { Icon } from "./bits";
import { Shortcuts } from "./GoForm";
import { Button, Sign, T } from "./controls";
import { fonts } from "./theme";

export default function StartCard({ net, places, trip, onBack, onPlan, onNear, onPick }: {
  net: Network | null; places: Places; /** Where a trip that's still going ends. */ trip?: string | null; onBack?(): void; onPlan(): void; onNear(): void; onPick(id: string): void;
}) {
  return <Sign>
    <T accessibilityRole="header" style={{ fontFamily: fonts.heavy, fontSize: 46 }}>Where to?</T>
    <T>Pick a station, or type a place or address. We&apos;ll find the best train and tell you when to leave.</T>
    {trip && onBack && <Button primary onPress={onBack} label={`Back to my trip to ${trip}`} />}
    <Button primary={!trip} disabled={!net} onPress={onPlan} label={trip ? "Change my trip" : "Plan a trip"} />
    <Button disabled={!net} onPress={onNear} label="Find my closest station"><Icon name="spot" /></Button>
    {net && <Shortcuts net={net} places={places} onPick={onPick} />}
  </Sign>;
}
