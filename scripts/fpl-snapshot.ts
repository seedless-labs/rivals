// FPL snapshot for the proxy fallback. FPL blocks cloud IPs (403) from time to time, so this runs from a
// home connection and writes the reads the site needs to web/public/fpl-snap/. api/fpl.ts serves them only
// when the live read fails, tagged x-fpl-source: snapshot. usage: LEAGUES=1757 npm run fpl:snapshot
import { mkdirSync, writeFileSync } from "node:fs";

const UPSTREAM = "https://fantasy.premierleague.com/api/";
const OUT = new URL("../web/public/fpl-snap/", import.meta.url);
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
export const snapKey = (path: string) => path.replace(/\/$/, "").replace(/[/?=&]/g, "_") + ".json";

const get = async (path: string) => {
  const r = await fetch(UPSTREAM + path, { headers: { "user-agent": UA, accept: "application/json" } });
  if (!r.ok) throw new Error(`fpl ${r.status} ${path}`);
  return r.json();
};
const put = (path: string, body: unknown) => writeFileSync(new URL(snapKey(path), OUT), JSON.stringify(body));

mkdirSync(OUT, { recursive: true });
const boot = await get("bootstrap-static/");
put("bootstrap-static/", { events: boot.events }); // the site reads only events; the full file is ~1.5 MB
const cur = boot.events.find((e: { is_current: boolean }) => e.is_current) ?? boot.events[0];
put(`fixtures/?event=${cur.id}`, await get(`fixtures/?event=${cur.id}`));

const leagues = (process.env.LEAGUES ?? "1757").split(",").map(Number).filter(Boolean);
let n = 0;
for (const id of leagues) {
  const s = await get(`leagues-classic/${id}/standings/`);
  put(`leagues-classic/${id}/standings/`, s);
  for (const m of s.standings.results as { entry: number }[]) { put(`entry/${m.entry}/history/`, await get(`entry/${m.entry}/history/`)); n++; }
}
writeFileSync(new URL("meta.json", OUT), JSON.stringify({ at: new Date().toISOString(), gw: cur.id, leagues }));
console.log(`fpl snapshot gw${cur.id}: ${leagues.length} league(s), ${n} entries`);
