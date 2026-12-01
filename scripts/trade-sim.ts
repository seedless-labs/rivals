// Fork: run the page's trade path (quote, 95% min-out, swapIxs) for a fresh key and print simulation logs.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { NET, loadKey } from "../src/config.js";
import { chainTime, fund } from "../src/fork.js";
import { client } from "../src/markets.js";
import { swapIxs } from "../src/swap.js";
import { quote, type PoolState } from "../src/price.js";

if (NET !== "fork") throw new Error("fork only");
const reg = JSON.parse(readFileSync("web/public/markets.fork.json", "utf8")) as { markets: { market: string }[] };
const t = Keypair.generate();
await fund(t.publicKey, 100);
const c = client(loadKey("bot.json"));
for (const { market } of reg.markets) {
  const mk = new PublicKey(market);
  const pool = (await c.fetchMarket(mk)) as unknown as PoolState;
  const now = await chainTime();
  const est = quote(pool, now, 1_000_000, "yes");
  const ixs = await swapIxs(c, t.publicKey, mk, "usdcToYes", 1_000_000n, Math.floor(est.output * 0.95));
  const { blockhash } = await c.connection.getLatestBlockhash();
  const tx = new Transaction({ feePayer: t.publicKey, recentBlockhash: blockhash }).add(...ixs);
  tx.sign(t);
  const sim = await c.connection.simulateTransaction(tx);
  console.log(market.slice(0, 8), { est: est.output, now, endTs: (pool as unknown as { endTs: unknown }).endTs?.toString(), err: sim.value.err });
  if (sim.value.err) console.log(sim.value.logs?.slice(-8).join("\n"));
}
