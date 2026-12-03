// practice mode: free picks on any fpl league, no wallet. prices come from a form model
// (season average + this week's live points), stakes are play coins kept in this browser,
// and picks settle from fpl's own numbers once the gameweek is final.
// All FPL text is user content: it only ever reaches the DOM through textContent.

type Row = { rank: number; entry: number; entry_name: string; player_name: string; event_total: number; total: number };
type Ev = { id: number; finished: boolean; data_checked: boolean; is_current: boolean; is_next: boolean };
type Kind = "h2h" | "top";
type PM = { id: string; kind: Kind; ev: number; a: Row; b?: Row; p: number };
type Pick = { id: string; league: number; ev: number; kind: Kind; a: number; b?: number; an: string; bn?: string; side: "yes" | "no"; stake: number; price: number; at: number; won?: boolean; paid?: number };
type Store = { bal: number; picks: Pick[] };

const KEY = "rivals.practice.v1";
const START = 100;
const SD = 16; // one manager's weekly points spread
const SIMS = 3000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}
const initials = (s: string) => { const w = s.trim().split(/\s+/).filter(Boolean); return ((w[0]?.[0] ?? "?") + (w[1]?.[0] ?? w[0]?.[1] ?? "")).toUpperCase(); };
const coins = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en", { maximumFractionDigits: 1 });
const clamp = (p: number) => Math.min(0.97, Math.max(0.03, p));

function load(): Store {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? ""); if (Number.isFinite(s?.bal) && Array.isArray(s?.picks)) return s; } catch { /* fresh */ }
  return { bal: START, picks: [] };
}
const save = (s: Store) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: session only */ } };

async function fj<T>(path: string): Promise<T> {
  const r = await fetch(`/api/fpl/${path}`);
  if (!r.ok) throw new Error(`fpl ${r.status}`);
  return r.json() as Promise<T>;
}

let events: Ev[] | null = null;
async function getEvents(): Promise<Ev[]> {
  if (!events) events = (await fj<{ events: Ev[] }>("bootstrap-static/")).events.map((e) => ({ id: e.id, finished: e.finished, data_checked: e.data_checked, is_current: e.is_current, is_next: e.is_next }));
  return events;
}

// which week picks are for, and how much of it is already played
async function target(): Promise<{ ev: number; live: boolean; played: number; progress: number } | null> {
  const evs = await getEvents();
  const cur = evs.find((e) => e.is_current), next = evs.find((e) => e.is_next);
  if (cur && !cur.finished) {
    const fx = await fj<{ finished: boolean; finished_provisional: boolean }[]>(`fixtures/?event=${cur.id}`).catch(() => []);
    const done = fx.filter((f) => f.finished || f.finished_provisional).length;
    return { ev: cur.id, live: true, played: Math.max(1, cur.id - 1), progress: fx.length ? done / fx.length : 0 };
  }
  if (next) return { ev: next.id, live: false, played: Math.max(1, cur?.id ?? 1), progress: 0 };
  return null; // season over
}

function mulberry(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// simulate the rest of the week for every manager; seeded so prices hold steady between reloads
function simulate(rows: Row[], t: { ev: number; live: boolean; played: number; progress: number }, league: number) {
  const mean = rows.reduce((s, r) => s + r.total, 0) / rows.length / t.played;
  const left = 1 - t.progress;
  const rnd = mulberry(league * 131 + t.ev * 7 + Math.round(t.progress * 20));
  const n = rows.length, S = new Float32Array(n * SIMS);
  for (let i = 0; i < n; i++) {
    const form = 0.7 * (rows[i].total / t.played) + 0.3 * mean;
    const base = (t.live ? rows[i].event_total : 0) + form * left;
    const sd = SD * Math.sqrt(left);
    for (let k = 0; k < SIMS; k++) {
      const z = Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
      S[i * SIMS + k] = Math.round(base + sd * z);
    }
  }
  const top = new Map<number, number>();
  const wins = new Array(n).fill(0);
  for (let k = 0; k < SIMS; k++) {
    let m = -Infinity;
    for (let i = 0; i < n; i++) m = Math.max(m, S[i * SIMS + k]);
    for (let i = 0; i < n; i++) if (S[i * SIMS + k] === m) wins[i]++; // a shared top counts
  }
  rows.forEach((r, i) => top.set(r.entry, wins[i] / SIMS));
  const h2h = (i: number, j: number) => { let w = 0; for (let k = 0; k < SIMS; k++) if (S[i * SIMS + k] > S[j * SIMS + k]) w++; return w / SIMS; }; // ties resolve no
  return { top, h2h };
}

function markets(rows: Row[], t: NonNullable<Awaited<ReturnType<typeof target>>>, league: number): PM[] {
  const sim = simulate(rows, t, league);
  const pairs: PM[] = [];
  for (let i = 0; i + 1 < Math.min(rows.length, 12); i++) {
    const a = rows[i], b = rows[i + 1];
    pairs.push({ id: `h2h-${t.ev}-${a.entry}-${b.entry}`, kind: "h2h", ev: t.ev, a, b, p: clamp(sim.h2h(i, i + 1)) });
  }
  pairs.sort((x, y) => Math.abs(x.p - 0.5) - Math.abs(y.p - 0.5)); // tightest rivalry first
  const tops = [...rows].sort((x, y) => sim.top.get(y.entry)! - sim.top.get(x.entry)!).slice(0, 3)
    .map((a): PM => ({ id: `top-${t.ev}-${a.entry}`, kind: "top", ev: t.ev, a, p: clamp(sim.top.get(a.entry)!) }));
  return [...pairs.slice(0, 1), ...tops, ...pairs.slice(1, 3)];
}

// ---- settlement from fpl's history endpoint (points net of transfer hits) ----
async function weekPoints(entry: number, ev: number): Promise<number | null> {
  const h = await fj<{ current: { event: number; points: number; event_transfers_cost: number }[] }>(`entry/${entry}/history/`);
  const w = h.current.find((x) => x.event === ev);
  return w ? w.points - w.event_transfers_cost : null;
}

async function settle(store: Store, rows: Row[], league: number): Promise<number> {
  const evs = await getEvents();
  const final = new Set(evs.filter((e) => e.finished && e.data_checked).map((e) => e.id));
  let n = 0;
  for (const p of store.picks) {
    if (p.won !== undefined || p.league !== league || !final.has(p.ev)) continue;
    let yes: boolean | null = null;
    if (p.kind === "h2h" && p.b) {
      const [a, b] = await Promise.all([weekPoints(p.a, p.ev), weekPoints(p.b, p.ev)]);
      if (a !== null && b !== null) yes = a > b;
    } else if (p.kind === "top") {
      const pts = await Promise.all(rows.map((r) => weekPoints(r.entry, p.ev).catch(() => null)));
      const mine = pts[rows.findIndex((r) => r.entry === p.a)];
      const max = Math.max(...pts.map((x) => x ?? -Infinity));
      if (mine !== null && mine !== undefined) yes = mine === max;
    }
    if (yes === null) continue;
    p.won = (p.side === "yes") === yes;
    p.paid = p.won ? p.stake / p.price : 0;
    store.bal += p.paid;
    n++;
  }
  if (n) save(store);
  return n;
}

// ---- render ----
export async function renderPractice(o: { league: number; rows: Row[]; root: HTMLElement; count: HTMLElement; toast: (m: string) => void; focus: string | null }) {
  const { league, rows, root } = o;
  if (rows.length < 2) { root.replaceChildren(el("div", { class: "empty" }, "this league needs at least two teams")); return; }
  root.replaceChildren(el("div", { class: "empty" }, "pricing this week…"));
  const store = load();
  const t = await target().catch(() => null);
  if (!t) { root.replaceChildren(el("div", { class: "empty" }, "the season is over. practice picks open again in august")); return; }
  const settled = await settle(store, rows, league).catch(() => 0);
  if (settled) o.toast(`${settled} practice pick${settled > 1 ? "s" : ""} settled from fpl`);

  const ms = markets(rows, t, league);
  o.count.textContent = `${ms.length} free picks`;
  const wallet = el("div", { class: "pr-bal" });
  const mine = el("div", { class: "pr-mine" });
  const paintMine = () => {
    const open = store.picks.filter((p) => p.won === undefined).reduce((s, p) => s + p.stake, 0);
    wallet.replaceChildren(el("b", {}, coins(store.bal)), el("span", {}, ` coins to play${open ? ` · ${coins(open)} on open picks` : ""}`));
    const list = store.picks.filter((p) => p.league === league).slice(-6).reverse();
    mine.replaceChildren(...(list.length ? list.map((p) => el("div", { class: "pr-row" },
      el("span", {}, el("small", {}, `${p.side} · `), p.kind === "h2h" ? `${p.an} beats ${p.bn}` : `${p.an} tops week ${p.ev}`),
      el("span", { class: p.won === undefined ? "" : p.won ? "won" : "lost" }, p.won === undefined ? `${coins(p.stake)} → ${coins(p.stake / p.price)}` : p.won ? `won ${coins(p.paid!)}` : "lost"))) : [el("small", {}, "no picks yet. make one below, it costs nothing.")]));
  };
  const reset = el("button", { class: "pr-reset", type: "button" }, "reset coins");
  reset.addEventListener("click", () => { store.bal = START; store.picks = []; save(store); paintMine(); cards.forEach((c) => c.paint()); });

  const head = el("div", { class: "pr-head" },
    el("div", {}, el("p", { class: "pr-t" }, "practice picks: free, no wallet"),
      el("p", { class: "pr-s" }, `you get ${START} play coins. each % comes from team form${t.live ? " and this week's live points" : ""}. picks settle by themselves from fpl when week ${t.ev} is final.`)),
    el("div", { class: "pr-side" }, wallet, reset), mine);

  const cards = ms.map((m, i) => card(m, i === 0, { league, store, toast: o.toast, onPick: paintMine }));
  root.replaceChildren(head, ...cards.map((c) => c.node));
  paintMine();

  if (o.focus) {
    const hit = cards.find((c) => c.node.dataset.pm === o.focus);
    if (hit) { hit.node.classList.add("hl"); setTimeout(() => hit.node.scrollIntoView({ behavior: "smooth", block: "center" }), 200); }
  }
}

function card(m: PM, spot: boolean, ctx: { league: number; store: Store; toast: (s: string) => void; onPick: () => void }) {
  let side: "yes" | "no" = "yes";
  const name = (r: Row) => r.entry_name;
  const sideEl = (r: Row, right = false) => el("div", { class: right ? "side r" : "side" }, el("span", { class: "badge", "aria-hidden": "true" }, initials(name(r))), el("div", { class: "tname" }, name(r), el("small", {}, r.player_name)));
  const q = m.kind === "h2h"
    ? [el("b", {}, name(m.a)), " outscores ", el("b", {}, name(m.b!)), ` in gameweek ${m.ev}`]
    : [el("b", {}, name(m.a)), ` finishes top of the league in gameweek ${m.ev}`];
  const pct = Math.round(m.p * 100);
  const amount = el("input", { type: "number", min: "1", max: "100", step: "1", value: "10", inputmode: "numeric", "aria-label": "stake in play coins" }) as HTMLInputElement;
  const pick = (s: "yes" | "no") => {
    const b = el("button", { class: `pick ${s}`, type: "button", "aria-pressed": String(s === side) }, el("span", {}, s), el("b", {}, `${s === "yes" ? pct : 100 - pct}%`));
    b.addEventListener("click", () => { side = s; paint(); });
    return b;
  };
  const yes = pick("yes"), no = pick("no");
  const quick = (n: number) => { const b = el("button", { class: "qk", type: "button" }, String(n)); b.addEventListener("click", () => { amount.value = String(n); paint(); }); return b; };
  const cta = el("button", { class: "cta", type: "button" }) as HTMLButtonElement;
  const status = el("div", { class: "status" });
  const share = el("button", { class: "pr-share", type: "button" }, "send to your league");
  const existing = () => ctx.store.picks.find((p) => p.id === m.id && p.league === ctx.league);

  function paint() {
    yes.setAttribute("aria-pressed", String(side === "yes"));
    no.setAttribute("aria-pressed", String(side === "no"));
    const price = side === "yes" ? m.p : 1 - m.p;
    const amt = Math.floor(Number(amount.value));
    const had = existing();
    if (had) {
      cta.disabled = true;
      cta.replaceChildren(had.won === undefined ? `you picked ${had.side}` : had.won ? `you won ${coins(had.paid!)}` : "this one missed");
      status.textContent = had.won === undefined ? `${coins(had.stake)} coins in, wins ${coins(had.stake / had.price)} if right. settles from fpl after week ${m.ev}` : "settled from fpl";
      return;
    }
    cta.disabled = !(amt > 0) || amt > ctx.store.bal;
    cta.replaceChildren(el("span", {}, `pick ${side} · ${amt > 0 ? amt : 0} coins`), el("em", {}, amt > 0 ? `wins ${coins(amt / price)}` : ""));
    status.textContent = amt > ctx.store.bal ? `you have ${coins(ctx.store.bal)} coins` : `put ${amt > 0 ? amt : 0} in, get ${coins(Math.max(0, amt) / price)} back if ${side} is right`;
  }

  amount.addEventListener("input", paint);
  cta.addEventListener("click", () => {
    const amt = Math.floor(Number(amount.value));
    if (!(amt > 0) || amt > ctx.store.bal || existing()) return;
    ctx.store.bal -= amt;
    ctx.store.picks.push({ id: m.id, league: ctx.league, ev: m.ev, kind: m.kind, a: m.a.entry, b: m.b?.entry, an: name(m.a), bn: m.b ? name(m.b) : undefined, side, stake: amt, price: side === "yes" ? m.p : 1 - m.p, at: Date.now() });
    save(ctx.store);
    ctx.toast(`picked ${side} on ${m.kind === "h2h" ? `${name(m.a)} vs ${name(m.b!)}` : name(m.a)}. now send it to your league`);
    ctx.onPick();
    paint();
  });
  share.addEventListener("click", async () => {
    const url = `${location.origin}${location.pathname}?league=${ctx.league}&m=${encodeURIComponent(m.id)}`;
    const text = m.kind === "h2h"
      ? `${name(m.a)} vs ${name(m.b!)} this week: ${pct}% say ${name(m.a)} wins. what's your call?`
      : `${pct}% say ${name(m.a)} tops our league this week. what's your call?`;
    try {
      if (navigator.share) await navigator.share({ text, url });
      else { await navigator.clipboard.writeText(`${text} ${url}`); ctx.toast("copied. paste it in your league chat"); }
    } catch { /* share sheet closed */ }
  });

  const node = el("article", { class: `card pr${spot ? " spot" : ""}`, "data-pm": m.id, "data-entries": [m.a.entry, m.b?.entry].filter(Boolean).join(",") },
    el("div", { class: "card-top" }, el("span", { class: "tag" }, spot ? "closest race this week" : m.kind === "h2h" ? "head to head" : "top of the week"), el("span", { class: "chip live" }, "free practice")),
    m.b ? el("div", { class: "match" }, sideEl(m.a), el("span", { class: "vs" }, "vs"), sideEl(m.b, true)) : el("div", { class: "match" }, sideEl(m.a)),
    el("p", { class: "q" }, ...q),
    el("div", { class: "price" }, el("div", {}, el("div", { class: "big" }, String(pct), el("small", {}, "%")), el("div", { class: "lbl" }, "chance yes · from form"))),
    el("div", { class: "odds" }, yes, no),
    el("div", { class: "stake" }, el("label", { class: "amt" }, amount, el("span", {}, "coins")), quick(5), quick(10), quick(25)),
    cta, status, share);
  paint();
  return { node, paint };
}
