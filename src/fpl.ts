// FPL reads + market outcomes. Everything that resolves a market goes through settled():
// the gameweek must be finished AND data_checked by FPL, and two reads spaced past the proxy
// cache must hash identically. The hash is the evidence written into the Squads memo.
import { createHash } from "node:crypto";
import { FPL_BASE } from "./config.js";
import type { MarketSpec } from "./markets.js";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
export const MAX_MEMBERS = 50; // one standings page; bigger leagues are refused, not truncated
const GAP_MS = Number(process.env.FPL_SETTLE_GAP_MS ?? 65_000); // > proxy s-maxage=60

const id = (n: number) => { if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`bad id ${n}`); return n; };

async function raw(path: string): Promise<string> {
  const r = await fetch(`${FPL_BASE}/${path}`, { headers: { "user-agent": UA, accept: "application/json" } });
  if (!r.ok) throw new Error(`fpl ${path}: ${r.status}`);
  return r.text();
}
export const get = async <T>(path: string): Promise<T> => JSON.parse(await raw(path)) as T;

interface Event { id: number; finished: boolean; data_checked: boolean; deadline_time: string }
interface Standings { league: { id: number; name: string }; standings: { has_next: boolean; results: { entry: number; entry_name: string; player_name: string; total: number }[] } }
interface History { current: { event: number; points: number; total_points: number; event_transfers_cost: number }[] }
interface Picks { picks: { element: number; multiplier: number; is_captain: boolean }[] }
interface Live { elements: { id: number; stats: { total_points: number; minutes: number } }[] }

export async function event(gw: number): Promise<Event> {
  const b = await get<{ events: Event[] }>("bootstrap-static/");
  const e = b.events.find((x) => x.id === id(gw));
  if (!e) throw new Error(`no gameweek ${gw}`);
  return e;
}

export async function members(league: number) {
  const s = await get<Standings>(`leagues-classic/${id(league)}/standings/?page_standings=1`);
  if (s.standings.has_next || s.standings.results.length > MAX_MEMBERS) throw new Error(`league ${league} over ${MAX_MEMBERS} members`);
  return { name: s.league.name, entries: s.standings.results };
}

// Net gameweek score as FPL shows it: points minus transfer hits.
export async function gwScore(entry: number, gw: number): Promise<number> {
  const h = await get<History>(`entry/${id(entry)}/history/`);
  const row = h.current.find((r) => r.event === gw);
  if (!row) throw new Error(`entry ${entry} has no gw ${gw}`);
  return row.points - row.event_transfers_cost;
}

// Season total as it stood after gameweek gw (pm-AMM markets run 30 days max, so season races close at a set gw).
export async function seasonTotal(entry: number, gw: number): Promise<number> {
  const h = await get<History>(`entry/${id(entry)}/history/`);
  const row = h.current.find((r) => r.event === gw);
  if (!row) throw new Error(`entry ${entry} has no gw ${gw}`);
  return row.total_points;
}

// After settlement FPL moves the armband to the vice if the captain did not play, so the
// pick holding multiplier >= 2 is whoever actually captained. Raw points, before the armband.
export async function captainPoints(entry: number, gw: number): Promise<number> {
  const p = await get<Picks>(`entry/${id(entry)}/event/${id(gw)}/picks/`);
  const cap = p.picks.find((x) => x.multiplier >= 2);
  if (!cap) return 0; // captain and vice both blanked: armband scored nothing
  const live = await get<Live>(`event/${gw}/live/`);
  const el = live.elements.find((x) => x.id === cap.element);
  if (!el) throw new Error(`element ${cap.element} missing from gw ${gw} live`);
  return el.stats.total_points;
}

// YES/NO for one market. Ties resolve NO everywhere except gw_top, where a shared top counts.
export async function outcome(s: MarketSpec): Promise<boolean> {
  switch (s.kind) {
    case "gw_top": {
      const { entries } = await members(s.league);
      if (!entries.some((e) => e.entry === s.entry)) throw new Error(`entry ${s.entry} not in league ${s.league}`);
      const scores = new Map<number, number>();
      for (const e of entries) scores.set(e.entry, await gwScore(e.entry, s.gw));
      const mine = scores.get(s.entry)!;
      return [...scores.values()].every((v) => v <= mine);
    }
    case "h2h": return (await gwScore(s.a, s.gw)) > (await gwScore(s.b, s.gw));
    case "captain10": return (await captainPoints(s.entry, s.gw)) >= 10;
    case "season_above": return (await seasonTotal(s.a, s.gw)) > (await seasonTotal(s.b, s.gw));
  }
}


// The only path to a resolve decision. Throws unless FPL has closed the books and two
// independent reads agree; returns the side plus sha256 of both the event flags and the answer.
export async function settled(s: MarketSpec, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {
  const read = async () => {
    const e = await event(s.gw);
    if (!e.finished || !e.data_checked) throw new Error(`gw ${e.id} not settled (finished=${e.finished} data_checked=${e.data_checked})`);
    return JSON.stringify({ spec: s, gw: e.id, finished: true, data_checked: true, yes: await outcome(s) });
  };
  const first = await read();
  await sleep(GAP_MS);
  const second = await read();
  if (first !== second) throw new Error("fpl reads disagree; not resolving");
  const yes = (JSON.parse(first) as { yes: boolean }).yes;
  return { side: (yes ? "yes" : "no") as "yes" | "no", evidence: createHash("sha256").update(first).digest("hex"), record: first };
}
