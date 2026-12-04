// Squads v4 multisig. New markets resolve through rivals_resolver and this vault only decides
// disputes (the program's backstop); markets listed before it still name this vault as resolver.
// 2 of 3 must approve (bot, cloud checker, owner) and nothing executes until the 2h time lock passes.
// Every proposal carries a memo with sha256 of the FPL data it was decided on.
import * as sq from "@sqds/multisig";
import {
  ComputeBudgetProgram, Keypair, PublicKey, Transaction, TransactionInstruction, TransactionMessage,
} from "@solana/web3.js";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PmAmmClient, Side } from "@pm-amm/sdk";
import { HOME, MEMO, NET, TAG, PM_AMM, SQUADS, THRESHOLD, TIMELOCK_SECS, connection, readJson } from "./config.js";
import { resolveIx } from "./markets.js";
import { decideIx } from "./resolverProgram.js";

const { Permission, Permissions } = sq.types;
const FILE = `squads.${TAG}.json`;

export interface Resolver { multisig: PublicKey; vault: PublicKey }

async function send(ixs: TransactionInstruction[], payer: Keypair, extra: Keypair[] = []) {
  const conn = connection();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
  tx.sign(payer, ...extra);
  const sig = await conn.sendRawTransaction(tx.serialize()); // preflight on: failures throw here
  const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}

export function loadResolver(): Resolver {
  const j = readJson<{ multisig: string; vault: string }>(FILE);
  return { multisig: new PublicKey(j.multisig), vault: new PublicKey(j.vault) };
}

// One-time setup. No config authority: membership, threshold and time lock are frozen after creation.
export async function createResolver(bot: Keypair, checker: PublicKey, owner: PublicKey): Promise<Resolver> {
  if (existsSync(join(HOME, FILE))) throw new Error(`${FILE} exists; refusing to replace the resolver`);
  const createKey = Keypair.generate();
  const [multisig] = sq.getMultisigPda({ createKey: createKey.publicKey, programId: SQUADS });
  const [vault] = sq.getVaultPda({ multisigPda: multisig, index: 0, programId: SQUADS });
  const [programConfig] = sq.getProgramConfigPda({ programId: SQUADS });
  const { treasury } = await sq.accounts.ProgramConfig.fromAccountAddress(connection(), programConfig);
  const ix = sq.instructions.multisigCreateV2({
    treasury, createKey: createKey.publicKey, creator: bot.publicKey, multisigPda: multisig,
    configAuthority: null, threshold: THRESHOLD, timeLock: TIMELOCK_SECS, rentCollector: null,
    members: [
      { key: bot.publicKey, permissions: Permissions.fromPermissions([Permission.Initiate, Permission.Vote, Permission.Execute]) },
      { key: checker, permissions: Permissions.fromPermissions([Permission.Vote, Permission.Execute]) },
      { key: owner, permissions: Permissions.all() },
    ],
    programId: SQUADS,
  });
  const sig = await send([ix], bot, [createKey]);
  writeFileSync(join(HOME, FILE), JSON.stringify({ multisig: multisig.toBase58(), vault: vault.toBase58(), sig }, null, 2), { mode: 0o600 });
  return { multisig, vault };
}

export const evidenceHash = (fplData: Uint8Array | string) => createHash("sha256").update(fplData).digest("hex");

// dispute: set when the market resolves through our program and a claim was disputed. The vault
// then signs the program's decide instead of calling pm-AMM directly (the program PDA is the resolver).
export interface ResolveIntent { betVault: PublicKey; market: PublicKey; side: Side; evidence: string; dispute?: { poster: PublicKey; challenger: PublicKey } }

// The exact two instructions the vault will sign: memo, then pm-AMM resolve. Approvers rebuild this independently.
export async function intentIxs(c: PmAmmClient, r: Resolver, i: ResolveIntent): Promise<TransactionInstruction[]> {
  const memo = new TransactionInstruction({
    programId: MEMO, keys: [],
    data: Buffer.from(`rivals:resolve:${i.betVault.toBase58()}:${i.side}:sha256:${i.evidence}`),
  });
  if (i.dispute) return [memo, decideIx(r.vault, i.betVault, i.market, i.dispute.poster, i.dispute.challenger, i.side)];
  return [memo, await resolveIx(c, r.vault, i.betVault, i.market, i.side)];
}

export async function propose(c: PmAmmClient, r: Resolver, bot: Keypair, i: ResolveIntent): Promise<bigint> {
  const ms = await sq.accounts.Multisig.fromAccountAddress(connection(), r.multisig);
  const transactionIndex = BigInt(ms.transactionIndex.toString()) + 1n;
  const { blockhash } = await connection().getLatestBlockhash("confirmed");
  const transactionMessage = new TransactionMessage({ payerKey: r.vault, recentBlockhash: blockhash, instructions: await intentIxs(c, r, i) });
  const create = sq.instructions.vaultTransactionCreate({
    multisigPda: r.multisig, transactionIndex, creator: bot.publicKey, vaultIndex: 0,
    ephemeralSigners: 0, transactionMessage, programId: SQUADS,
  });
  const proposal = sq.instructions.proposalCreate({ multisigPda: r.multisig, transactionIndex, creator: bot.publicKey, programId: SQUADS });
  await send([create, proposal], bot);
  return transactionIndex;
}

// Compare the stored vault transaction byte for byte with the intent this approver rebuilt from its own data.
export async function verify(c: PmAmmClient, r: Resolver, index: bigint, i: ResolveIntent): Promise<void> {
  const [txPda] = sq.getTransactionPda({ multisigPda: r.multisig, index, programId: SQUADS });
  const vt = await sq.accounts.VaultTransaction.fromAccountAddress(connection(), txPda);
  const m = vt.message;
  if (vt.vaultIndex !== 0) throw new Error("wrong vault index");
  if (m.addressTableLookups.length) throw new Error("lookup tables not allowed");
  const want = await intentIxs(c, r, i);
  if (m.instructions.length !== want.length) throw new Error(`expected ${want.length} ixs, got ${m.instructions.length}`);
  m.instructions.forEach((got, n) => {
    const w = want[n];
    if (!m.accountKeys[got.programIdIndex].equals(w.programId)) throw new Error(`ix ${n}: program mismatch`);
    const keys = Array.from(got.accountIndexes, (k) => m.accountKeys[k]);
    if (keys.length !== w.keys.length || keys.some((k, j) => !k.equals(w.keys[j].pubkey))) throw new Error(`ix ${n}: accounts mismatch`);
    if (!Buffer.from(got.data).equals(w.data)) throw new Error(`ix ${n}: data mismatch`);
  });
  if (!m.accountKeys.some((k) => k.equals(PM_AMM))) throw new Error("no pm-amm instruction");
}

export async function approve(c: PmAmmClient, r: Resolver, member: Keypair, index: bigint, i: ResolveIntent) {
  await verify(c, r, index, i); // never sign what you did not rebuild yourself
  return send([sq.instructions.proposalApprove({ multisigPda: r.multisig, transactionIndex: index, member: member.publicKey, programId: SQUADS })], member);
}

// Owner veto during the time lock: one reject plus one more member kills it (2 of 3).
export async function reject(r: Resolver, member: Keypair, index: bigint) {
  return send([sq.instructions.proposalReject({ multisigPda: r.multisig, transactionIndex: index, member: member.publicKey, programId: SQUADS })], member);
}

export async function execute(r: Resolver, member: Keypair, index: bigint) {
  const { instruction } = await sq.instructions.vaultTransactionExecute({
    connection: connection(), multisigPda: r.multisig, transactionIndex: index, member: member.publicKey, programId: SQUADS,
  });
  return send([ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }), instruction], member);
}
