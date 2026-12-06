// Devnet market-maker / load sim: our own trader keys (~/.rivals/sim, counted as "ours", never as users)
// trading the listed pm-AMM pools through the same swap path as the page.
// Usage: RIVALS_NET=devnet tsx scripts/sim-devnet.ts [wallets=25] [rounds=4]
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { NET, USDC, loadKey } from "../src/config.js";
import { client } from "../src/markets.js";
import { swapIxs } from "../src/swap.js";
import { quote, type PoolState } from "../src/price.js";

if (NET !== "devnet") throw new Error("devnet only");
const [N = "25", ROUNDS = "4"] = process.argv.slice(2);
const bot = loadKey("bot.json");
const boss = client(bot);
const conn = boss.connection;
const reg = JSON.parse(readFileSync("web/public/markets.devnet.json", "utf8")) as { markets: { market: string }[] };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const wallets: Keypair[] = [];
for (let i = 0; i < Number(N); i++) {
  const f = join(homedir(), ".rivals", "sim", `sim-${String(i).padStart(2, "0")}.json`);
  if (!existsSync(f)) writeFileSync(f, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  wallets.push(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f, "utf8")))));
}

// Fund: 0.04 SOL + 300 test usdc each, only if below half.
const botAta = getAssociatedTokenAddressSync(USDC, bot.publicKey);
for (let i = 0; i < wallets.length; i += 5) {
  const tx = new Transaction();
  for (const w of wallets.slice(i, i + 5)) {
    if ((await conn.getBalance(w.publicKey)) > 20_000_000) continue;
    const ata = getAssociatedTokenAddressSync(USDC, w.publicKey);
    tx.add(SystemProgram.transfer({ fromPubkey: bot.publicKey, toPubkey: w.publicKey, lamports: 40_000_000 }),
      createAssociatedTokenAccountIdempotentInstruction(bot.publicKey, ata, w.publicKey, USDC),
      createTransferCheckedInstruction(botAta, USDC, ata, bot.publicKey, 300_000_000n, 6));
  }
  if (tx.instructions.length) console.log("fund", await boss.sendIxs(tx.instructions, []));
}

let ok = 0, fail = 0;
for (let r = 0; r < Number(ROUNDS); r++) {
  for (const w of wallets) {
    if (Math.random() < 0.35) continue;
    const mk = new PublicKey(reg.markets[Math.floor(Math.random() * reg.markets.length)].market);
    const c = client(w);
    try {
      const pool = (await c.fetchMarket(mk)) as unknown as PoolState & { endTs: { toString(): string }; yesMint: PublicKey; noMint: PublicKey };
      const now = Math.floor(Date.now() / 1000);
      if (Number(pool.endTs.toString()) <= now) continue;
      const side: "yes" | "no" = Math.random() < 0.5 ? "yes" : "no";
      let ixs;
      const held = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(side === "yes" ? pool.yesMint : pool.noMint, w.publicKey)).then((b) => BigInt(b.value.amount)).catch(() => 0n);
      if (held > 1_000_000n && Math.random() < 0.25) {
        ixs = await swapIxs(c, w.publicKey, mk, side === "yes" ? "yesToUsdc" : "noToUsdc", held / 2n, 0, USDC);
      } else {
        const raw = Math.round(rnd(1, 20) * 1e6);
        const est = quote(pool, now, raw, side);
        ixs = await swapIxs(c, w.publicKey, mk, side === "yes" ? "usdcToYes" : "usdcToNo", BigInt(raw), Math.floor(est.output * 0.95), USDC);
      }
      const { blockhash } = await conn.getLatestBlockhash();
      const tx = new Transaction({ feePayer: w.publicKey, recentBlockhash: blockhash }).add(...ixs);
      tx.sign(w);
      await conn.confirmTransaction(await conn.sendRawTransaction(tx.serialize()), "confirmed");
      ok++;
    } catch (e) { fail++; if (fail < 4) console.log("fail", (e as Error).message.slice(0, 160)); }
    await sleep(rnd(300, 1500));
  }
  console.log(`round ${r + 1}: ok ${ok} fail ${fail}`);
}
