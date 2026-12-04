// Fork e2e for the settle bot, $0. Run `npm run list` on the fork first: new markets resolve
// through rivals_resolver. Walks two registry markets (not markets[0], which holds the display test):
//   happy    bot posts the fpl result + bond, checker agrees, window passes, checker finalizes, bot settles
//   dispute  a stranger posts the wrong side, checker disputes, Squads (bot + checker, 2h lock) decides, bot settles
// gw13 is still being played, so specs point at gw12 (finished, data checked) for this run only.
import { readFileSync } from "node:fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import { connection, loadKey } from "../src/config.js";
import { fund, warp, chainTime } from "../src/fork.js";
import { settled } from "../src/fpl.js";
import { client } from "../src/markets.js";
import { loadResolver } from "../src/resolver.js";
import { fetchClaim, fetchConfig, proposeIx, resolverAuthority } from "../src/resolverProgram.js";
import { step, type Entry } from "../src/settle.js";

const reg = JSON.parse(readFileSync(new URL("../web/public/markets.fork.json", import.meta.url), "utf8")) as { markets: Entry[] };
const gw = Number(process.env.SETTLE_GW ?? 12);
const at = (n: number): Entry => ({ ...reg.markets[n], spec: { ...reg.markets[n].spec, gw } as Entry["spec"] });
const happy = at(Number(process.env.SETTLE_MARKET ?? 1)), disputed = at(Number(process.env.DISPUTE_MARKET ?? 2));
const r = loadResolver();
const bot = loadKey("bot.json"), checker = loadKey("checker.json"), stranger = Keypair.generate();
await fund(bot.publicKey, 0); await fund(checker.publicKey, 0); await fund(stranger.publicKey, 0);
const cfg = (await fetchConfig(connection()))!;

const fail = (msg: string) => { console.error(`FAIL: ${msg}`); process.exit(1); };
for (const e of [happy, disputed]) {
  const bv = (await client(bot).fetchBetVault(new PublicKey(e.betVault))) as unknown as { resolver: PublicKey };
  if (!bv.resolver.equals(resolverAuthority())) fail(`${e.name} is not on rivals_resolver, run npm run list first`);
}

const end = async (e: Entry) => Number(((await client(bot).fetchMarket(new PublicKey(e.market))) as unknown as { endTs: { toString(): string } }).endTs.toString());
const left = Math.max(await end(happy), await end(disputed)) - (await chainTime());
if (left > 0) { console.log(`warp ${left}s past end of trading`); await warp(left); }

const log = async (who: string, roles: Parameters<typeof step>[1], e: Entry) => {
  const out = await step(r, roles, e); console.log(`${who.padEnd(8)} ${out}`); return out;
};
const expect = (out: string, re: RegExp) => { if (!re.test(out)) fail(`expected ${re}, got "${out}"`); };

console.log(`\nhappy path: ${happy.name}`);
expect(await log("bot", { bot }, happy), /^posted (yes|no)/);
expect(await log("checker", { checker }, happy), /window \d+s left/);
console.log(`warp ${cfg.windowSecs}s challenge window`); await warp(cfg.windowSecs);
expect(await log("checker", { checker }, happy), /^finalized/);
expect(await log("bot", { bot }, happy), /^settled bet vault/);
expect(await log("bot", { bot }, happy), /^done$/);

console.log(`\ndispute path: ${disputed.name}`);
const truth = await settled(disputed.spec);
const wrong = truth.side === "yes" ? "no" : "yes";
await client(stranger).sendIxs([proposeIx(stranger.publicKey, new PublicKey(disputed.betVault), new PublicKey(disputed.market), wrong, truth.evidence)], [stranger]);
console.log(`stranger posted ${wrong}, fpl says ${truth.side}`);
expect(await log("checker", { checker }, disputed), /^checker disputed/);
expect(await log("bot", { bot }, disputed), /^dispute: proposed #\d+/);
expect(await log("checker", { checker }, disputed), /^checker approved/);
expect(await log("bot", { bot }, disputed), /time lock/);
console.log("warp 2h"); await warp(7200);
expect(await log("bot", { bot }, disputed), /^executed/);
const c = await fetchClaim(connection(), new PublicKey(disputed.betVault));
if (c?.status !== "finalized" || c.decidedBy !== "backstop" || c.side !== truth.side) fail(`claim not decided right: ${JSON.stringify(c)}`);
expect(await log("bot", { bot }, disputed), /^settled bet vault/);
expect(await log("bot", { bot }, disputed), /^done$/);
console.log("\nPASS");
