// Reads every pm-AMM swap on our listed markets straight from the chain and writes web/public/traction.<net>.json.
// Trades, volume and fees are on-chain facts. Wallets are split: "ours" = keys in ~/.rivals (bot, checker, drip,
// sim traders), "external" = everyone else. Only external wallets are called users anywhere.
import { PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { NET, USDC, connection, loadKey } from "../src/config.js";
import { client } from "../src/markets.js";

const DAO = "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph";
const conn = connection();
const pm = client(loadKey("bot.json"));
// pm-amm swap fee: 2% of the usdc leg, half to the protocol dao, half to the market creator (sdk llms.txt).
const reg = JSON.parse(readFileSync(`web/public/markets.${NET}.json`, "utf8")) as { markets: { market: string; name?: string }[] };

const keyDir = join(homedir(), ".rivals");
const ours = new Set<string>();
const addKeys = (dir: string) => {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try { const a = JSON.parse(readFileSync(join(dir, f), "utf8")); if (Array.isArray(a) && a.length === 64) ours.add(new PublicKey(Uint8Array.from(a).slice(32)).toBase58()); } catch { /* not a key */ }
  }
};
addKeys(keyDir); addKeys(join(keyDir, "sim"));

const usdc = USDC.toBase58();
const delta = (tx: ParsedTransactionWithMeta, owner: string) => {
  const sum = (b: NonNullable<ParsedTransactionWithMeta["meta"]>["preTokenBalances"]) => (b ?? []).filter((x) => x.mint === usdc && x.owner === owner).reduce((t, x) => t + Number(x.uiTokenAmount.amount), 0);
  return sum(tx.meta!.postTokenBalances) - sum(tx.meta!.preTokenBalances);
};

const out = { net: NET, at: new Date().toISOString(), trades: 0, volume_usdc: 0, fees_usdc: 0, wallets: { external: 0, ours: 0 }, markets: [] as unknown[], recent: [] as unknown[] };
const ext = new Set<string>(), mine = new Set<string>();
// public devnet rpc rate-limits batch reads: small batches, back off and retry.
const getBatch = async (sigs: string[]) => {
  for (let a = 0; ; a++) {
    try {
      const out = [];
      for (const sig of sigs) { out.push(await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })); await new Promise((r) => setTimeout(r, 400)); }
      return out;
    } catch (e) { if (a > 8) throw e; await new Promise((r) => setTimeout(r, 3000 * (a + 1))); }
  }
};
const recent: { sig: string; t: number; market: string; usdc: number; external: boolean }[] = [];

for (const m of reg.markets) {
  const sigs = [];
  let before: string | undefined;
  for (;;) {
    const page = await conn.getSignaturesForAddress(new PublicKey(m.market), { before, limit: 1000 });
    sigs.push(...page.filter((s) => !s.err));
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
  }
  const creator = ((await pm.fetchMarket(new PublicKey(m.market))) as unknown as { authority: PublicKey }).authority.toBase58();
  let trades = 0, vol = 0, fees = 0;
  for (let i = 0; i < sigs.length; i += 10) {
    const txs = await getBatch(sigs.slice(i, i + 10).map((s) => s.signature));
    for (const tx of txs) {
      if (!tx?.meta || !tx.meta.logMessages?.some((l) => l === "Program log: Instruction: Swap")) continue;
      const signer = tx.transaction.message.accountKeys.find((k) => k.signer)!.pubkey.toBase58();
      const size = Math.abs(delta(tx, signer)) / 1e6;
      const fee = (delta(tx, DAO) + (creator === signer ? 0 : Math.max(delta(tx, creator), 0))) / 1e6;
      const isExt = !ours.has(signer);
      (isExt ? ext : mine).add(signer);
      trades++; vol += size; fees += fee;
      recent.push({ sig: tx.transaction.signatures[0], t: tx.blockTime ?? 0, market: m.name ?? m.market, usdc: +size.toFixed(2), external: isExt });
    }
  }
  out.markets.push({ market: m.market, name: m.name, trades, volume_usdc: +vol.toFixed(2), fees_usdc: +fees.toFixed(4) });
  out.trades += trades; out.volume_usdc += vol; out.fees_usdc += fees;
}
out.volume_usdc = +out.volume_usdc.toFixed(2); out.fees_usdc = +out.fees_usdc.toFixed(4);
out.wallets = { external: ext.size, ours: mine.size };
out.recent = recent.sort((a, b) => b.t - a.t).slice(0, 20);
writeFileSync(`web/public/traction.${NET}.json`, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({ trades: out.trades, volume: out.volume_usdc, fees: out.fees_usdc, wallets: out.wallets }));
