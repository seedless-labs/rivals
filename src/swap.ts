// Swap instructions for one trader. No node imports: the page builds trades with this and the wallet signs.
import { ComputeBudgetProgram, PublicKey, TransactionInstruction } from "@solana/web3.js";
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
