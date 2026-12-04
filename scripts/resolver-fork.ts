// Fork e2e for our own program rivals_resolver, $0, on the surfpool mainnet fork.
// Deploys the .so, makes it the resolver of fresh pm-AMM bet vaults, then proves:
//   happy path   propose (bond + sha256) -> early finalize refused -> window -> anyone finalizes -> market resolved -> winner claims
//   dispute path wrong result proposed -> disputed -> finalize refused -> non-backstop decide refused
//                -> Squads vault (2 of 3 + 2h lock) signs decide -> right side resolved, challenger takes both bonds
//   guards       init by a non-upgrade-authority refused, second propose refused, vault with another resolver refused
// Build first: (cd programs/rivals_resolver && cargo build-sbf --arch v0). Run: RIVALS_RPC=http://127.0.0.1:8999 tsx scripts/resolver-fork.ts
import { Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOME, NET, RPC, connection, loadKey } from "../src/config.js";
import { fund, warp } from "../src/fork.js";
import { client, commit, createBetVault, launch, settleAndClaim } from "../src/markets.js";
import { approve, createResolver, loadResolver, evidenceHash, execute, propose as squadsPropose, type ResolveIntent } from "../src/resolver.js";
import { RESOLVER_PROGRAM } from "../src/ids.js";
import { claimPda, configPda, decideIx, decodeClaim, disputeIx, finalizeIx, initConfigIx, proposeIx, resolverAuthority } from "../src/resolverProgram.js";

if (NET !== "fork") throw new Error("fork only");
const PROG_DIR = new URL("../programs/rivals_resolver/target/deploy/", import.meta.url).pathname;
const OWNER = new PublicKey("HPtqBBt73sS6HSCY585juCkvUFMbGuUn7PmYSoVrPWqP"); // squads member only, never signs here
const BOND = BigInt(0.05 * LAMPORTS_PER_SOL), WINDOW = 600n;
const conn = connection();

const send = async (ixs: TransactionInstruction[], signers: Keypair[]) =>
  sendAndConfirmTransaction(conn, new Transaction().add(...ixs), signers, { commitment: "confirmed" });
// Expect a custom error from our program (6000 + n, shown as hex in the logs).
async function refused(what: string, code: number, run: () => Promise<unknown>) {
  try { await run(); } catch (e) {
    const s = String((e as Error).message) + JSON.stringify((e as { logs?: string[]; transactionLogs?: string[] }).logs ?? (e as { transactionLogs?: string[] }).transactionLogs ?? []);
    if (s.toLowerCase().includes(`0x${code.toString(16)}`)) { console.log(`  refused ok   ${what} (${code})`); return; }
    throw new Error(`${what}: wrong failure ${s.slice(0, 500)}`);
  }
  throw new Error(`SECURITY: ${what} was allowed`);
}

// Build with --arch v0 (mainnet rejects SBPF v3). --use-rpc: surfpool has no TPU, so buffer writes go over RPC.
function deployProgram() {
  execFileSync("solana", ["program", "deploy", "--url", RPC, "--use-rpc", "--max-sign-attempts", "50", "--keypair", depFile,
    "--program-id", join(PROG_DIR, "rivals_resolver-keypair.json"), join(PROG_DIR, "rivals_resolver.so")], { stdio: "inherit" });
}

// keys: a throwaway fork deployer (= upgrade authority on the fork only)
const depFile = join(HOME, "resolver-fork-deployer.json");
if (!existsSync(depFile)) writeFileSync(depFile, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
const deployer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(depFile, "utf8"))));
const bot = loadKey("bot.json"), checker = loadKey("checker.json");
const yes = Keypair.generate(), no = Keypair.generate(), poster = Keypair.generate(), challenger = Keypair.generate(), stranger = Keypair.generate();
for (const k of [deployer, bot, checker, yes, no, poster, challenger, stranger]) await fund(k.publicKey, 100, 20);

console.log("deploy", RESOLVER_PROGRAM.toBase58());
if (!(await conn.getAccountInfo(RESOLVER_PROGRAM))) deployProgram();

// fork state persists between runs: reuse the saved Squads backstop; if the config names another vault
// (left by an older run), wipe the config on the fork so this run re-inits it.
// The two forks (8899, 8999) share squads.fork.json: set it aside (kept as .bak) if its multisig is not on this fork.
const sqFile = join(HOME, "squads.fork.json");
if (existsSync(sqFile) && !(await conn.getAccountInfo(loadResolver().multisig))) renameSync(sqFile, `${sqFile}.${Date.now()}.bak`);
const r = existsSync(sqFile) ? loadResolver() : await createResolver(bot, checker.publicKey, OWNER);
const cfgNow = await conn.getAccountInfo(configPda());
if (cfgNow && !new PublicKey(cfgNow.data.subarray(8, 40)).equals(r.vault)) {
  await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "surfnet_resetAccount", params: [configPda().toBase58()] }) });
}
await fund(r.vault, 0, 1);
console.log("squads backstop vault", r.vault.toBase58());

if (!(await conn.getAccountInfo(configPda()))) {
  await refused("init by a non-upgrade-authority", 6002, () => send([initConfigIx(stranger.publicKey, stranger.publicKey, BOND, WINDOW)], [stranger]));
  await send([initConfigIx(deployer.publicKey, r.vault, BOND, WINDOW)], [deployer]);
}
console.log("config", configPda().toBase58(), "resolver PDA", resolverAuthority().toBase58());

async function market(name: string, resolver = resolverAuthority()) {
  const c = client(bot);
  const v = await createBetVault(c, bot, { name, resolver, commitSecs: 60, marketSecs: 600, minTotal: 2_000_000n, lpBps: 5000 });
  await commit(client(yes), yes, v.betVault, "yes", 6_000_000n);
  await commit(client(no), no, v.betVault, "no", 4_000_000n);
  await warp(60);
  const m = await launch(c, bot, v.betVault);
  return { betVault: v.betVault, market: m.market };
}
const marketState = async (m: PublicKey) => (await client(bot).fetchMarket(m)) as unknown as { resolved: boolean; winningSide: number };
const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
const { USDC } = await import("../src/ids.js");
const usdc = async (k: PublicKey) => BigInt((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC, k), "confirmed")).value.amount);
// pm-AMM stores winning_side as a raw u8, so prove the winner by payout: the YES committer must be paid on claim.
async function yesWins(v: { betVault: PublicKey; market: PublicKey }) {
  const m = await marketState(v.market);
  if (!m.resolved) throw new Error("market not resolved");
  const before = await usdc(yes.publicKey);
  await settleAndClaim(client(yes), yes, v.betVault, v.market);
  const got = (await usdc(yes.publicKey)) - before;
  if (got <= 0n) throw new Error(`YES committer got nothing (winning_side=${m.winningSide})`);
  return `winning_side=${m.winningSide}, YES committer paid ${Number(got) / 1e6} USDC`;
}
const bal = (k: PublicKey) => conn.getBalance(k, "confirmed");

// guard: a vault whose resolver is someone else
const other = await market("resolver guard", stranger.publicKey);
await refused("propose on a vault we don't resolve", 6005, () => send([proposeIx(poster.publicKey, other.betVault, other.market, "yes", evidenceHash("x"))], [poster]));

// happy path
console.log("\nhappy path");
const A = await market("resolver happy");
await warp(600);
const evA = evidenceHash("fixture: resolver happy, yes");
await send([proposeIx(poster.publicKey, A.betVault, A.market, "yes", evA)], [poster]);
console.log("  proposed yes, claim", claimPda(A.betVault).toBase58());
await refused("finalize inside the window", 6009, () => send([finalizeIx(A.betVault, A.market, poster.publicKey)], [stranger]));
await refused("second propose (claim account in use)", 0, () => send([proposeIx(stranger.publicKey, A.betVault, A.market, "no", evA)], [stranger]));
await warp(Number(WINDOW));
const before = await bal(poster.publicKey);
await send([finalizeIx(A.betVault, A.market, poster.publicKey)], [stranger]); // anyone can finalize
const cA = decodeClaim((await conn.getAccountInfo(claimPda(A.betVault)))!.data);
if (cA.status !== "finalized" || cA.evidence !== evA) throw new Error("claim A wrong");
console.log(`  finalized by a stranger, bond back +${((await bal(poster.publicKey)) - before) / LAMPORTS_PER_SOL} SOL`);
console.log("  pm-AMM resolved:", await yesWins(A));

// dispute path
console.log("\ndispute path");
const B = await market("resolver dispute");
await warp(600);
await send([proposeIx(poster.publicKey, B.betVault, B.market, "no", evidenceHash("forged: says no"))], [poster]);
await send([disputeIx(challenger.publicKey, B.betVault)], [challenger]);
console.log("  wrong result (no) proposed, disputed with a matching bond");
await warp(Number(WINDOW));
await refused("finalize a disputed claim", 6007, () => send([finalizeIx(B.betVault, B.market, poster.publicKey)], [stranger]));
await refused("decide by a non-backstop", 6011, () => send([decideIx(stranger.publicKey, B.betVault, B.market, poster.publicKey, challenger.publicKey, "no")], [stranger]));
const chBefore = await bal(challenger.publicKey);
const intent: ResolveIntent = { betVault: B.betVault, market: B.market, side: "yes", evidence: evidenceHash("fixture: resolver dispute, yes"), dispute: { poster: poster.publicKey, challenger: challenger.publicKey } };
const c = client(bot);
const idx = await squadsPropose(c, r, bot, intent);
await approve(c, r, bot, idx, intent);
await approve(client(checker), r, checker, idx, intent);
console.log("  squads proposal", idx.toString(), "approved 2 of 3, warp 2h time lock");
await warp(2 * 60 * 60);
await execute(r, bot, idx);
const cB = decodeClaim((await conn.getAccountInfo(claimPda(B.betVault)))!.data);
if (cB.status !== "finalized" || cB.decidedBy !== "backstop" || cB.side !== "yes") throw new Error("claim B wrong");
const won = ((await bal(challenger.publicKey)) - chBefore) / LAMPORTS_PER_SOL;
if (won < 0.099) throw new Error(`challenger should take both bonds, got ${won}`);
console.log(`  squads decided yes, challenger +${won} SOL (both bonds)`);
console.log("  pm-AMM resolved:", await yesWins(B));
console.log("\nRESOLVER FORK PASS");
