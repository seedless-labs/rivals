// Browser reads: pool yes price, bet vault state, each market's rivals_resolver claim (side, poster,
// sha256 of the FPL data, challenge window), and every proposal on the Squads backstop with its memo
// and time lock left. Read only, no keys.
import { AnchorProvider } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, type Transaction, type VersionedTransaction } from "@solana/web3.js";
import * as sq from "@sqds/multisig";
import { PmAmmClient } from "@pm-amm/sdk";
import { MEMO, PM_AMM, SQUADS, USDC } from "../src/ids.js";
import { yesPrice, type PoolState } from "../src/price.js";
import { claimPda, decodeClaim, type Claim } from "../src/resolverProgram.js";

export interface Registry {
  net: "fork" | "devnet" | "mainnet"; league: number; leagueName: string; gw: number; created: number;
  resolver: { multisig: string; vault: string; program?: string; authority?: string }; // program: set when markets resolve through rivals_resolver
  managers: { entry: number; team: string; player: string; total: number }[];
  markets: { spec: Record<string, unknown> & { kind: string }; name: string; betVault: string; market: string; yesMint: string; noMint: string; proofSig?: string }[];
}

// Anchor wants a wallet even for reads; this one refuses to sign.
const readOnly = {
  publicKey: Keypair.generate().publicKey,
  signTransaction: async <T extends Transaction | VersionedTransaction>(_: T): Promise<T> => { throw new Error("read only"); },
  signAllTransactions: async <T extends Transaction | VersionedTransaction>(_: T[]): Promise<T[]> => { throw new Error("read only"); },
};

export const readClient = (conn: Connection, usdc: PublicKey = USDC) =>
  PmAmmClient.fromProvider(new AnchorProvider(conn, readOnly, { commitment: "confirmed" }), PM_AMM, usdc);

// The Clock sysvar is what the programs compare deadlines against; getBlockTime lags it on a fork after a warp.
export async function chainNow(conn: Connection): Promise<number> {
  const a = await conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  if (a) return Number(new DataView(a.data.buffer, a.data.byteOffset, a.data.byteLength).getBigInt64(32, true));
  return (await conn.getBlockTime(await conn.getSlot("confirmed"))) ?? Math.floor(Date.now() / 1000);
}

export interface MarketView { market: string; yes: number; endTs: number; resolved: boolean; winner: "yes" | "no" | null; settled: boolean }

export async function marketView(c: PmAmmClient, market: string, betVault: string, now: number): Promise<MarketView> {
  const [m, v] = await Promise.all([c.fetchMarket(new PublicKey(market)), c.fetchBetVault(new PublicKey(betVault))]);
  const pool = m as unknown as PoolState & { endTs: { toString(): string }; resolved: boolean };
  const bv = v as unknown as { winningSide: number; settled: boolean };
  return {
    market, yes: yesPrice(pool, now), endTs: Number(pool.endTs.toString()), resolved: pool.resolved,
    winner: bv.winningSide === 1 ? "yes" : bv.winningSide === 2 ? "no" : null, settled: bv.settled,
  };
}

export interface ProposalView {
  index: number; status: string; approvals: number; threshold: number;
  betVault: string | null; side: string | null; sha256: string | null; memo: string | null;
  unlocksAt: number | null; // approved timestamp + time lock; null until approved
}

const MEMO_RE = /^rivals:resolve:([1-9A-HJ-NP-Za-km-z]{32,44}):(yes|no):sha256:([0-9a-f]{64})$/;

export async function proposals(conn: Connection, multisig: string): Promise<ProposalView[]> {
  const ms = await sq.accounts.Multisig.fromAccountAddress(conn, new PublicKey(multisig));
  const last = Number(ms.transactionIndex.toString());
  const out: ProposalView[] = [];
  for (let i = last; i >= 1 && out.length < 20; i--) {
    const idx = BigInt(i);
    const [pPda] = sq.getProposalPda({ multisigPda: new PublicKey(multisig), transactionIndex: idx, programId: SQUADS });
    const [tPda] = sq.getTransactionPda({ multisigPda: new PublicKey(multisig), index: idx, programId: SQUADS });
    const [p, t] = await Promise.all([
      sq.accounts.Proposal.fromAccountAddress(conn, pPda).catch(() => null),
      sq.accounts.VaultTransaction.fromAccountAddress(conn, tPda).catch(() => null),
    ]);
    if (!p || !t) continue;
    const msg = t.message;
    const memoIx = msg.instructions.find((ix) => msg.accountKeys[ix.programIdIndex].equals(MEMO));
    const memo = memoIx ? new TextDecoder().decode(Uint8Array.from(memoIx.data)) : null;
    const hit = memo?.match(MEMO_RE) ?? null;
    const st = p.status as { __kind: string; timestamp?: { toString(): string } };
    out.push({
      index: i, status: st.__kind.toLowerCase(), approvals: p.approved.length, threshold: ms.threshold,
      betVault: hit?.[1] ?? null, side: hit?.[2] ?? null, sha256: hit?.[3] ?? null, memo,
      unlocksAt: st.__kind === "Approved" && st.timestamp ? Number(st.timestamp.toString()) + ms.timeLock : null,
    });
  }
  return out;
}

export interface ClaimView { status: Claim["status"]; side: Claim["side"]; decidedBy: Claim["decidedBy"]; poster: string; challenger: string | null; sha256: string; deadline: number }

// One batched read for every market's claim; markets without a claim are left out.
export async function claims(conn: Connection, betVaults: string[]): Promise<Map<string, ClaimView>> {
  const infos = await conn.getMultipleAccountsInfo(betVaults.map((b) => claimPda(new PublicKey(b))), "confirmed");
  const out = new Map<string, ClaimView>();
  infos.forEach((a, n) => {
    if (!a) return;
    const c = decodeClaim(a.data);
    out.set(betVaults[n], { status: c.status, side: c.side, decidedBy: c.decidedBy, poster: c.poster.toBase58(),
      challenger: c.challenger?.toBase58() ?? null, sha256: c.evidence, deadline: c.deadline });
  });
  return out;
}

export const explorer = (sigOrAddr: string, net: Registry["net"], kind: "tx" | "address" = "tx") =>
  `https://explorer.solana.com/${kind}/${sigOrAddr}` + (net === "fork" ? `?cluster=custom&customUrl=${encodeURIComponent("http://127.0.0.1:8899")}` : net === "devnet" ? "?cluster=devnet" : "");
