// Devnet drip: a new wallet gets 0.01 devnet SOL (fees + token accounts) and 100 test usdc, once.
// Devnet only, test money only. DRIP_KEY is a devnet-only key, never the bot or checker.
// No web3.js here (its websocket dep breaks the function bundle): the tx is built by hand.
// The client sends its usdc token account; the ATA program rejects any address that is not the real one.
import nacl from "tweetnacl";
import bs58 from "bs58";

const RPC = "https://api.devnet.solana.com";
const MINT = "BcKBFb3frqt8i1od21e3hwhXEPjBXk6CgojsynFTr1Ew"; // test usdc, src/ids.ts USDC_DEVNET
const SYSTEM = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const LAMPORTS = 10_000_000n, AMOUNT = 100_000_000n; // 0.01 sol, 100 test usdc

const rpc = async <T>(method: string, params: unknown[]): Promise<T> => {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(j.error.message);
  return j.result as T;
};
const u64 = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b; };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((t, x) => t + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const isKey = (s: unknown): s is string => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && bs58.decode(s).length === 32;

export async function POST(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { to?: unknown; ata?: unknown };
  if (!isKey(body.to) || !isKey(body.ata)) return json(400, { error: "bad address" });
  const raw = process.env.DRIP_KEY;
  if (!raw) return json(503, { error: "drip off" });
  const kp = nacl.sign.keyPair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  const drip = bs58.encode(kp.publicKey);
  const dripAta = "3nQurWREHEjws2mPV78u3dTfkESqGjAs4fxWYijP2pCB"; // the drip key's own test usdc account
  if (await rpc<{ value: unknown }>("getAccountInfo", [body.ata, { encoding: "base64", commitment: "confirmed" }]).then((r) => r.value)) return json(409, { error: "already dripped" });
  const { value: { blockhash } } = await rpc<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);

  // accounts: [signer+w] drip, [w] to, ata, dripAta, [r] mint, system, token, ata program
  const keys = [drip, body.to, body.ata, dripAta, MINT, SYSTEM, TOKEN, ATA_PROGRAM];
  const ix = (prog: number, accts: number[], data: Uint8Array) => cat(Uint8Array.of(prog, accts.length, ...accts, data.length), data);
  const transfer = ix(5, [0, 1], cat(Uint8Array.of(2, 0, 0, 0), u64(LAMPORTS)));
  const createAta = ix(7, [0, 2, 1, 4, 5, 6], Uint8Array.of(1));
  const send = ix(6, [3, 4, 2, 0], cat(Uint8Array.of(12), u64(AMOUNT), Uint8Array.of(6)));
  const msg = cat(Uint8Array.of(1, 0, 4, keys.length), ...keys.map((k) => bs58.decode(k)), bs58.decode(blockhash), Uint8Array.of(3), transfer, createAta, send);
  const tx = cat(Uint8Array.of(1), nacl.sign.detached(msg, kp.secretKey), msg);
  try {
    const sig = await rpc<string>("sendTransaction", [Buffer.from(tx).toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
    return json(200, { sig, sol: 0.01, usdc: 100 });
  } catch (e) { return json(502, { error: (e as Error).message.slice(0, 200) }); }
}
