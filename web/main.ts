// rivals page: paste a classic league id, see its markets, trade, watch settlement.
// All FPL text is user content: it only ever reaches the DOM through textContent.
import { Buffer } from "buffer";
(globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer;
import { Connection, PublicKey } from "@solana/web3.js";
import type { SwapDirection } from "@pm-amm/sdk";
import { chainNow, explorer, marketView, proposals, readClient, type MarketView, type ProposalView, type Registry } from "./chain.js";
import { burner, send, solflare, usdcBalance, type Signer } from "./wallet.js";
import { swapIxs } from "../src/swap.js";
import { quote, type PoolState } from "../src/price.js";

const qs = new URLSearchParams(location.search);
const NET = (qs.get("net") ?? import.meta.env.VITE_NET ?? "fork") === "mainnet" ? "mainnet" : "fork";
const RPC = qs.get("rpc") ?? import.meta.env.VITE_RPC ?? (NET === "fork" ? "http://127.0.0.1:8899" : "https://api.mainnet-beta.solana.com");
const SLIPPAGE = 0.95; // trade fails rather than fill under 95% of the quoted output

const conn = new Connection(RPC, "confirmed");
const amm = readClient(conn);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let reg: Registry | null = null;
let signer: Signer | null = null;
let offset = 0; // chain time minus local time, seconds
const views = new Map<string, MarketView>();
let props: ProposalView[] = [];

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

function team(entry: unknown) {
  return reg?.managers.find((m) => m.entry === entry)?.team ?? `#${String(entry)}`;
}

function question(spec: Registry["markets"][number]["spec"]) {
  const s = spec as Record<string, unknown>;
  switch (spec.kind) {
    case "gw_top": return `${team(s.entry)} tops the league in gw${s.gw}`;
    case "h2h": return `${team(s.a)} beats ${team(s.b)} in gw${s.gw}`;
    case "captain10": return `${team(s.entry)}'s captain scores 10+ in gw${s.gw}`;
    case "season_above": return `${team(s.a)} ahead of ${team(s.b)} after gw${s.gw}`;
    default: return spec.kind;
  }
}

// ---- league table (live from FPL via the proxy) ----
interface Standings { league: { name: string }; standings: { results: { rank: number; entry: number; entry_name: string; player_name: string; event_total: number; total: number }[] } }

async function openLeague(id: number) {
  const note = $("league-note");
  note.textContent = "loading…";
  const r = await fetch(`/api/fpl/leagues-classic/${id}/standings/`);
  if (!r.ok) { note.textContent = `fpl said ${r.status} for league ${id}`; return; }
  const s = (await r.json()) as Standings;
  const rows = s.standings.results.map((x) =>
    el("tr", {}, el("td", { class: "n" }, String(x.rank)), el("td", {}, x.entry_name), el("td", {}, x.player_name),
      el("td", { class: "n" }, String(x.event_total)), el("td", { class: "n" }, String(x.total))));
  $("table").replaceChildren(el("h2", {}, s.league.name.toLowerCase()),
    el("table", {}, el("tr", {}, ...["#", "team", "manager", "gw", "total"].map((h) => el("th", {}, h))), ...rows));
  history.replaceState(null, "", `?${new URLSearchParams({ ...Object.fromEntries(qs), league: String(id) })}`);

  if (!reg || reg.league !== id) {
    note.textContent = "no markets for this league yet";
    $("markets").replaceChildren();
    return;
  }
  note.textContent = `${reg.markets.length} markets, gw${reg.gw}`;
  renderCards();
  await refresh();
}

// ---- market cards ----
function renderCards() {
  if (!reg) return;
  $("markets").replaceChildren(...reg.markets.map((m) => {
    const amount = el("input", { type: "number", min: "0.1", step: "0.1", value: "1", "aria-label": "usdc amount" }) as HTMLInputElement;
    const buy = (dir: SwapDirection, label: string, cls: string) => {
      const b = el("button", { class: cls }, label);
      b.addEventListener("click", () => trade(m.market, dir, Number(amount.value), b));
      return b;
    };
    return el("article", { class: "card", "data-market": m.market },
      el("div", { class: "q" }, question(m.spec)),
      el("div", { class: "price" }, el("b", { "data-f": "yes" }, "…"), el("span", { class: "note" }, "yes")),
      el("div", { class: "bar" }, el("i", { "data-f": "bar", style: "width:50%" })),
      el("div", { class: "trade row" }, amount, el("span", { class: "note" }, "usdc"), buy("usdcToYes", "buy yes", "yes"), buy("usdcToNo", "buy no", "no")),
      el("div", { class: "settle", "data-f": "settle" }));
  }));
}

function settleRows(m: Registry["markets"][number], v: MarketView | undefined): Node[] {
  const kv = (k: string, ...val: (Node | string)[]) => el("div", {}, el("span", { class: "k" }, `${k} `), ...val);
  const link = (href: string, text: string) => el("a", { href, target: "_blank", rel: "noopener" }, text);
  const rows: Node[] = [];
  const p = props.find((x) => x.betVault === m.betVault);
  const t = now();
  if (!v) rows.push(kv("state", "reading chain…"));
  else if (v.resolved) rows.push(kv("state", `resolved ${v.winner ?? ""}`.trim()));
  else if (p?.status === "approved" && p.unlocksAt) rows.push(kv("state", p.unlocksAt > t ? `approved, unlocks in ${hms(p.unlocksAt - t)}` : "approved, unlocked, ready to execute"));
  else if (p && p.status === "active") rows.push(kv("state", `proposed ${p.side ?? ""}, ${p.approvals}/${p.threshold} approvals`));
  else if (p && (p.status === "rejected" || p.status === "cancelled")) rows.push(kv("state", `proposal ${p.status}, waiting for a new one`));
  else if (t < v.endTs) rows.push(kv("state", `trading, closes in ${hms(v.endTs - t)}`));
  else rows.push(kv("state", "closed, waiting for fpl to settle the gameweek"));
  if (p?.sha256) rows.push(kv("fpl data sha256", el("span", { class: "mono" }, p.sha256)));
  if (m.proofSig) rows.push(kv("txline proof", link(explorer(m.proofSig, NET), `${m.proofSig.slice(0, 8)}…`)));
  rows.push(kv("market", link(explorer(m.market, NET, "address"), `${m.market.slice(0, 8)}…`)));
  return rows;
}

function paint() {
  if (!reg) return;
  for (const m of reg.markets) {
    const card = document.querySelector<HTMLElement>(`[data-market="${m.market}"]`);
    if (!card) continue;
    const v = views.get(m.market);
    if (v) {
      card.querySelector<HTMLElement>('[data-f="yes"]')!.textContent = v.yes.toFixed(3);
      card.querySelector<HTMLElement>('[data-f="bar"]')!.style.width = `${(v.yes * 100).toFixed(1)}%`;
      card.querySelectorAll("button").forEach((b) => (b.disabled = v.resolved || now() >= v.endTs));
    }
    card.querySelector<HTMLElement>('[data-f="settle"]')!.replaceChildren(...settleRows(m, v));
  }
}

let busy = false;
async function refresh() {
  if (!reg || busy) return;
  busy = true;
  try {
    offset = (await chainNow(conn)) - Math.floor(Date.now() / 1000);
    const t = now();
    const [vs, ps] = await Promise.all([
      Promise.all(reg.markets.map((m) => marketView(amm, m.market, m.betVault, t).catch(() => null))),
      proposals(conn, reg.resolver.multisig).catch(() => props),
    ]);
    vs.forEach((v) => v && views.set(v.market, v));
    props = ps;
    paint();
  } catch (e) {
    $("league-note").textContent = `rpc ${new URL(RPC).host} unreachable`;
    console.error(e);
  } finally { busy = false; }
}

// ---- trading ----
async function trade(market: string, dir: SwapDirection, usdc: number, btn: HTMLButtonElement) {
  if (!signer) { toast(NET === "fork" ? "connect solflare or use a test wallet first" : "connect solflare first"); return; }
  if (!Number.isFinite(usdc) || usdc <= 0 || usdc > 1000) { toast("amount between 0 and 1000 usdc"); return; }
  btn.disabled = true;
  try {
    const raw = Math.round(usdc * 1e6);
    const pool = (await amm.fetchMarket(new PublicKey(market))) as unknown as PoolState;
    const est = quote(pool, now(), raw, dir === "usdcToYes" ? "yes" : "no");
    const minOut = Math.floor(est.output * SLIPPAGE);
    const sig = await send(conn, signer, await swapIxs(amm, signer.publicKey, new PublicKey(market), dir, BigInt(raw), minOut));
    toast(`bought ~${(est.output / 1e6).toFixed(2)} ${dir === "usdcToYes" ? "yes" : "no"}`, explorer(sig, NET));
    await Promise.all([refresh(), showWho()]);
  } catch (e) {
    toast(`trade failed: ${(e as Error).message.slice(0, 140)}`);
  } finally { btn.disabled = false; }
}

async function showWho() {
  if (!signer) return;
  const k = signer.publicKey.toBase58();
  const bal = await usdcBalance(conn, signer.publicKey).catch(() => NaN);
  $("who").textContent = `${signer.kind === "burner" ? "test wallet " : ""}${k.slice(0, 4)}…${k.slice(-4)} · ${Number.isNaN(bal) ? "?" : bal.toFixed(2)} usdc`;
}

async function connect(make: () => Promise<Signer>) {
  try { signer = await make(); await showWho(); }
  catch (e) { toast((e as Error).message.slice(0, 140)); }
}

// ---- boot ----
async function boot() {
  const host = new URL(RPC).host;
  $("net").textContent = NET === "fork" ? `fork · ${host}` : `mainnet · ${host}`;
  $("connect").addEventListener("click", () => connect(solflare));
  if (NET === "fork") {
    const b = $<HTMLButtonElement>("burner");
    b.hidden = false;
    b.addEventListener("click", () => connect(() => burner(RPC)));
  }
  $("league-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = Number(($("league") as HTMLInputElement).value.trim());
    if (!Number.isSafeInteger(id) || id <= 0) { $("league-note").textContent = "a league id is the number in the fpl league url"; return; }
    openLeague(id).catch((err) => ($("league-note").textContent = `could not load league: ${(err as Error).message}`));
  });

  try {
    const r = await fetch(`/markets.${NET}.json`, { cache: "no-store" });
    if (r.ok) reg = (await r.json()) as Registry;
  } catch { /* no registry: table still works */ }

  const start = Number(qs.get("league") ?? reg?.league ?? 0);
  if (start > 0) { ($("league") as HTMLInputElement).value = String(start); openLeague(start).catch(() => {}); }
  setInterval(refresh, 10_000);
  setInterval(paint, 1_000);
}

boot();
