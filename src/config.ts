import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// One switch: RIVALS_NET=fork (surfpool mainnet fork, $0), devnet (public, test usdc, $0) or mainnet.
export const NET = (process.env.RIVALS_NET ?? "fork") as "fork" | "devnet" | "mainnet";

// Dry run: fork semantics on a separate surfpool (RIVALS_RPC), its own state files, so a mainnet launch is costed at $0.
export const DRY = process.env.RIVALS_DRY === "1";
if (DRY && (NET !== "fork" || !process.env.RIVALS_RPC || process.env.RIVALS_RPC.includes(":8899")))
  throw new Error("dry run needs RIVALS_NET=fork and RIVALS_RPC on a spare surfpool, not :8899");
export const TAG = DRY ? "dry" : NET; // names squads.<tag>.json and markets.<tag>.json

export const RPC =
  process.env.RIVALS_RPC ??
  (NET === "fork" ? "http://127.0.0.1:8899" : NET === "devnet" ? "https://api.devnet.solana.com" : "https://api.mainnet-beta.solana.com");

export { MEMO, PM_AMM, RESOLVER_PROGRAM, SQUADS, TXORACLE } from "./ids.js";
import { usdcFor } from "./ids.js";
export const USDC = usdcFor(NET);

// Resolver policy: 2 of 3 signers, 2h veto window before any resolve executes.
export const THRESHOLD = 2;
export const TIMELOCK_SECS = 2 * 60 * 60;

export const HOME = process.env.RIVALS_HOME ?? join(homedir(), ".rivals");
export const FPL_BASE = process.env.FPL_BASE ?? "https://fantasy.premierleague.com/api";

export const connection = () => new Connection(RPC, "confirmed");

// Keys are read from disk at runtime, never committed or logged.
export function loadKey(name: string): Keypair {
  const raw = JSON.parse(readFileSync(join(HOME, name), "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

export const readJson = <T>(name: string): T =>
  JSON.parse(readFileSync(join(HOME, name), "utf8")) as T;
