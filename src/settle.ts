// Settle loop, one market at a time. The chain is the only state: every step re-reads the
// market, the bet vault, its rivals_resolver claim and the Squads proposals, so a restart picks up where it left off
// and never opens a second proposal for a bet vault that already has a live one.
import * as sq from "@sqds/multisig";
import { Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { USDC, connection } from "./config.js";
import { MEMO, SQUADS } from "./ids.js";
import { client, cu, type MarketSpec } from "./markets.js";
import { settled } from "./fpl.js";
import { approve, execute, propose, type ResolveIntent, type Resolver } from "./resolver.js";
import { CU, type PmAmmClient } from "@pm-amm/sdk";
import { disputeIx, fetchClaim, finalizeIx, proposeIx, resolverAuthority } from "./resolverProgram.js";

export interface Entry { spec: MarketSpec; name: string; betVault: string; market: string }
export interface Roles { bot?: Keypair; checker?: Keypair } // either may run as its own process
type Kind = "Draft" | "Active" | "Rejected" | "Approved" | "Executing" | "Executed" | "Cancelled";
interface Prop { index: bigint; kind: Kind; approved: PublicKey[]; unlocksAt: number | null; side: string; sha256: string }

const MEMO_RE = /^rivals:resolve:([1-9A-HJ-NP-Za-km-z]{32,44}):(yes|no):sha256:([0-9a-f]{64})$/;
const LIVE: Kind[] = ["Draft", "Active", "Approved", "Executing", "Executed"];

// The Clock sysvar, which is what the programs compare endTs and the time lock against.
// getBlockTime lags it on a fork after a time travel.
export async function chainNow(): Promise<number> {
  const a = await connection().getAccountInfo(SYSVAR_CLOCK_PUBKEY);
  return Number(a!.data.readBigInt64LE(32));
}

// Every resolver proposal whose memo names this bet vault, newest first.
export async function proposalsFor(r: Resolver, betVault: string): Promise<Prop[]> {
  const conn = connection();
  const ms = await sq.accounts.Multisig.fromAccountAddress(conn, r.multisig);
  const out: Prop[] = [];
  for (let i = BigInt(ms.transactionIndex.toString()); i >= 1n; i--) {
    const [pPda] = sq.getProposalPda({ multisigPda: r.multisig, transactionIndex: i, programId: SQUADS });
    const [tPda] = sq.getTransactionPda({ multisigPda: r.multisig, index: i, programId: SQUADS });
    const [p, t] = await Promise.all([
      sq.accounts.Proposal.fromAccountAddress(conn, pPda).catch(() => null),
      sq.accounts.VaultTransaction.fromAccountAddress(conn, tPda).catch(() => null),
    ]);
    if (!p || !t) continue;
    const memoIx = t.message.instructions.find((ix) => t.message.accountKeys[ix.programIdIndex].equals(MEMO));
    const hit = memoIx ? Buffer.from(memoIx.data).toString("utf8").match(MEMO_RE) : null;
    if (!hit || hit[1] !== betVault) continue;
    const st = p.status as { __kind: Kind; timestamp?: { toString(): string } };
    out.push({
      index: i, kind: st.__kind, approved: p.approved, side: hit[2], sha256: hit[3],
      unlocksAt: st.__kind === "Approved" && st.timestamp ? Number(st.timestamp.toString()) + ms.timeLock : null,
    });
  }
  return out;
}

// Each role derives the answer from FPL on its own; memoised per process so a restart re-reads.
const derived = new Map<string, Promise<{ side: "yes" | "no"; evidence: string }>>();
function derive(role: string, e: Entry) {
  const k = `${role}:${e.betVault}`;
  if (!derived.has(k)) derived.set(k, settled(e.spec).catch((err) => { derived.delete(k); throw err; }));
  return derived.get(k)!;
}

type Answer = { side: "yes" | "no"; evidence: string };
const intentOf = (e: Entry, d: Answer, dispute?: ResolveIntent["dispute"]): ResolveIntent =>
  ({ betVault: new PublicKey(e.betVault), market: new PublicKey(e.market), side: d.side, evidence: d.evidence, dispute });

// One move forward for one market. Returns what it did, for the log line.
// New markets resolve through rivals_resolver (its PDA is the bet vault's resolver); older ones
// still resolve straight through the Squads vault. The bet vault on chain says which.
export async function step(r: Resolver, roles: Roles, e: Entry): Promise<string> {
  const me = (roles.bot ?? roles.checker)!;
  const c = client(me);
  const [m, v] = await Promise.all([c.fetchMarket(new PublicKey(e.market)), c.fetchBetVault(new PublicKey(e.betVault))]);
  const pool = m as unknown as { endTs: { toString(): string }; resolved: boolean };
  const bv = v as unknown as { settled: boolean; resolver: PublicKey };
  if (bv.settled) return "done";
  if (pool.resolved) {
    if (!roles.bot) return "resolved, bot settles";
    const settle = await c.ix.settleBetVault({ signer: roles.bot.publicKey, betVault: new PublicKey(e.betVault), market: new PublicKey(e.market), collateralMint: USDC });
    await c.sendIxs([cu(CU.HEAVY), settle], [roles.bot]);
    return "settled bet vault";
  }
  const now = await chainNow();
  if (now < Number(pool.endTs.toString())) return "trading open";
  if (bv.resolver.equals(resolverAuthority())) return programStep(r, roles, e, c, me, now);
  return squadsStep(r, roles, e, c, now);
}

// Optimistic path: post the result with a bond, wait out the window, anyone finalizes.
// Each role re-derives the answer from FPL itself; a claim on the wrong side is disputed,
// which hands the market to the Squads vault (squadsStep with the dispute set).
async function programStep(r: Resolver, roles: Roles, e: Entry, c: PmAmmClient, me: Keypair, now: number): Promise<string> {
  const betVault = new PublicKey(e.betVault), market = new PublicKey(e.market);
  const claim = await fetchClaim(connection(), betVault);
  if (!claim) {
    if (!roles.bot) return "no claim yet";
    const d = await derive("bot", e);
    await c.sendIxs([proposeIx(roles.bot.publicKey, betVault, market, d.side, d.evidence)], [roles.bot]);
    return `posted ${d.side} sha256:${d.evidence.slice(0, 12)}, challenge window open`;
  }
  if (claim.status === "finalized") return `finalized ${claim.side}, bot settles`;
  if (claim.status === "disputed") {
    return squadsStep(r, roles, e, c, now, { poster: claim.poster, challenger: claim.challenger! });
  }
  // pending: every role here checks the claim against its own read of FPL.
  for (const [role, k] of [["bot", roles.bot], ["checker", roles.checker]] as const) {
    if (!k) continue;
    const d = await derive(role, e);
    if (d.side === claim.side) continue; // same answer; a newer hash of the same data is not worth a bond
    if (now >= claim.deadline) return `claim says ${claim.side}, fpl says ${d.side}, window closed, ${role} will not finalize`;
    await client(k).sendIxs([disputeIx(k.publicKey, betVault)], [k]);
    return `${role} disputed: claim says ${claim.side}, fpl says ${d.side}`;
  }
  if (now < claim.deadline) return `claim ${claim.side} checked, window ${claim.deadline - now}s left`;
  await c.sendIxs([finalizeIx(betVault, market, claim.poster)], [me]);
  return `finalized ${claim.side}`;
}

// Squads path: propose, 2 of 3 approve after each rebuilds the answer, 2h time lock, execute.
// Without a dispute the vault resolves pm-AMM directly (older markets); with one it signs the program's decide.
async function squadsStep(r: Resolver, roles: Roles, e: Entry, c: PmAmmClient, now: number, dispute?: ResolveIntent["dispute"]): Promise<string> {
  const live = (await proposalsFor(r, e.betVault)).find((p) => LIVE.includes(p.kind));
  if (!live) {
    if (!roles.bot) return "no proposal yet";
    const d = await derive("bot", e);
    const i = intentOf(e, d, dispute);
    const index = await propose(c, r, roles.bot, i);
    await approve(c, r, roles.bot, index, i);
    return `${dispute ? "dispute: " : ""}proposed #${index} ${d.side} sha256:${d.evidence.slice(0, 12)}`;
  }

  // Whoever signs next rebuilds the answer itself and only signs if the memo matches it.
  const mine = async (role: string) => {
    const d = await derive(role, e);
    return d.side === live.side && d.evidence === live.sha256 ? d : null;
  };
  const signed = (k?: Keypair) => !!k && live.approved.some((a) => a.equals(k.publicKey));

  if (live.kind === "Active") {
    if (roles.bot && !signed(roles.bot)) {
      const d = await mine("bot");
      if (!d) return `#${live.index} does not match fpl, bot will not sign`;
      await approve(c, r, roles.bot, live.index, intentOf(e, d, dispute));
      return `bot approved #${live.index}`;
    }
    if (roles.checker && !signed(roles.checker)) {
      const d = await mine("checker");
      if (!d) return `#${live.index} does not match fpl, checker will not sign`;
      await approve(client(roles.checker), r, roles.checker, live.index, intentOf(e, d, dispute));
      return `checker approved #${live.index}`;
    }
    return `#${live.index} waiting on a second signer`;
  }
  if (live.kind === "Approved") {
    if (live.unlocksAt && now < live.unlocksAt) return `#${live.index} time lock, ${live.unlocksAt - now}s left`;
    if (!roles.bot) return `#${live.index} approved, bot executes`;
    if (!(await mine("bot"))) return `#${live.index} does not match fpl, bot will not execute`;
    await execute(r, roles.bot, live.index);
    return `executed #${live.index}`;
  }
  return `#${live.index} ${live.kind.toLowerCase()}`;
}
