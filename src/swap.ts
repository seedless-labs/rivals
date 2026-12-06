// Swap instructions for one trader. No node imports: the page builds trades with this and the wallet signs.
import { ComputeBudgetProgram, Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction as ata, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { CU, type PmAmmClient, type SwapDirection } from "@pm-amm/sdk";
import { USDC } from "./ids.js";

export async function swapIxs(c: PmAmmClient, who: PublicKey, market: PublicKey, direction: SwapDirection, amountIn: bigint, minOutput = 0, collateral: PublicKey = USDC): Promise<TransactionInstruction[]> {
  const ix = await c.ix.swap({ signer: who, market, direction, amountIn, minOutput, collateralMint: collateral });
  // Swap expects the outcome token accounts to exist; create both, no-op if present.
  const opens = [c.yesMint(market), c.noMint(market)].map((mint) =>
    ata(who, getAssociatedTokenAddressSync(mint, who), who, mint));
  // Swap cost grows with reserves and time left; 400k runs out on live pools, so budget the max.
  return [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), ...opens, ix];
}

// Exact fill for a swap, read by simulating it (min output 0). The client estimate skips the swap fee
// and accrual, so it reads 3-7% high and a 95% floor on it fails every trade (pm-amm 6007).
export async function simulatedOut(c: PmAmmClient, conn: Connection, who: PublicKey, market: PublicKey, direction: SwapDirection, amountIn: bigint, collateral: PublicKey = USDC): Promise<number> {
  const out = getAssociatedTokenAddressSync(direction === "usdcToYes" ? c.yesMint(market) : c.noMint(market), who);
  const ixs = await swapIxs(c, who, market, direction, amountIn, 0, collateral);
  const { blockhash } = await conn.getLatestBlockhash();
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: who, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message());
  const [before, sim] = await Promise.all([
    conn.getTokenAccountBalance(out).then((r) => Number(r.value.amount)).catch(() => 0),
    conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: "base64", addresses: [out.toBase58()] } }),
  ]);
  if (sim.value.err) throw new Error(`simulation: ${JSON.stringify(sim.value.err)}`);
  const acc = sim.value.accounts?.[0];
  if (!acc) throw new Error("simulation returned no token account");
  const raw = Uint8Array.from(atob(acc.data[0]), (ch) => ch.charCodeAt(0));
  return Number(new DataView(raw.buffer).getBigUint64(64, true)) - before;
}
