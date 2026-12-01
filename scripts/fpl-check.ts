// FPL reads through the proxy on a finished gameweek: members, all four outcomes, settled() evidence,
// and refusal of an unsettled gameweek and an oversized league.
import { captainPoints, gwScore, members, outcome, seasonTotal, settled } from "../src/fpl.js";

const LEAGUE = Number(process.env.LEAGUE ?? 1757), GW = Number(process.env.GW ?? 12);
const m = await members(LEAGUE);
const [a, b] = m.entries;
console.log(m.name, m.entries.length, "members");
console.log("gw", GW, a.entry, await gwScore(a.entry, GW), "cap", await captainPoints(a.entry, GW), "|", b.entry, await gwScore(b.entry, GW), "cap", await captainPoints(b.entry, GW));
console.log("total", await seasonTotal(a.entry, GW), await seasonTotal(b.entry, GW));
for (const s of [
  { kind: "gw_top", league: LEAGUE, gw: GW, entry: a.entry },
  { kind: "h2h", league: LEAGUE, gw: GW, a: a.entry, b: b.entry },
  { kind: "captain10", league: LEAGUE, gw: GW, entry: a.entry },
] as const) console.log(s.kind, await outcome(s));
const st = await settled({ kind: "h2h", league: LEAGUE, gw: GW, a: a.entry, b: b.entry }, async () => {});
console.log("settled", st.side, st.evidence);
const must = async (label: string, f: () => Promise<unknown>) => {
  try { await f(); throw new Error(`SECURITY: ${label} accepted`); }
  catch (e) { if ((e as Error).message.startsWith("SECURITY")) throw e; console.log(label, "refused:", (e as Error).message); }
};
await must("unsettled gw", () => settled({ kind: "h2h", league: LEAGUE, gw: GW + 1, a: a.entry, b: b.entry }, async () => {}));
await must("total race before its gw", () => settled({ kind: "season_above", league: LEAGUE, gw: GW + 1, a: a.entry, b: b.entry }, async () => {}));
await must("big league", () => members(314));
console.log("FPL CHECK PASS");
