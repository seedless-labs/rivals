// surfpool cheatcodes. Fork only: funds and clock moves never touch mainnet.
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { NET, RPC, USDC, connection } from "./config.js";

async function cheat(method: string, params: unknown[]) {
  if (NET !== "fork") throw new Error("cheatcodes are fork only");
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

export async function fund(who: PublicKey, usdc: number, sol = 2) {
  await cheat("surfnet_setAccount", [who.toBase58(), { lamports: sol * 1e9 }]);
  await cheat("surfnet_setTokenAccount", [who.toBase58(), USDC.toBase58(), { amount: usdc * 1e6 }]);
}

// Clock sysvar time: getBlockTime lags it after a time travel.
export async function chainTime(): Promise<number> {
  const a = await connection().getAccountInfo(SYSVAR_CLOCK_PUBKEY);
  return Number(a!.data.readBigInt64LE(32));
}

// Move the fork clock forward by secs (plus a small margin).
export async function warp(secs: number) {
  const target = (await chainTime()) + secs + 5;
  await cheat("surfnet_timeTravel", [{ absoluteTimestamp: target * 1000 }]);
}
