// Gate 3 + 5 on the surfpool mainnet fork: full lifecycle through the Squads resolver.
// create resolver, vault (resolver = squads vault PDA), commits, launch, trade, propose,
// checker verifies + approves, execute blocked by the 2h lock, warp, execute, settle + claim.
import { Keypair, PublicKey } from "@solana/web3.js";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { HOME, NET, loadKey } from "../src/config.js";
import { fund, warp } from "../src/fork.js";
import { client, commit, createBetVault, launch, settleAndClaim, trade } from "../src/markets.js";
import { approve, createResolver, evidenceHash, execute, propose, verify, type ResolveIntent } from "../src/resolver.js";

if (NET !== "fork") throw new Error("e2e runs on the fork only");
const OWNER = new PublicKey("HPtqBBt73sS6HSCY585juCkvUFMbGuUn7PmYSoVrPWqP"); // member only, never signs here

const bot = loadKey("bot.json"), checker = loadKey("checker.json");
const yes = Keypair.generate(), no = Keypair.generate(), trader = Keypair.generate();
for (const k of [bot, checker, yes, no, trader]) await fund(k.publicKey, 100);

rmSync(join(HOME, "squads.fork.json"), { force: true }); // fork state is throwaway; mainnet file is never touched
const r = await createResolver(bot, checker.publicKey, OWNER);
await fund(r.vault, 0, 1); // vault PDA pays nothing in theory; 1 SOL on the fork removes the doubt
console.log("multisig", r.multisig.toBase58(), "vault", r.vault.toBase58());

const c = client(bot);
const v = await createBetVault(c, bot, { name: "gw14 e2e", resolver: r.vault, commitSecs: 60, marketSecs: 600, minTotal: 2_000_000n, lpBps: 5000 });
await commit(client(yes), yes, v.betVault, "yes", 6_000_000n);
await commit(client(no), no, v.betVault, "no", 4_000_000n);
await warp(60);
const m = await launch(c, bot, v.betVault);
console.log("bet vault", v.betVault.toBase58(), "market", m.market.toBase58());
await trade(client(trader), trader, m.market, "usdcToYes", 1_000_000n);
await warp(600); // market window over

const intent: ResolveIntent = { betVault: v.betVault, market: m.market, side: "yes", evidence: evidenceHash("fixture: gw14 e2e") };
const idx = await propose(c, r, bot, intent);
console.log("proposed index", idx);

// A forged intent (wrong side) must fail verification: the checker never signs it.
try { await verify(c, r, idx, { ...intent, side: "no" }); throw new Error("SECURITY: forged intent verified"); }
catch (e) { if ((e as Error).message.startsWith("SECURITY")) throw e; console.log("forged side rejected:", (e as Error).message); }

await approve(c, r, bot, idx, intent);
await approve(client(checker), r, checker, idx, intent);
console.log("approved 2/3");

try { await execute(r, bot, idx); throw new Error("SECURITY: executed inside time lock"); }
catch (e) { const s = String((e as Error).message) + JSON.stringify((e as { logs?: string[] }).logs ?? []);
  if (s.includes("SECURITY")) throw e;
  if (!/TimeLockNotReleased|0x1785|6021/.test(s)) throw new Error(`unexpected execute failure: ${s.slice(0, 400)}`);
  console.log("execute blocked by time lock"); }

await warp(2 * 60 * 60);
const ex = await execute(r, bot, idx);
console.log("execute", ex);
const claim = await settleAndClaim(client(yes), yes, v.betVault, m.market);
console.log("claim", claim);
console.log("GATE 3 + 5 PASS");
