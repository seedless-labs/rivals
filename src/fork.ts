// surfpool cheatcodes. Fork only: funds and clock moves never touch mainnet.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair, PublicKey, SYSVAR_CLOCK_PUBKEY, Transaction } from "@solana/web3.js";
import { HOME, NET, RPC, USDC, connection } from "./config.js";
import { RESOLVER_PROGRAM } from "./ids.js";
import { configPda, fetchConfig, initConfigIx } from "./resolverProgram.js";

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

// rivals_resolver on the fork: deploy it if absent and point its config at this Squads vault.
// The fork deployer is a throwaway key that is upgrade authority on the fork only.
export const FORK_BOND = 50_000_000n, FORK_WINDOW = 600n; // 0.05 SOL, 10 min
export async function ensureForkResolver(backstop: PublicKey) {
  if (NET !== "fork") throw new Error("ensureForkResolver is fork only");
  const conn = connection();
  const depFile = join(HOME, "resolver-fork-deployer.json");
  if (!existsSync(depFile)) writeFileSync(depFile, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  const deployer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(depFile, "utf8"))));
  if (!(await conn.getAccountInfo(RESOLVER_PROGRAM))) {
    await cheat("surfnet_setAccount", [deployer.publicKey.toBase58(), { lamports: 20e9 }]);
    const dir = new URL("../programs/rivals_resolver/target/deploy/", import.meta.url).pathname;
    execFileSync("solana", ["program", "deploy", "--url", RPC, "--use-rpc", "--max-sign-attempts", "50", "--keypair", depFile,
      "--program-id", join(dir, "rivals_resolver-keypair.json"), join(dir, "rivals_resolver.so")], { stdio: "inherit" });
  }
  const cfg = await fetchConfig(conn);
  if (cfg?.backstop.equals(backstop)) return cfg;
  if (cfg) await cheat("surfnet_resetAccount", [configPda().toBase58()]);
  await cheat("surfnet_setAccount", [deployer.publicKey.toBase58(), { lamports: 20e9 }]);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: deployer.publicKey, blockhash, lastValidBlockHeight }).add(initConfigIx(deployer.publicKey, backstop, FORK_BOND, FORK_WINDOW));
  tx.sign(deployer);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  return (await fetchConfig(conn))!;
}
