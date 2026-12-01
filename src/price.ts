// YES price from pool state, shared by node scripts and the browser (no node imports).
// pm-AMM: P = Phi((y - x) / L_eff), L_eff = L0 * sqrt(T - t). Reserves and L0 are I80F48 fixed point over raw USDC units (verified on the fork: 6/4 launch reads 0.60).
import { estimateSwapOutput, i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";

export interface PoolState {
  reserveYes: { toString(): string } | bigint; reserveNo: { toString(): string } | bigint;
  lZero: { toString(): string } | bigint; endTs: { toString(): string };
  resolved?: boolean; winningSide?: unknown;
}

export function yesPrice(m: PoolState, nowSecs: number): number {
  const left = Math.max(Number(m.endTs.toString()) - nowSecs, 1);
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(left);
  return priceFromReserves(i80f48ToNumber(m.reserveYes), i80f48ToNumber(m.reserveNo), lEff);
}

// Client-side swap estimate in raw units (same units as the decoded reserves). Used for the
// page preview and for minOutput, so a trade fails instead of filling far from what was shown.
export function quote(m: PoolState, nowSecs: number, amountInRaw: number, side: "yes" | "no") {
  const left = Math.max(Number(m.endTs.toString()) - nowSecs, 1);
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(left);
  return estimateSwapOutput(i80f48ToNumber(m.reserveYes), i80f48ToNumber(m.reserveNo), lEff, amountInRaw, side);
}
