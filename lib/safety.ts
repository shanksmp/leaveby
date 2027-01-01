// What to do when something is wrong on a train or platform. This only advises. Sharing with other riders is in reports.ts.
// From transitchicago.com/speakup and /safety, read 28 Dec 2026. Check again before changing any of it.

export type Danger = { id: string; title: string; /** now: call 911. ask: 911 if it feels unsafe, staff otherwise. later: nobody is in danger. */ level: "now" | "ask" | "later"; steps: string[]; /** How other riders see it when somebody shares it, or null when sharing could start a panic. Says what is happening, never who. */ share: string | null };
const INTERCOM = "On a train, press the intercom under the blue light to talk to the operator.";
const PLATFORM = "On a platform, use the emergency call box or tell a CTA worker.";
const AWAY = "Move away from them. At the next stop, change cars or get off, and stay near other people.";

export const DANGERS: Danger[] = [
  { id: "medical", title: "Someone is hurt or very ill", level: "now", steps: ["Call 911.", INTERCOM, PLATFORM, "Stay with them if it's safe, so help can find you."], share: "Someone hurt or ill" },
  { id: "violence", title: "A fight or a weapon", level: "now", steps: [AWAY, "Call 911 as soon as you're clear.", INTERCOM, PLATFORM], share: "Fight or weapon" },
  { id: "threat", title: "Someone is threatening me", level: "now", steps: [AWAY, "Call 911.", INTERCOM, "If that feels unsafe, get off at the next stop and tell a CTA worker."], share: "Someone making threats" },
  { id: "fire", title: "Fire or smoke", level: "now", steps: ["Move away from it.", "Call 911.", INTERCOM, "Follow the operator's instructions. Never step onto the tracks by yourself: the third rail carries 600 volts."], share: "Fire or smoke" },
  { id: "tracks", title: "Someone is on the tracks", level: "now", steps: ["Don't go down after them: the third rail carries 600 volts.", "Call 911.", PLATFORM, "Stand back from the platform edge."], share: "Someone on the tracks" },
  { id: "harassment", title: "Harassment", level: "ask", steps: ["If you feel unsafe, call 911.", AWAY, INTERCOM, "You can report it to CTA afterwards."], share: "Harassment" },
  { id: "noise", title: "Shouting or a disturbance", level: "ask", steps: ["Keep your distance and don't get involved.", "Change cars at the next stop if you'd feel better.", INTERCOM, "If it turns threatening, call 911."], share: "Shouting or a disturbance" },
  { id: "smoking", title: "Smoking or drug use", level: "ask", steps: ["Change cars at the next stop if the smoke bothers you.", INTERCOM, "If someone is unwell or you feel unsafe, call 911."], share: "Smoking or drug use" },
  { id: "theft", title: "Theft or pickpocketing", level: "ask", steps: ["Don't chase them.", "If they're still near you or threatening anyone, call 911.", "If they've gone, report it to the police by calling 311."], share: "Theft or pickpocketing" },
  { id: "bag", title: "An unattended bag or something odd", level: "ask", steps: ["Don't touch it, and move away.", INTERCOM, PLATFORM, "If it looks dangerous, call 911."], share: null },
  { id: "broken", title: "Something is broken or dirty", level: "later", steps: ["If it could hurt someone, tell a CTA worker or the operator now.", "Otherwise call CTA customer service."], share: "Something broken or dirty" },
];
export const CAR_NUMBER = "The 4-digit car number is inside, on the panel to the left of each set of doors, below the intercom.";
