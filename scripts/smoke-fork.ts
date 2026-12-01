// Gate 2: on the surfpool mainnet fork, a bet vault inits, takes both sides, launches, and a trade fills.
import { Keypair } from "@solana/web3.js";
import { loadKey, NET } from "../src/config.js";
import { fund, warp } from "../src/fork.js";
import { client, commit, createBetVault, launch, trade } from "../src/markets.js";

if (NET !== "fork") throw new Error("smoke runs on the fork only");


const bot = loadKey("bot.json");
const yes = Keypair.generate(), no = Keypair.generate(), trader = Keypair.generate();
const resolver = Keypair.generate().publicKey; // Squads vault PDA replaces this in gate 3
for (const k of [bot, yes, no, trader]) await fund(k.publicKey, 100);

const c = client(bot);
const v = await createBetVault(c, bot, {
  name: "gw14 smoke", resolver, commitSecs: 60, marketSecs: 3600, minTotal: 2_000_000n, lpBps: 5000,
});
console.log("vault", v.betVault.toBase58(), v.sig);

await commit(client(yes), yes, v.betVault, "yes", 6_000_000n);
await commit(client(no), no, v.betVault, "no", 4_000_000n);
console.log("committed 6 yes / 4 no");

await warp(60);
const m = await launch(c, bot, v.betVault);
console.log("market", m.market.toBase58(), m.sig);

const sig = await trade(client(trader), trader, m.market, "usdcToYes", 1_000_000n);
const mk = await c.fetchMarket(m.market) as unknown as Record<string, unknown>;
console.log("trade", sig);
console.log("market state", JSON.stringify(mk, (_, x) => (typeof x === "bigint" ? x.toString() : x?.toBase58 ? x.toBase58() : x)).slice(0, 400));
console.log("GATE 2 PASS");
