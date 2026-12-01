// TxLINE public proof: the final score of a real fixture, checked on-chain by validate_stat_v4.
// Flow: book fixture (free quote, backend-signed) -> finalised seq -> stat-validation-v4 payload
// -> validate_fixture_for_tree (worker ticket) -> Ed25519 + validate_stat_v4 -> read bool -> close ticket.
// Every API response is checked against the backend key locally before anything is signed.
import { BN, BorshCoder, type Idl } from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram, Ed25519Program, Keypair, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY,
  Transaction, TransactionInstruction,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import nacl from "tweetnacl";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { TXORACLE, connection, readJson } from "./config.js";

const IDL = JSON.parse(readFileSync(new URL("../idl/txoracle.mainnet.json", import.meta.url), "utf8")) as Idl;
if (IDL.address !== TXORACLE.toBase58()) throw new Error("txoracle idl address mismatch");
const coder = new BorshCoder(IDL);

const API = process.env.TXLINE_API ?? "https://txline.txodds.com/api";
export const TXLINE_MINT = new PublicKey("Zhw9TVKp68a1QrftncMSd6ELXKDtpVMNuMGr1jNwdeL");
export const BACKEND = new PublicKey("54Wot8oX53yKTtfoJwMc8RHrsqL1p6WC71devAoB1GGT");
const STAT_DOMAIN = 1;
const MAX_PRICE = BigInt(process.env.TXLINE_MAX_PRICE ?? "0"); // raw TXLINE; refuse any quote above this

// ---------- api (session tokens are read per call, never logged) ----------
async function api(path: string): Promise<Response> {
  const s = readJson<{ jwt: string; apiToken: string }>("txline-session.json");
  const r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${s.jwt}`, "X-Api-Token": s.apiToken } });
  if (!r.ok) throw new Error(`txline ${path.split("?")[0]} -> ${r.status}`);
  return r;
}

export interface ScoreRecord { Seq: number; Action?: string; StatusId?: number; FixtureId: number; [k: string]: unknown }

// /scores/historical is server-sent events: one JSON record per `data:` line.
export async function scoreHistory(fixtureId: number): Promise<ScoreRecord[]> {
  const raw = await (await api(`/scores/historical/${fixtureId}`)).text();
  return raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)) as ScoreRecord);
}

export async function finalSeq(fixtureId: number): Promise<{ seq: number; record: ScoreRecord }> {
  const recs = (await scoreHistory(fixtureId)).filter((r) => r.FixtureId === fixtureId);
  const fin = recs.filter((r) => r.Action === "game_finalised");
  if (fin.length !== 1) throw new Error(`fixture ${fixtureId}: expected 1 game_finalised record, got ${fin.length}`);
  return { seq: fin[0].Seq, record: fin[0] };
}

// ---------- payload mapping ----------
type Hash = number[];
const parseHash = (x: unknown): Hash => {
  const b = typeof x === "string" ? Buffer.from(x, x.length === 64 ? "hex" : "base64") : Buffer.from(x as number[]);
  if (b.length !== 32) throw new Error(`bad hash length ${b.length}`);
  return Array.from(b);
};
const parseMask = (x: unknown): number[] | null => {
  if (x == null) return null;
  const b = typeof x === "string" ? Buffer.from(x, x.length === 1024 ? "hex" : "base64") : Buffer.from(x as number[]);
  if (b.length !== 512) throw new Error(`bad mask length ${b.length}`);
  return Array.from(b);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;
const node = (n: Raw) => ({ hash: parseHash(n.hash), is_right_sibling: Boolean(n.isRightSibling ?? n.is_right_sibling) });
const big = (x: Raw) => new BN(String(x)); // anchor borsh wants BN for i64

export interface StatProof {
  fixtureId: number;
  seq: number;
  ts: number;                     // ms, from the payload
  keys: number[];
  stats: { key: number; value: number; period: number }[];
  payload: Record<string, unknown>; // StatValidationPayload enum value, coder-shaped
  payloadBytes: Buffer;
  summary: Record<string, unknown>;
  mainTreeProof: Record<string, unknown>[];
  signature: Buffer;
}

export function mapV4(fixtureId: number, seq: number, keys: number[], res: Raw): StatProof {
  const p = res.payload;
  const isV2 = res.version === "v2" || res.version === 2 || p.rawMask != null || p.raw_mask != null
    || p.leaves.some((l: Raw) => l.isZero !== undefined || l.is_zero !== undefined);
  const common = {
    ts: big(p.ts),
    event_stat_root: parseHash(p.eventStatRoot),
    fixture_proof: p.fixtureProof.map(node),
    multiproof_hashes: p.multiproofHashes.map(node),
    leaf_indices: p.leafIndices.map(Number),
  };
  const stat = (l: Raw) => ({ key: Number(l.stat.key), value: Number(l.stat.value), period: Number(l.stat.period) });
  const payload = isV2
    ? { V2: { ...common, leaves: p.leaves.map((l: Raw) => ({ stat: stat(l), is_zero: Boolean(l.isZero ?? l.is_zero) })), raw_mask: parseMask(p.rawMask ?? p.raw_mask) } }
    : { V1: { ...common, leaves: p.leaves.map((l: Raw) => ({ stat: stat(l), stat_proof: (l.statProof ?? l.stat_proof ?? []).map(node) })) } };
  const s = p.summary;
  const summary = {
    fixture_id: big(s.fixtureId),
    update_stats: { update_count: Number(s.updateStats.updateCount), min_timestamp: big(s.updateStats.minTimestamp), max_timestamp: big(s.updateStats.maxTimestamp) },
    sub_tree_root: parseHash(s.eventStatsSubTreeRoot ?? s.eventsSubTreeRoot ?? s.subTreeRoot),
  };
  if (Number(s.fixtureId) !== fixtureId) throw new Error(`summary fixture ${s.fixtureId} != ${fixtureId}`);
  const stats = p.leaves.map(stat);
  // The API must answer exactly the keys we asked for, in order: predicates index into this list.
  if (stats.length !== keys.length || stats.some((x: { key: number }, i: number) => x.key !== keys[i])) {
    throw new Error(`leaves ${stats.map((x: { key: number }) => x.key)} != requested ${keys}`);
  }
  const payloadBytes = coder.types.encode("StatValidationPayload", payload);
  const signature = Buffer.from(res.signature, "base64");
  const digest = createHash("sha256").update(payloadBytes).digest();
  if (!nacl.sign.detached.verify(digest, signature, BACKEND.toBytes())) throw new Error("stat payload signature does not verify against the txline backend key");
  return { fixtureId, seq, ts: Number(p.ts), keys, stats, payload, payloadBytes, summary, mainTreeProof: p.mainTreeProof.map(node), signature };
}

export async function fetchProof(fixtureId: number, seq: number, keys: number[]): Promise<StatProof> {
  const res = await (await api(`/scores/stat-validation-v4?fixtureId=${fixtureId}&seq=${seq}&statKeys=${keys.join(",")}`)).json();
  return mapV4(fixtureId, seq, keys, res);
}

// ---------- strategies ----------
export type Cmp = "GreaterThan" | "LessThan" | "EqualTo";
export type Predicate =
  | { single: { index: number; cmp: Cmp; threshold: number } }
  | { binary: { a: number; b: number; op: "Add" | "Subtract"; cmp: Cmp; threshold: number } };

export function strategy(preds: Predicate[]) {
  return {
    geometric_targets: [],
    distance_predicate: null,
    discrete_predicates: preds.map((p) => "single" in p
      ? { Single: { index: p.single.index, predicate: { threshold: p.single.threshold, comparison: { [p.single.cmp]: {} } } } }
      : { Binary: { index_a: p.binary.a, index_b: p.binary.b, op: { [p.binary.op]: {} }, predicate: { threshold: p.binary.threshold, comparison: { [p.binary.cmp]: {} } } } }),
  };
}

// Same predicate evaluated off-chain on the signed leaves: the bot never proposes a side the chain would reject.
export function evalLocal(stats: { value: number }[], preds: Predicate[]): boolean {
  const cmp = (v: number, c: Cmp, t: number) => (c === "GreaterThan" ? v > t : c === "LessThan" ? v < t : v === t);
  return preds.every((p) => "single" in p
    ? cmp(stats[p.single.index].value, p.single.cmp, p.single.threshold)
    : cmp(p.binary.op === "Add" ? stats[p.binary.a].value + stats[p.binary.b].value : stats[p.binary.a].value - stats[p.binary.b].value, p.binary.cmp, p.binary.threshold));
}

// ---------- pdas ----------
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const pda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, TXORACLE)[0];
export const fixtureTicketPda = (user: PublicKey, fixtureId: number) => pda([Buffer.from("fixture_ticket"), user.toBuffer(), u32(fixtureId)]);
export const workerTicketPda = (user: PublicKey, workerId: number) => pda([Buffer.from("worker_ticket"), user.toBuffer(), Buffer.from([STAT_DOMAIN]), u16(workerId)]);
const dailyRootsPda = (tsMs: number) => pda([Buffer.from("daily_scores_roots"), u16(Math.floor(tsMs / 86_400_000))]);
const treasuryPda = () => pda([Buffer.from("token_treasury_v2")]);

const ixData = (name: string, args: Record<string, unknown>) => coder.instruction.encode(name, args);

// ComputeBudget SetLoadedAccountsDataSizeLimit (tag 4); not wrapped by web3.js 1.x.
const loadedLimit = (bytes: number) => new TransactionInstruction({
  programId: ComputeBudgetProgram.programId, keys: [], data: Buffer.concat([Buffer.from([4]), u32(bytes)]),
});
const budget = () => [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), loadedLimit(64 * 1024 * 1024)];

async function send(ixs: TransactionInstruction[], payer: Keypair): Promise<string> {
  const conn = connection();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
  tx.sign(payer);
  const size = tx.serialize().length;
  if (size > 1232) throw new Error(`tx ${size} bytes > 1232`);
  const sig = await conn.sendRawTransaction(tx.serialize());
  const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error(`tx ${sig} failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}

// ---------- booking ----------
export async function book(user: Keypair, fixtureId: number): Promise<string | null> {
  const ticket = fixtureTicketPda(user.publicKey, fixtureId);
  if (await connection().getAccountInfo(ticket)) return null; // already booked
  const q = await (await api(`/quotes/book-fixture?fixtureId=${fixtureId}&pubkey=${user.publicKey.toBase58()}`)).json();
  const qp = q.payload;
  if (qp.user !== user.publicKey.toBase58() || Number(qp.fixtureId) !== fixtureId) throw new Error("quote is for a different user or fixture");
  if (BigInt(qp.price) > MAX_PRICE) throw new Error(`quote price ${qp.price} > max ${MAX_PRICE}`);
  const payload = { user: new PublicKey(qp.user), fixture_id: Number(qp.fixtureId), price: Number(qp.price), ts: big(qp.ts), validity: big(qp.validity) };
  const digest = createHash("sha256").update(coder.types.encode("BookFixturePayload", payload)).digest();
  const sig = Buffer.from(q.signature, "base64");
  if (!nacl.sign.detached.verify(digest, sig, BACKEND.toBytes())) throw new Error("quote signature does not verify");
  const treasury = treasuryPda();
  const userAta = getAssociatedTokenAddressSync(TXLINE_MINT, user.publicKey, false, TOKEN_2022_PROGRAM_ID);
  if (!(await connection().getAccountInfo(userAta))) { // own tx: keeps ed25519 at index 0 of the booking tx
    await send([createAssociatedTokenAccountIdempotentInstruction(user.publicKey, userAta, user.publicKey, TXLINE_MINT, TOKEN_2022_PROGRAM_ID)], user);
  }
  const bookIx = new TransactionInstruction({
    programId: TXORACLE,
    keys: [
      { pubkey: user.publicKey, isSigner: true, isWritable: true },
      { pubkey: ticket, isSigner: false, isWritable: true },
      { pubkey: TXLINE_MINT, isSigner: false, isWritable: false },
      { pubkey: userAta, isSigner: false, isWritable: true },
      { pubkey: getAssociatedTokenAddressSync(TXLINE_MINT, treasury, true, TOKEN_2022_PROGRAM_ID), isSigner: false, isWritable: true },
      { pubkey: treasury, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
      { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: ixData("book_fixture", { payload }),
  });
  const ed = Ed25519Program.createInstructionWithPublicKey({ publicKey: BACKEND.toBytes(), message: digest, signature: sig });
  return send([ed, bookIx], user);
}

// ---------- validation ----------
export async function openWorker(user: Keypair, p: StatProof, workerId: number): Promise<string> {
  const ix = new TransactionInstruction({
    programId: TXORACLE,
    keys: [
      { pubkey: user.publicKey, isSigner: true, isWritable: true },
      { pubkey: workerTicketPda(user.publicKey, workerId), isSigner: false, isWritable: true },
      { pubkey: dailyRootsPda(p.ts), isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: ixData("validate_fixture_for_tree", {
      payload: { ts: big(p.ts), domain: STAT_DOMAIN, worker_id: workerId, summary: p.summary, main_tree_proof: p.mainTreeProof },
    }),
  });
  return send([...budget(), ix], user);
}

export async function closeWorker(user: Keypair, workerId: number): Promise<string | null> {
  const ticket = workerTicketPda(user.publicKey, workerId);
  if (!(await connection().getAccountInfo(ticket))) return null;
  const ix = new TransactionInstruction({
    programId: TXORACLE,
    keys: [
      { pubkey: user.publicKey, isSigner: true, isWritable: true },
      { pubkey: ticket, isSigner: false, isWritable: true },
    ],
    data: ixData("close_worker_ticket", { _domain: STAT_DOMAIN, _worker_id: workerId }),
  });
  return send([ix], user);
}

export interface Verdict { result: boolean; sig: string | null; logs: string[] }

// Sends the proof. A true predicate returns 1; a false one returns 0 or fails with PredicateFailed (6021).
export async function validate(user: Keypair, p: StatProof, preds: Predicate[], workerId: number): Promise<Verdict> {
  const digest = createHash("sha256").update(p.payloadBytes).digest();
  const ed = Ed25519Program.createInstructionWithPublicKey({ publicKey: BACKEND.toBytes(), message: digest, signature: p.signature });
  const ix = new TransactionInstruction({
    programId: TXORACLE,
    keys: [
      { pubkey: user.publicKey, isSigner: true, isWritable: true },
      { pubkey: workerTicketPda(user.publicKey, workerId), isSigner: false, isWritable: false },
      { pubkey: fixtureTicketPda(user.publicKey, p.fixtureId), isSigner: false, isWritable: false },
      { pubkey: SYSVAR_INSTRUCTIONS_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: ixData("validate_stat_v4", { _worker_id: workerId, payload: p.payload, strategy: strategy(preds) }),
  });
  let sig: string;
  try { sig = await send([...budget(), ed, ix], user); }
  catch (e) {
    const logs = ((e as { logs?: string[] }).logs ?? []) as string[];
    const s = (e as Error).message + logs.join("\n");
    if (/PredicateFailed|0x1785|"Custom":6021/.test(s)) return { result: false, sig: null, logs };
    throw e;
  }
  const tx = await connection().getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const logs = tx?.meta?.logMessages ?? [];
  const prefix = `Program return: ${TXORACLE.toBase58()} `;
  const b64 = (tx?.meta as { returnData?: { data: [string, string] } } | undefined)?.returnData?.data?.[0]
    ?? logs.find((l) => l.startsWith(prefix))?.slice(prefix.length).trim();
  if (!b64) throw new Error(`validate ${sig}: no return data`);
  return { result: Buffer.from(b64, "base64")[0] === 1, sig, logs };
}

// One call for the resolver: book, open a worker ticket, prove, close. The ticket is always closed.
export async function prove(user: Keypair, fixtureId: number, keys: number[], preds: Predicate[], workerId = 1) {
  await book(user, fixtureId);
  const { seq } = await finalSeq(fixtureId);
  const p = await fetchProof(fixtureId, seq, keys);
  const local = evalLocal(p.stats, preds);
  await closeWorker(user, workerId); // stale ticket from a crashed run
  await openWorker(user, p, workerId);
  try {
    const v = await validate(user, p, preds, workerId);
    if (v.result !== local) throw new Error(`SECURITY: chain said ${v.result}, local eval said ${local}`);
    return { proof: p, ...v };
  } finally { await closeWorker(user, workerId); }
}
