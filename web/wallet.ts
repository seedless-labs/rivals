// Signing. Solflare signs every trade the user makes. On the fork only, a burner key funded by
// surfpool cheatcodes lets a judge trade with no wallet and no money. Keys never leave the tab.
import * as SolflareMod from "@solflare-wallet/sdk";
// cjs package: the class sits on .default under node resolution, at the top level under vite
const Solflare = ((SolflareMod as unknown as { default?: unknown }).default ?? SolflareMod) as new () => { connect(): Promise<unknown>; publicKey: PublicKey | null; signTransaction(tx: Transaction): Promise<Transaction> };
import { Connection, Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { USDC, USDC_DEVNET } from "../src/ids.js";

export interface Signer { publicKey: PublicKey; kind: "solflare" | "burner"; sign(tx: Transaction): Promise<Transaction> }

export async function solflare(): Promise<Signer> {
  const w = new Solflare();
  await w.connect();
  if (!w.publicKey) throw new Error("solflare did not connect");
  return { publicKey: w.publicKey, kind: "solflare", sign: (tx) => w.signTransaction(tx) as Promise<Transaction> };
}

async function cheat(rpc: string, method: string, params: unknown[]) {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
}

// Fork only. Caller checks the net; this also refuses any rpc that is not local.
export async function burner(rpc: string, usdc = 100): Promise<Signer> {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(rpc)) throw new Error("burner is fork only");
  let k: Keypair;
  try { const s = sessionStorage.getItem("rivals.burner"); k = s ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s))) : Keypair.generate(); sessionStorage.setItem("rivals.burner", JSON.stringify([...k.secretKey])); }
  catch { k = Keypair.generate(); }
  await cheat(rpc, "surfnet_setAccount", [k.publicKey.toBase58(), { lamports: 2e9 }]);
  await cheat(rpc, "surfnet_setTokenAccount", [k.publicKey.toBase58(), USDC.toBase58(), { amount: usdc * 1e6 }]);
  return { publicKey: k.publicKey, kind: "burner", sign: async (tx) => { tx.partialSign(k); return tx; } };
}

// Devnet only: a browser wallet the drip funds once (0.01 devnet sol + 100 test usdc). Test money, nothing real.
export async function devnetWallet(): Promise<Signer> {
  let k: Keypair;
  try { const s = localStorage.getItem("rivals.devnet"); k = s ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s))) : Keypair.generate(); localStorage.setItem("rivals.devnet", JSON.stringify([...k.secretKey])); }
  catch { k = Keypair.generate(); }
  const r = await fetch("/api/drip", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ to: k.publicKey.toBase58(), ata: getAssociatedTokenAddressSync(USDC_DEVNET, k.publicKey).toBase58() }) });
  if (!r.ok && r.status !== 409) throw new Error(`drip: ${((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.status}`);
  return { publicKey: k.publicKey, kind: "burner", sign: async (tx) => { tx.partialSign(k); return tx; } };
}

export async function send(conn: Connection, s: Signer, ixs: TransactionInstruction[]): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = await s.sign(new Transaction({ feePayer: s.publicKey, blockhash, lastValidBlockHeight }).add(...ixs));
  const sig = await conn.sendRawTransaction(tx.serialize());
  const r = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error(`trade failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}

export async function usdcBalance(conn: Connection, who: PublicKey, mint: PublicKey = USDC): Promise<number> {
  const r = await conn.getParsedTokenAccountsByOwner(who, { mint });
  return r.value.reduce((t, a) => t + (a.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0);
}
