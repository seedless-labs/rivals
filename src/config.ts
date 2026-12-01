import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// One switch: RIVALS_NET=fork (surfpool mainnet fork, $0) or mainnet.
export const NET = (process.env.RIVALS_NET ?? "fork") as "fork" | "mainnet";

export const RPC =
  process.env.RIVALS_RPC ??
  (NET === "fork" ? "http://127.0.0.1:8899" : "https://api.mainnet-beta.solana.com");

export const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const SQUADS = new PublicKey("SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf");
export const TXORACLE = new PublicKey("9ExbZjAapQww1vfcisDmrngPinHTEfpjYRWMunJgcKaA");
export const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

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
