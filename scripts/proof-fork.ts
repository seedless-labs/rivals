// Gate 4 on the surfpool mainnet fork: a real TxLINE fixture (Everton 1-1 Liverpool) is proven on-chain.
// The true claim (draw) must return true; a false claim (home scored > 1) must return false.
import { NET, loadKey } from "../src/config.js";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { connection } from "../src/config.js";
import { prove, type Predicate } from "../src/proof.js";

if (NET !== "fork") throw new Error("proof-fork runs on the fork only");
const FIXTURE = 18146919, KEYS = [1, 2]; // home goals, away goals
const bot = loadKey("bot.json");
// surfpool 1.0.0 has no ed25519 precompile: this gate runs on solana-test-validator with txoracle cloned from mainnet.
const conn = connection();
await conn.confirmTransaction(await conn.requestAirdrop(bot.publicKey, 2 * LAMPORTS_PER_SOL), "confirmed");

const draw: Predicate[] = [{ binary: { a: 0, b: 1, op: "Subtract", cmp: "EqualTo", threshold: 0 } }];
const t = await prove(bot, FIXTURE, KEYS, draw);
console.log("stats", JSON.stringify(t.proof.stats), "seq", t.proof.seq);
console.log("draw ->", t.result, t.sig);
if (t.result !== true) throw new Error("SECURITY: true claim did not prove");

const wrong: Predicate[] = [{ single: { index: 0, cmp: "GreaterThan", threshold: 1 } }];
const f = await prove(bot, FIXTURE, KEYS, wrong);
console.log("home>1 ->", f.result, f.sig ?? "(reverted PredicateFailed)");
if (f.result !== false) throw new Error("SECURITY: false claim proved true");
console.log("GATE 4 PASS");
