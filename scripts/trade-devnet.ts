// Devnet: one trade through the page's path (simulated fill, 95% min-out, swapIxs) from a dripped key.
// Usage: RIVALS_NET=devnet tsx scripts/trade-devnet.ts <keypair.json> [market index] [yes|no] [usdc]
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { NET, USDC } from "../src/config.js";
import { client } from "../src/markets.js";
import { simulatedOut, swapIxs } from "../src/swap.js";
import { quote, type PoolState } from "../src/price.js";

if (NET !== "devnet") throw new Error("devnet only");
const [file, idx = "0", side = "yes", amt = "1"] = process.argv.slice(2);
const who = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
const reg = JSON.parse(readFileSync("web/public/markets.devnet.json", "utf8")) as { markets: { market: string; name?: string }[] };
const mk = new PublicKey(reg.markets[Number(idx)].market);
const c = client(who);
const pool = (await c.fetchMarket(mk)) as unknown as PoolState;
const now = Math.floor(Date.now() / 1000);
const raw = Math.round(Number(amt) * 1e6);
const est = quote(pool, now, raw, side as "yes" | "no");
const ixs = await swapIxs(c, who.publicKey, mk, side === "yes" ? "usdcToYes" : "usdcToNo", BigInt(raw), Math.floor((await simulatedOut(c, c.connection, who.publicKey, mk, side === "yes" ? "usdcToYes" : "usdcToNo", BigInt(raw), USDC)) * 0.95), USDC);
const { blockhash } = await c.connection.getLatestBlockhash();
const tx = new Transaction({ feePayer: who.publicKey, recentBlockhash: blockhash }).add(...ixs);
tx.sign(who);
const sig = await c.connection.sendRawTransaction(tx.serialize());
await c.connection.confirmTransaction(sig, "confirmed");
console.log(JSON.stringify({ market: mk.toBase58(), side, usdc: Number(amt), est: est.output / 1e6, sig }));
