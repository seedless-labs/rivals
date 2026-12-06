// rivals page: paste a classic league id, see its markets, trade, watch settlement.
// All FPL text is user content: it only ever reaches the DOM through textContent.
import { Buffer } from "buffer";
(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer;
import { Connection, PublicKey } from "@solana/web3.js";
import type { SwapDirection } from "@pm-amm/sdk";
import { chainNow, claims, explorer, marketView, proposals, readClient, type ClaimView, type MarketView, type ProposalView, type Registry } from "./chain.js";
import { burner, devnetWallet, send, solflare, usdcBalance, type Signer } from "./wallet.js";
import { usdcFor } from "../src/ids.js";
import { swapIxs } from "../src/swap.js";
import { quote, type PoolState } from "../src/price.js";
import { renderPractice } from "./practice.js";

const qs = new URLSearchParams(location.search);
const NET_RAW = qs.get("net") ?? import.meta.env.VITE_NET ?? "fork";
const NET: "fork" | "devnet" | "mainnet" = NET_RAW === "mainnet" || NET_RAW === "devnet" ? NET_RAW : "fork";
const USDC_NET = usdcFor(NET);
const RPC = qs.get("rpc") ?? import.meta.env.VITE_RPC ?? (NET === "fork" ? "http://127.0.0.1:8899" : NET === "devnet" ? "https://api.devnet.solana.com" : "https://api.mainnet-beta.solana.com");
const SLIPPAGE = 0.95; // trade fails rather than fill under 95% of the quoted output

const conn = new Connection(RPC, "confirmed");
const amm = readClient(conn, USDC_NET);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let reg: Registry | null = null;
let signer: Signer | null = null;
let offset = 0; // chain time minus local time, seconds
const views = new Map<string, MarketView>();
let props: ProposalView[] = [];
let claimed = new Map<string, ClaimView>();

const now = () => Math.floor(Date.now() / 1000) + offset;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k); // strings become text nodes
  return e;
}

let toastTimer = 0;
function toast(msg: string, link?: string) {
  const t = $("toast");
  t.replaceChildren(msg, ...(link ? [" ", el("a", { href: link, target: "_blank", rel: "noopener" }, "view")] : []));
  t.style.display = "block";
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.style.display = "none"), 6000);
}

const hms = (s: number) => {
  s = Math.max(0, Math.floor(s));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (d ? `${d}d ` : "") + `${pad(h)}:${pad(m)}:${pad(r)}`;
};

type Market = Registry["markets"][number];
const mgr = (entry: unknown) => reg?.managers.find((m) => m.entry === entry);
function team(entry: unknown) { return mgr(entry)?.team ?? `#${String(entry)}`; }

const KIND: Record<string, string> = { gw_top: "top of league", h2h: "head to head", captain10: "captain 10+", season_above: "season race" };
const entriesOf = (spec: Market["spec"]) => { const s = spec as Record<string, unknown>; return [s.entry, s.a, s.b].filter((x) => x !== undefined) as number[]; };

function initials(name: string) { const w = name.trim().split(/\s+/).filter(Boolean); return ((w[0]?.[0] ?? "?") + (w[1]?.[0] ?? w[0]?.[1] ?? "")).toUpperCase(); }
function badge(entry: number) { return el("span", { class: "badge", "aria-hidden": "true" }, initials(team(entry))); }
function side(entry: number, right = false) {
  return el("div", { class: right ? "side r" : "side" }, badge(entry), el("div", { class: "tname" }, team(entry), el("small", {}, mgr(entry)?.player ?? "")));
}

function question(spec: Market["spec"]): (Node | string)[] {
  const s = spec as Record<string, unknown>;
  const b = (e: unknown) => el("b", {}, team(e));
  switch (spec.kind) {
    case "gw_top": return [b(s.entry), ` finishes top of the league in gameweek ${s.gw}`];
    case "h2h": return [b(s.a), " outscores ", b(s.b), ` in gameweek ${s.gw}`];
    case "captain10": return [b(s.entry), `'s captain scores 10+ points in gameweek ${s.gw}`];
    case "season_above": return [b(s.a), " is ahead of ", b(s.b), ` on total points after gameweek ${s.gw}`];
    default: return [spec.kind];
  }
}

// ---- league table (live from FPL via the proxy) ----
interface Standings { league: { name: string }; standings: { results: { rank: number; entry: number; entry_name: string; player_name: string; event_total: number; total: number }[] } }

let focus: number | null = null; // standings row filter
let retry: ReturnType<typeof setTimeout> | undefined;
const DEMO_LEAGUE = 1757;

async function openLeague(id: number) {
  const note = $("league-note");
  note.textContent = "loading league…";
  clearTimeout(retry);
  const r = await fetch(`/api/fpl/leagues-classic/${id}/standings/`);
  if (r.status === 503 || r.status === 502) {
    note.textContent = id === DEMO_LEAGUE ? "fpl is updating the game right now. retrying in 30s…" : `fpl isn't answering our server right now. try the demo league ${DEMO_LEAGUE}, or wait, retrying in 30s…`;
    retry = setTimeout(() => openLeague(id).catch(() => {}), 30_000);
    return;
  }
  if (!r.ok) { note.textContent = `fpl said ${r.status} for league ${id}`; return; }
  const s = (await r.json()) as Standings;
  const res = s.standings.results;
  const topGw = Math.max(...res.map((x) => x.event_total));
  const rows = res.map((x) => {
    const tr = el("tr", { "data-entry": String(x.entry), class: [x.rank === 1 ? "lead" : "", x.event_total === topGw ? "hot" : ""].join(" ").trim() },
      el("td", { class: "rk" }, String(x.rank)),
      el("td", { class: "tm" }, el("b", {}, x.entry_name), el("small", {}, x.player_name)),
      el("td", { class: "n gw" }, String(x.event_total)),
      el("td", { class: "n tot" }, String(x.total)));
    tr.addEventListener("click", () => { focus = focus === x.entry ? null : x.entry; applyFocus(); });
    return tr;
  });
  const aside = $("table");
  aside.hidden = false;
  aside.replaceChildren(
    el("div", { class: "st-head" }, el("h3", {}, "standings"), el("span", {}, `${res.length} managers`)),
    el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, ""), el("th", {}, "team"), el("th", { class: "n" }, "gw"), el("th", { class: "n" }, "total"))), el("tbody", {}, ...rows)),
    el("div", { class: "st-foot" }, "live from fpl. tap a team to see its markets. ● top gameweek score"));
  const lname = s.league.name.toLowerCase();
  history.replaceState(null, "", `?${new URLSearchParams({ ...Object.fromEntries(qs), league: String(id) })}`);

  if (!reg || reg.league !== id) {
    $("eyebrow").textContent = `now showing: ${lname} · league ${id}`;
    note.textContent = "";
    await renderPractice({ league: id, rows: res, root: $("markets"), count: $("mkt-count"), toast, focus: qs.get("m") })
      .catch(() => $("markets").replaceChildren(el("div", { class: "empty" }, "could not price this week. try again in a minute")));
    applyFocus();
    return;
  }
  $("eyebrow").textContent = `now showing: ${lname} · week ${reg.gw} · league ${id}`;
  note.textContent = "";
  $("mkt-count").textContent = `${reg.markets.length} open`;
  renderCards();
  await refresh();
}

function applyFocus() {
  document.querySelectorAll<HTMLTableRowElement>("tr[data-entry]").forEach((tr) => tr.classList.toggle("sel", Number(tr.dataset.entry) === focus));
  document.querySelectorAll<HTMLElement>(".card").forEach((c) => (c.hidden = focus !== null && !(c.dataset.entries ?? "").split(",").includes(String(focus))));
  if (reg && document.querySelector(".card:not(.pr)")) $("mkt-count").textContent = focus === null ? `${reg.markets.length} open` : `${team(focus)} · tap again to clear`;
}

// ---- market cards ----
// Live yes-price history per market (this session), drawn as a sparkline; the big number flashes on each move.
const ticks = new Map<string, number[]>();
const SVG = "http://www.w3.org/2000/svg";
function spark() {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("class", "spark"); s.setAttribute("viewBox", "0 0 120 44"); s.setAttribute("aria-hidden", "true"); s.dataset.f = "spark";
  for (const c of ["area", ""]) { const p = document.createElementNS(SVG, "path"); if (c) p.setAttribute("class", c); s.appendChild(p); }
  return s;
}
function drawSpark(svg: SVGSVGElement, pts: number[]) {
  svg.style.visibility = pts.length > 1 ? "visible" : "hidden";
  const xs = pts.length > 1 ? pts : [pts[0] ?? 0.5, pts[0] ?? 0.5];
  const lo = Math.min(...xs) - 0.02, hi = Math.max(...xs) + 0.02;
  const P = xs.map((v, i) => [(i / (xs.length - 1)) * 116 + 2, 40 - ((v - lo) / (hi - lo || 1)) * 36] as const);
  const line = P.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const [area, path] = svg.querySelectorAll("path");
  path.setAttribute("d", line);
  area.setAttribute("d", `${line} L118 44 L2 44 Z`);
}
const picked = new Map<string, "yes" | "no">();
const viaProgram = () => !!reg?.resolver.program;
const STEPS_SQUADS = ["trading", "gw done", "proposed", "2 of 3 signed", "settled"];
const STEPS_PROGRAM = ["trading", "gw done", "result posted", "challenge window", "settled"];
const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

function renderCards() {
  if (!reg) return;
  $("markets").replaceChildren(...reg.markets.map((m) => {
    picked.set(m.market, "yes");
    const ents = entriesOf(m.spec);
    const two = (m.spec.kind === "h2h" || m.spec.kind === "season_above") && ents.length === 2;
    const amount = el("input", { type: "number", min: "0.1", max: "1000", step: "0.1", value: "5", inputmode: "decimal", "aria-label": "stake in usdc" }) as HTMLInputElement;
    const pick = (s: "yes" | "no") => {
      const b = el("button", { class: `pick ${s}`, "data-f": `pick-${s}`, "aria-pressed": String(s === "yes") }, el("span", {}, s), el("b", { "data-f": `pct-${s}` }, "…"));
      b.addEventListener("click", () => { picked.set(m.market, s); paintCard(m); });
      return b;
    };
    const quick = (n: number) => { const b = el("button", { class: "qk", type: "button" }, `${n}`); b.addEventListener("click", () => { amount.value = String(n); paintCard(m); }); return b; };
    amount.addEventListener("input", () => paintCard(m));
    const cta = el("button", { class: "cta", "data-f": "cta" }) as HTMLButtonElement;
    cta.addEventListener("click", () => trade(m.market, picked.get(m.market) === "no" ? "usdcToNo" : "usdcToYes", Number(amount.value), cta));
    return el("article", { class: "card", "data-market": m.market, "data-entries": ents.join(",") },
      el("div", { class: "card-top" }, el("span", { class: "tag" }, KIND[m.spec.kind] ?? m.spec.kind), el("span", { class: "chip", "data-f": "chip" }, "reading")),
      two ? el("div", { class: "match" }, side(ents[0]), el("span", { class: "vs" }, "vs"), side(ents[1], true)) : el("div", { class: "match" }, side(ents[0])),
      el("p", { class: "q" }, ...question(m.spec)),
      el("div", { class: "price" },
        el("div", {}, el("div", { class: "big", "data-f": "big" }, "··"), el("div", { class: "lbl" }, "chance yes · ", el("span", { class: "delta", "data-f": "delta" }, "live"))),
        spark()),
      el("div", { class: "odds" }, pick("yes"), pick("no")),
      two ? el("div", { class: "duel", "aria-hidden": "true" },
        el("div", { class: "duel-l" }, el("b", {}, initials(team(ents[0]))), el("span", { "data-f": "duel-a" }, "··")),
        el("div", { class: "duel-r" }, el("span", { "data-f": "duel-b" }, "··"), el("b", {}, initials(team(ents[1]))))) : "",
      el("div", { class: two ? "meter duel-bar" : "meter", "aria-hidden": "true" }, el("i", { "data-f": "bar", style: "width:50%" })),
      el("div", { class: "stake" }, el("label", { class: "amt" }, amount, el("span", {}, "usdc")), quick(1), quick(5), quick(10)),
      cta,
      el("ol", { class: "steps", "data-f": "steps" }, ...(viaProgram() ? STEPS_PROGRAM : STEPS_SQUADS).map((x) => el("li", {}, x))),
      el("div", { class: "status", "data-f": "status" }),
      el("details", { class: "proof" }, el("summary", {}, "proof"), el("div", { class: "kv", "data-f": "proof" })));
  }));
  applyFocus();
}

// stage 0 trading, 1 gw done, 2 proposed / result posted, 3 signed (time lock) / challenge window, 4 settled
function stage(m: Market, v: MarketView | undefined): { i: number; chip: [string, string]; status: string } {
  const p = props.find((x) => x.betVault === m.betVault);
  const c = claimed.get(m.betVault);
  const t = now();
  if (!v) return { i: 0, chip: ["", "reading"], status: "reading chain…" };
  if (v.resolved) return { i: 4, chip: ["done", `settled ${v.winner ?? ""}`.trim()], status: `settled: ${v.winner ?? "?"} pays 1 usdc per share` + (c?.decidedBy === "backstop" ? ", decided by squads after a challenge" : "") };
  if (c?.status === "finalized") return { i: 3, chip: ["wait", "settling"], status: `${c.side} final, settling now` };
  if (c?.status === "pending") {
    return c.deadline > t
      ? { i: 3, chip: ["wait", "challenge window"], status: `${c.side} posted by ${short(c.poster)}. anyone can challenge for ${hms(c.deadline - t)}` }
      : { i: 3, chip: ["wait", "finalizing"], status: `no challenge, ${c.side} finalizing now` };
  }
  if (c?.status === "disputed") {
    const lock = p?.status === "approved" && p.unlocksAt && p.unlocksAt > t ? `, squads signed ${p.side ?? ""}, time lock ends in ${hms(p.unlocksAt - t)}` : p?.status === "active" ? `, squads vote ${p.approvals} of ${p.threshold}` : "";
    return { i: 3, chip: ["wait", "disputed"], status: `${c.side} challenged by ${short(c.challenger ?? "")}. squads (2 of 3, 2h lock) decides${lock}` };
  }
  if (p?.status === "approved" && p.unlocksAt) {
    return p.unlocksAt > t
      ? { i: 3, chip: ["wait", "time lock"], status: `2 of 3 signed ${p.side ?? ""}. time lock ends in ${hms(p.unlocksAt - t)}` }
      : { i: 3, chip: ["wait", "executing"], status: "time lock passed, settling now" };
  }
  if (p?.status === "active") return { i: 2, chip: ["wait", "proposed"], status: `proposed ${p.side ?? ""}, ${p.approvals} of ${p.threshold} signed` };
  if (p && (p.status === "rejected" || p.status === "cancelled")) return { i: 1, chip: ["wait", "re-checking"], status: `proposal ${p.status}, a new one follows` };
  if (t < v.endTs) return { i: 0, chip: ["live", "live"], status: `trading closes in ${hms(v.endTs - t)}` };
  return { i: 1, chip: ["wait", "closed"], status: "trading closed, waiting for fpl to finish the gameweek" };
}

function proofRows(m: Market): Node[] {
  const kv = (k: string, v: Node | string) => el("div", {}, el("span", { class: "k" }, k), v);
  const link = (href: string, text: string) => el("a", { class: "mono", href, target: "_blank", rel: "noopener" }, text);
  const p = props.find((x) => x.betVault === m.betVault);
  const rows: Node[] = [];
  const c = claimed.get(m.betVault);
  const sha = c?.sha256 ?? p?.sha256;
  if (sha) rows.push(kv("fpl data sha256", el("span", { class: "mono" }, sha)));
  if (c) rows.push(kv(`result posted by`, link(explorer(c.poster, NET, "address"), short(c.poster))));
  if (m.proofSig) rows.push(kv("txline proof", link(explorer(m.proofSig, NET), `${m.proofSig.slice(0, 16)}…`)));
  rows.push(kv("market account", link(explorer(m.market, NET, "address"), `${m.market.slice(0, 16)}…`)));
  if (reg!.resolver.program) rows.push(kv("resolver program (bond + challenge window)", link(explorer(reg!.resolver.program, NET, "address"), `${reg!.resolver.program.slice(0, 16)}…`)));
  rows.push(kv(reg!.resolver.program ? "dispute backstop (squads 2 of 3, 2h lock)" : "resolver (2 of 3, 2h lock)", link(explorer(reg!.resolver.multisig, NET, "address"), `${reg!.resolver.multisig.slice(0, 16)}…`)));
  return rows;
}

function paintCard(m: Market) {
  const card = document.querySelector<HTMLElement>(`[data-market="${m.market}"]`);
  if (!card) return;
  const f = <T extends HTMLElement = HTMLElement>(k: string) => card.querySelector<T>(`[data-f="${k}"]`)!;
  const v = views.get(m.market);
  const st = stage(m, v);
  const sel = picked.get(m.market) ?? "yes";
  const open = !!v && !v.resolved && now() < v.endTs;

  const chip = f("chip");
  chip.className = `chip ${st.chip[0]}`.trim();
  chip.textContent = st.chip[1];
  if (v) {
    f("pct-yes").textContent = `${Math.round(v.yes * 100)}%`;
    f("pct-no").textContent = `${100 - Math.round(v.yes * 100)}%`;
    f("bar").style.width = `${(v.yes * 100).toFixed(1)}%`;
    const hist = ticks.get(m.market) ?? [];
    const last = hist[hist.length - 1];
    if (last === undefined || Math.abs(v.yes - last) > 1e-6) { hist.push(v.yes); if (hist.length > 40) hist.shift(); ticks.set(m.market, hist); }
    const big = f("big");
    const pct = Math.round(v.yes * 100);
    big.replaceChildren(String(pct), el("small", {}, "%"));
    if (last !== undefined && Math.round(last * 100) !== pct) { big.classList.remove("up", "down"); void big.offsetWidth; big.classList.add(pct > Math.round(last * 100) ? "up" : "down"); }
    const d = pct - Math.round(hist[0] * 100);
    const delta = f("delta");
    delta.className = `delta ${d > 0 ? "up" : d < 0 ? "down" : ""}`.trim();
    delta.textContent = d === 0 ? "live" : `${d > 0 ? "▲" : "▼"} ${Math.abs(d)} since open`;
    const da = card.querySelector<HTMLElement>('[data-f="duel-a"]'), db = card.querySelector<HTMLElement>('[data-f="duel-b"]');
    if (da && db) { da.textContent = `${pct}%`; db.textContent = `${100 - pct}%`; }
    drawSpark(card.querySelector<SVGSVGElement>(".spark")!, hist);
  }
  for (const s of ["yes", "no"] as const) {
    const b = f<HTMLButtonElement>(`pick-${s}`);
    b.setAttribute("aria-pressed", String(s === sel));
    b.disabled = !open;
  }
  const cta = f<HTMLButtonElement>("cta");
  const amt = Number(card.querySelector<HTMLInputElement>(".amt input")!.value);
  const price = v ? (sel === "yes" ? v.yes : 1 - v.yes) : 0;
  if (!open) cta.replaceChildren(v?.resolved ? "market settled" : v ? "trading closed" : "reading chain…");
  else if (!(amt > 0) || price <= 0) cta.replaceChildren(`buy ${sel}`);
  else cta.replaceChildren(el("span", {}, `buy ${sel} · ${amt} usdc`), el("em", {}, `pays ~${(amt / price).toFixed(2)}`));
  if (!cta.dataset.busy) cta.disabled = !open;

  f("steps").querySelectorAll("li").forEach((li, n) => { li.className = n < st.i || st.i === 4 ? "done" : n === st.i ? "now" : ""; });
  f("status").textContent = st.status;
  f("proof").replaceChildren(...proofRows(m));
}

function paint() { reg?.markets.forEach(paintCard); }

let busy = false;
async function refresh() {
  if (!reg || busy) return;
  busy = true;
  try {
    offset = (await chainNow(conn)) - Math.floor(Date.now() / 1000);
    const t = now();
    const [vs, ps, cs] = await Promise.all([
      Promise.all(reg.markets.map((m) => marketView(amm, m.market, m.betVault, t).catch(() => null))),
      proposals(conn, reg.resolver.multisig).catch(() => props),
      reg.resolver.program ? claims(conn, reg.markets.map((m) => m.betVault)).catch(() => claimed) : Promise.resolve(claimed),
    ]);
    vs.forEach((v) => v && views.set(v.market, v));
    props = ps; claimed = cs;
    paint();
  } catch (e) {
    $("league-note").textContent = NET === "fork" ? `rpc ${new URL(RPC).host} unreachable` : "chain read failed, retrying";
    console.error(e);
  } finally { busy = false; }
}

// ---- trading ----
async function trade(market: string, dir: SwapDirection, usdc: number, btn: HTMLButtonElement) {
  if (!signer) { toast(NET === "mainnet" ? "connect solflare first" : "connect solflare or use a test wallet first"); return; }
  if (!Number.isFinite(usdc) || usdc <= 0 || usdc > 1000) { toast("amount between 0 and 1000 usdc"); return; }
  btn.disabled = true;
  btn.dataset.busy = "1";
  try {
    const raw = Math.round(usdc * 1e6);
    const pool = (await amm.fetchMarket(new PublicKey(market))) as unknown as PoolState;
    const est = quote(pool, now(), raw, dir === "usdcToYes" ? "yes" : "no");
    const minOut = Math.floor(est.output * SLIPPAGE);
    const sig = await send(conn, signer, await swapIxs(amm, signer.publicKey, new PublicKey(market), dir, BigInt(raw), minOut, USDC_NET));
    toast(`bought ~${(est.output / 1e6).toFixed(2)} ${dir === "usdcToYes" ? "yes" : "no"}`, explorer(sig, NET));
    await Promise.all([refresh(), showWho()]);
  } catch (e) {
    toast(`trade failed: ${(e as Error).message.slice(0, 140)}`);
  } finally { delete btn.dataset.busy; paint(); }
}

async function showWho() {
  if (!signer) return;
  const k = signer.publicKey.toBase58();
  const bal = await usdcBalance(conn, signer.publicKey, USDC_NET).catch(() => NaN);
  $("who").textContent = `${signer.kind === "burner" ? "test wallet " : ""}${k.slice(0, 4)}…${k.slice(-4)} · ${Number.isNaN(bal) ? "?" : bal.toFixed(2)} ${NET === "devnet" ? "test usdc" : "usdc"}`;
}

async function connect(make: () => Promise<Signer>) {
  try { signer = await make(); await showWho(); }
  catch (e) { toast((e as Error).message.slice(0, 140)); }
}

// ---- boot ----
async function boot() {
  const host = new URL(RPC).host;
  $("net").textContent = `${NET} · ${host}`;
  $("connect").addEventListener("click", () => connect(solflare));
  if (NET === "fork" || NET === "devnet") {
    const b = $<HTMLButtonElement>("burner");
    b.hidden = false;
    b.addEventListener("click", () => connect(() => (NET === "devnet" ? devnetWallet() : burner(RPC))));
  }
  $("league-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = Number(($("league") as HTMLInputElement).value.trim());
    if (!Number.isSafeInteger(id) || id <= 0) { $("league-note").textContent = "a league id is the number in the fpl league url"; return; }
    openLeague(id).catch((err) => ($("league-note").textContent = `could not load league: ${(err as Error).message}`));
  });

  fetch(`/traction.${NET}.json`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((t: null | { at: string; trades: number; volume_usdc: number; fees_usdc: number; wallets: { external: number; ours: number }; recent: { sig: string }[] }) => {
    if (!t || !t.trades) return;
    const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
    $("lv-trades").textContent = fmt(t.trades); $("lv-vol").textContent = fmt(t.volume_usdc); $("lv-fees").textContent = fmt(t.fees_usdc);
    $("lv-ext").textContent = fmt(t.wallets.external); $("lv-ours").textContent = fmt(t.wallets.ours);
    $("live-net").textContent = NET === "devnet" ? "live on solana devnet, test usdc" : `live on solana ${NET}`;
    const last = t.recent[0]?.sig;
    $("lv-note").innerHTML = `read from the chain ${new Date(t.at).toUTCString().slice(5, 22)} utc. every trade is a real pm-amm swap you can open on solscan${last ? `: <a href="https://solscan.io/tx/${last}${NET === "devnet" ? "?cluster=devnet" : ""}" target="_blank" rel="noopener">latest trade</a>` : ""}.`;
    $("live").hidden = false;
  }).catch(() => {});

  try {
    const r = await fetch(`/markets.${NET}.json`, { cache: "no-store" });
    if (r.ok) reg = (await r.json()) as Registry;
  } catch { /* no registry: table still works */ }

  const start = Number(qs.get("league") ?? reg?.league ?? DEMO_LEAGUE);
  if (start > 0) { ($("league") as HTMLInputElement).value = String(start); openLeague(start).catch(() => {}); }
  setInterval(refresh, 10_000);
  setInterval(paint, 1_000);
}

boot();
