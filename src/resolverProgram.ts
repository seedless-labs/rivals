// Client for our Pinocchio program rivals_resolver (programs/rivals_resolver).
// Optimistic resolution for pm-AMM bet vaults: propose with a bond + sha256 of the FPL data,
// challenge window, permissionless finalize (CPI pm-AMM resolve_bet_vault), Squads vault decides disputes.
// No node imports: the browser bundle uses this file too.
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { PM_AMM, RESOLVER_PROGRAM } from "./ids.js";

export type Side = "yes" | "no";
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const sideByte = (s: Side) => (s === "yes" ? 0 : 1);
const pda = (seeds: (Buffer | Uint8Array)[], program = RESOLVER_PROGRAM) => PublicKey.findProgramAddressSync(seeds, program)[0];

export const configPda = (program = RESOLVER_PROGRAM) => pda([Buffer.from("config")], program);
/** The key pm-AMM sees as the bet vault's resolver. */
export const resolverAuthority = (program = RESOLVER_PROGRAM) => pda([Buffer.from("resolver")], program);
export const claimPda = (betVault: PublicKey, program = RESOLVER_PROGRAM) => pda([Buffer.from("claim"), betVault.toBuffer()], program);
const programData = (program: PublicKey) => pda([program.toBuffer()], LOADER);

const ix = (program: PublicKey, keys: [PublicKey, boolean, boolean][], data: Buffer) =>
  new TransactionInstruction({ programId: program, keys: keys.map(([pubkey, isSigner, isWritable]) => ({ pubkey, isSigner, isWritable })), data });
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const i64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigInt64LE(n); return b; };

/** Once, by the program's upgrade authority. */
export function initConfigIx(authority: PublicKey, backstop: PublicKey, bondLamports: bigint, windowSecs: bigint, program = RESOLVER_PROGRAM) {
  return ix(program, [[authority, true, true], [configPda(program), false, true], [program, false, false], [programData(program), false, false], [SystemProgram.programId, false, false]],
    Buffer.concat([Buffer.from([0]), backstop.toBuffer(), u64(bondLamports), i64(windowSecs)]));
}

/** Anyone: post the result with the bond. evidenceHex = sha256 of the FPL data the result was read from. */
export function proposeIx(poster: PublicKey, betVault: PublicKey, market: PublicKey, side: Side, evidenceHex: string, program = RESOLVER_PROGRAM) {
  const hash = Buffer.from(evidenceHex, "hex");
  if (hash.length !== 32) throw new Error("evidence must be a sha256 hex digest");
  return ix(program, [[poster, true, true], [configPda(program), false, false], [claimPda(betVault, program), false, true], [betVault, false, false], [market, false, false], [SystemProgram.programId, false, false]],
    Buffer.concat([Buffer.from([1, sideByte(side)]), hash]));
}

/** Anyone, inside the window: matching bond freezes the claim for the backstop. */
export function disputeIx(challenger: PublicKey, betVault: PublicKey, program = RESOLVER_PROGRAM) {
  return ix(program, [[challenger, true, true], [configPda(program), false, false], [claimPda(betVault, program), false, true], [SystemProgram.programId, false, false]], Buffer.from([2]));
}

/** Anyone, after the window, if undisputed: resolves the pm-AMM market and returns the bond. */
export function finalizeIx(betVault: PublicKey, market: PublicKey, poster: PublicKey, program = RESOLVER_PROGRAM) {
  return ix(program, [[configPda(program), false, false], [claimPda(betVault, program), false, true], [resolverAuthority(program), false, false], [betVault, false, false], [market, false, true], [PM_AMM, false, false], [poster, false, true]], Buffer.from([3]));
}

/** Backstop (the Squads vault) only, after a dispute. The right side takes both bonds. */
export function decideIx(backstop: PublicKey, betVault: PublicKey, market: PublicKey, poster: PublicKey, challenger: PublicKey, side: Side, program = RESOLVER_PROGRAM) {
  return ix(program, [[backstop, true, false], [configPda(program), false, false], [claimPda(betVault, program), false, true], [resolverAuthority(program), false, false], [betVault, false, false], [market, false, true], [PM_AMM, false, false], [poster, false, true], [challenger, false, true]],
    Buffer.from([4, sideByte(side)]));
}

export type ClaimStatus = "pending" | "disputed" | "finalized";
export interface Claim {
  status: ClaimStatus; side: Side; decidedBy: "window" | "backstop";
  betVault: PublicKey; market: PublicKey; poster: PublicKey; challenger: PublicKey | null;
  evidence: string; bond: bigint; deadline: number; proposedAt: number;
}
export function decodeClaim(d: Uint8Array): Claim {
  const b = Buffer.from(d);
  if (b.length !== 192) throw new Error("not a claim");
  const key = (o: number) => new PublicKey(b.subarray(o, o + 32));
  const ch = key(104);
  return {
    status: (["", "pending", "disputed", "finalized"] as const)[b[0]] as ClaimStatus,
    side: b[1] === 0 ? "yes" : "no",
    decidedBy: b[3] === 1 ? "backstop" : "window",
    betVault: key(8), market: key(40), poster: key(72), challenger: ch.equals(PublicKey.default) ? null : ch,
    evidence: b.subarray(136, 168).toString("hex"), bond: b.readBigUInt64LE(168),
    deadline: Number(b.readBigInt64LE(176)), proposedAt: Number(b.readBigInt64LE(184)),
  };
}

export interface Config { backstop: PublicKey; bond: bigint; windowSecs: number }
export function decodeConfig(d: Uint8Array): Config {
  const b = Buffer.from(d);
  if (b.length !== 56) throw new Error("not a config");
  return { backstop: new PublicKey(b.subarray(8, 40)), bond: b.readBigUInt64LE(40), windowSecs: Number(b.readBigInt64LE(48)) };
}

// Any Connection works; typed loosely so node and browser share it.
type Reader = { getAccountInfo(k: PublicKey): Promise<{ data: Uint8Array } | null> };
export async function fetchConfig(conn: Reader, program = RESOLVER_PROGRAM): Promise<Config | null> {
  const a = await conn.getAccountInfo(configPda(program));
  return a ? decodeConfig(a.data) : null;
}
export async function fetchClaim(conn: Reader, betVault: PublicKey, program = RESOLVER_PROGRAM): Promise<Claim | null> {
  const a = await conn.getAccountInfo(claimPda(betVault, program));
  return a ? decodeClaim(a.data) : null;
}
