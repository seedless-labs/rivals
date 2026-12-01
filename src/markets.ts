import { AnchorProvider, Wallet } from "@coral-xyz/anchor";
import { ComputeBudgetProgram, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction as ata, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { CU, PmAmmClient, randomU48, type Side, type SwapDirection } from "@pm-amm/sdk";
import { PM_AMM, USDC, connection } from "./config.js";

// The four market shapes rivals lists for a league + gameweek.
export type MarketSpec =
  | { kind: "gw_top"; league: number; gw: number; entry: number }
  | { kind: "h2h"; league: number; gw: number; a: number; b: number }
  | { kind: "captain10"; league: number; gw: number; entry: number }
  | { kind: "season_above"; league: number; gw: number; a: number; b: number }; // total after gw

// On-chain names are short (fit the program's name buffer) and all lowercase.
export function marketName(s: MarketSpec): string {
  switch (s.kind) {
    case "gw_top": return `gw${s.gw} top ${s.entry}`;
    case "h2h": return `gw${s.gw} ${s.a}>${s.b}`;
    case "captain10": return `gw${s.gw} cap10 ${s.entry}`;
    case "season_above": return `gw${s.gw} total ${s.a}>${s.b}`;
  }
}

export function client(signer: Keypair): PmAmmClient {
  const provider = new AnchorProvider(connection(), new Wallet(signer), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PM_AMM, USDC);
}

// Launch mints YES/NO + metadata + seeds the pool: needs the heavy budget.
const cu = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });

export interface VaultPlan {
  name: string;
  resolver: PublicKey;      // Squads vault PDA: only key that can resolve
  commitSecs: number;       // launch-odds window
  marketSecs: number;       // trading window, ends at GW finish
  minTotal: bigint;         // raw USDC (6 dp)
  lpBps: number;            // share of stakes seeded as liquidity
}

// Commitment ("bet") vault: stakes set the launch odds, then it launches the market.
export async function createBetVault(c: PmAmmClient, authority: Keypair, p: VaultPlan) {
  const vaultId = randomU48();
  const ix = await c.ix.initializeBetVault({
    authority: authority.publicKey,
    vaultId,
    name: p.name,
    commitDurationSecs: p.commitSecs,
    marketDurationSecs: p.marketSecs,
    minTotal: p.minTotal,
    lpBps: p.lpBps,
    resolver: p.resolver,
    collateralMint: USDC,
  });
  const sig = await c.sendIxs([ix], [authority]);
  return { vaultId, betVault: c.betVaultPda(vaultId), sig };
}

export async function commit(c: PmAmmClient, who: Keypair, betVault: PublicKey, side: Side, amount: bigint) {
  const ix = await c.ix.betCommit({ signer: who.publicKey, betVault, side, amount, collateralMint: USDC });
  return c.sendIxs([ix], [who]);
}

export async function launch(c: PmAmmClient, payer: Keypair, betVault: PublicKey) {
  const marketId = randomU48();
  const ix = await c.ix.launchBetVault({ payer: payer.publicKey, betVault, marketId, collateralMint: USDC });
  const sig = await c.sendIxs([cu(CU.HEAVY), ix], [payer]);
  return { marketId, market: c.marketPda(marketId), sig };
}

export async function trade(c: PmAmmClient, who: Keypair, market: PublicKey, direction: SwapDirection, amountIn: bigint) {
  const ix = await c.ix.swap({ signer: who.publicKey, market, direction, amountIn, minOutput: 0, collateralMint: USDC });
  // Swap expects the outcome token accounts to exist; create both, no-op if present.
  const opens = [c.yesMint(market), c.noMint(market)].map((mint) =>
    ata(who.publicKey, getAssociatedTokenAddressSync(mint, who.publicKey), who.publicKey, mint));
  return c.sendIxs([cu(CU.DEFAULT), ...opens, ix], [who]);
}

// Built here, signed by the Squads vault (see resolver.ts). Never sent directly.
export function resolveIx(c: PmAmmClient, resolver: PublicKey, betVault: PublicKey, market: PublicKey, side: Side): Promise<TransactionInstruction> {
  return c.ix.resolveBetVault({ resolver, betVault, market, side });
}

export async function settleAndClaim(c: PmAmmClient, who: Keypair, betVault: PublicKey, market: PublicKey) {
  const settle = await c.ix.settleBetVault({ signer: who.publicKey, betVault, market, collateralMint: USDC });
  const claim = await c.ix.claimBet({ signer: who.publicKey, betVault, collateralMint: USDC });
  return c.sendIxs([cu(CU.HEAVY), settle, claim], [who]);
}
