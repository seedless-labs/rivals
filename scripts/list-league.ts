// The bot opens the four market kinds for one FPL classic league and writes the public
// registry the page reads: web/public/markets.<net>.json. Addresses only, no keys.
// usage: LEAGUE=1757 GW=14 npm run list   (mainnet also needs RIVALS_CONFIRM=yes)
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DRY, HOME, NET, TAG, connection, loadKey } from "../src/config.js";
import { chainTime, ensureForkResolver, fund, warp } from "../src/fork.js";
import { get, members } from "../src/fpl.js";
import { client, commit, createBetVault, launch, marketName, type MarketSpec } from "../src/markets.js";
import { createResolver, loadResolver } from "../src/resolver.js";
import { PublicKey } from "@solana/web3.js";
import { RESOLVER_PROGRAM } from "../src/ids.js";
import { fetchConfig, resolverAuthority } from "../src/resolverProgram.js";
import { ensureDevnetResolver } from "../src/devnet.js";

const LEAGUE = Number(process.env.LEAGUE), GW = Number(process.env.GW);
if (!LEAGUE || !GW) throw new Error("set LEAGUE and GW");
if (NET === "mainnet" && process.env.RIVALS_CONFIRM !== "yes") throw new Error("mainnet spends real usdc: set RIVALS_CONFIRM=yes");
const SEED = BigInt(Math.round(Number(process.env.SEED_USDC ?? (NET === "fork" ? 5 : NET === "devnet" ? 100 : 1)) * 1e6)); // per side
const OWNER = new PublicKey("HPtqBBt73sS6HSCY585juCkvUFMbGuUn7PmYSoVrPWqP");
const COMMIT_SECS = 60;

const bot = loadKey("bot.json");
if (DRY) rmSync(join(HOME, "squads.dry.json"), { force: true }); // dry state is ours, fresh each run
if (NET === "fork") await fund(bot.publicKey, 1000, DRY ? 1 : 2);
const sol0 = await connection().getBalance(bot.publicKey);
const usdc0 = DRY ? 1000 * 1e6 : 0;
// Reuse the resolver only if it is on chain. A restarted fork wipes it; mainnet must never be recreated silently.
const FILE = join(HOME, `squads.${TAG}.json`);
let r = existsSync(FILE) ? loadResolver() : null;
if (r && !(await connection().getAccountInfo(r.multisig))) {
  if (NET !== "fork") throw new Error(`resolver ${r.multisig.toBase58()} missing on ${NET}`);
  rmSync(FILE); r = null;
}
r ??= await createResolver(bot, loadKey("checker.json").publicKey, OWNER);
if (NET === "fork" && !DRY) await fund(r.vault, 0, 1);

// New markets resolve through rivals_resolver: its PDA is the resolver pm-AMM checks, the Squads
// vault above is only its dispute backstop. RIVALS_RESOLVER=squads lists the old way.
const VIA = process.env.RIVALS_RESOLVER ?? "program";
if (VIA !== "program" && VIA !== "squads") throw new Error("RIVALS_RESOLVER must be program or squads");
let resolverKey = r.vault;
if (VIA === "program") {
  const cfg = NET === "fork" ? await ensureForkResolver(r.vault) : NET === "devnet" ? await ensureDevnetResolver(r.vault) : await fetchConfig(connection());
  if (!cfg) throw new Error(`rivals_resolver config missing on ${NET}: deploy and init it first`);
  if (!cfg.backstop.equals(r.vault)) throw new Error(`rivals_resolver backstop ${cfg.backstop.toBase58()} is not this squads vault ${r.vault.toBase58()}`);
  resolverKey = resolverAuthority();
  console.log(`resolver rivals_resolver, bond ${Number(cfg.bond) / 1e9} sol, window ${cfg.windowSecs}s, backstop ${r.vault.toBase58()}`);
}

// Trading closes when FPL's next deadline passes (the gameweek is played out); season races at RACE_GW.
const { events } = await get<{ events: { id: number; deadline_time: string }[] }>("bootstrap-static/");
const deadline = (id: number) => Date.parse(events.find((e) => e.id === id)!.deadline_time) / 1000;
const close = (gw: number) => (gw < 38 ? deadline(gw + 1) : deadline(38) + 4 * 86400);
const RACE_GW = Math.min(GW + 3, 38); // pm-AMM caps a market at 30 days

const { name, entries } = await members(LEAGUE);
if (entries.length < 2) throw new Error("league needs 2+ managers");
const [a, b] = entries; // standings order: leader, runner-up
const specs: MarketSpec[] = [
  { kind: "gw_top", league: LEAGUE, gw: GW, entry: a.entry },
  { kind: "h2h", league: LEAGUE, gw: GW, a: a.entry, b: b.entry },
  { kind: "captain10", league: LEAGUE, gw: GW, entry: a.entry },
  { kind: "season_above", league: LEAGUE, gw: RACE_GW, a: b.entry, b: a.entry },
];
specs.splice(Number(process.env.COUNT ?? specs.length)); // COUNT=1 lists only the first market, cheapest launch

const c = client(bot);
const now = NET === "fork" ? await chainTime() : Math.floor(Date.now() / 1000);
const out = [];
for (const s of specs) {
  const end = close(s.gw);
  const marketSecs = Math.max(Math.floor(end - now) - COMMIT_SECS, 3600);
  const v = await createBetVault(c, bot, { name: marketName(s), resolver: resolverKey, commitSecs: COMMIT_SECS, marketSecs, minTotal: 2n * SEED, lpBps: 5000 });
  await commit(c, bot, v.betVault, "yes", SEED);
  await commit(c, bot, v.betVault, "no", SEED);
  out.push({ s, betVault: v.betVault });
  console.log("vault", marketName(s), v.betVault.toBase58());
}
if (NET === "fork") await warp(COMMIT_SECS); else await new Promise((ok) => setTimeout(ok, (COMMIT_SECS + 5) * 1000));

const markets = [];
for (const { s, betVault } of out) {
  const m = await launch(c, bot, betVault);
  markets.push({ spec: s, name: marketName(s), betVault: betVault.toBase58(), market: m.market.toBase58(),
    yesMint: c.yesMint(m.market).toBase58(), noMint: c.noMint(m.market).toBase58() });
  console.log("market", marketName(s), m.market.toBase58());
}

const managers = entries.map((e) => ({ entry: e.entry, team: e.entry_name, player: e.player_name, total: e.total }));
const dir = DRY ? HOME : join(import.meta.dirname, "../web/public");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, `markets.${TAG}.json`), JSON.stringify({
  net: NET, league: LEAGUE, leagueName: name, gw: GW, created: now,
  resolver: { multisig: r.multisig.toBase58(), vault: r.vault.toBase58(),
    ...(VIA === "program" ? { program: RESOLVER_PROGRAM.toBase58(), authority: resolverKey.toBase58() } : {}) }, managers, markets,
}, null, 2) + "\n");
console.log(`wrote ${join(dir, `markets.${TAG}.json`)}`);
if (DRY) {
  const { getAccount, getAssociatedTokenAddressSync } = await import("@solana/spl-token");
  const { USDC } = await import("../src/config.js");
  const usdc1 = Number((await getAccount(connection(), getAssociatedTokenAddressSync(USDC, bot.publicKey))).amount);
  const sol1 = await connection().getBalance(bot.publicKey);
  console.log(`DRY COST bot sol ${((sol0 - sol1) / 1e9).toFixed(6)} usdc ${((usdc0 - usdc1) / 1e6).toFixed(2)}`);
}
