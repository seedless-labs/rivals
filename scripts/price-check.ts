// Fork: launch at 6 yes / 4 no and confirm the pool price reads ~0.60, then a yes buy moves it up.
import { Keypair } from "@solana/web3.js";
import { loadKey, NET } from "../src/config.js";
import { chainTime, fund, warp } from "../src/fork.js";
import { client, commit, createBetVault, launch, trade } from "../src/markets.js";
import { quote, yesPrice, type PoolState } from "../src/price.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

if (NET !== "fork") throw new Error("fork only");
const bot = loadKey("bot.json"), yes = Keypair.generate(), no = Keypair.generate(), t = Keypair.generate();
for (const k of [bot, yes, no, t]) await fund(k.publicKey, 100);
const c = client(bot);
const v = await createBetVault(c, bot, { name: "price check", resolver: Keypair.generate().publicKey, commitSecs: 60, marketSecs: 86400, minTotal: 2_000_000n, lpBps: 5000 });
await commit(client(yes), yes, v.betVault, "yes", 6_000_000n);
await commit(client(no), no, v.betVault, "no", 4_000_000n);
await warp(60);
const m = await launch(c, bot, v.betVault);
const bv = await c.fetchBetVault(v.betVault) as unknown as { priceBps: number };
const p0 = yesPrice(await c.fetchMarket(m.market) as unknown as PoolState, await chainTime());
const est = quote(await c.fetchMarket(m.market) as unknown as PoolState, await chainTime(), 1_000_000, "yes");
await trade(client(t), t, m.market, "usdcToYes", 1_000_000n);
const got = Number((await c.connection.getTokenAccountBalance(getAssociatedTokenAddressSync(c.yesMint(m.market), t.publicKey))).value.amount);
console.log({ estimate: est.output, got });
if (Math.abs(est.output - got) / got > 0.02) throw new Error(`quote ${est.output} far from fill ${got}`);
const p1 = yesPrice(await c.fetchMarket(m.market) as unknown as PoolState, await chainTime());
console.log({ priceBps: bv.priceBps, p0, p1 });
if (Math.abs(p0 - 0.6) > 0.02) throw new Error(`launch price ${p0} != 0.6`);
if (!(p1 > p0)) throw new Error("yes buy did not raise price");
console.log("PRICE PASS");
