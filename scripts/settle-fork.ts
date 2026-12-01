// Fork e2e for the settle bot, $0. Takes one registry market (not markets[0], which holds the
// display-test proposal) and walks it: propose, bot + checker approve, 2h time lock, execute, settle.
// gw13 is still being played, so the spec is pointed at gw12 (finished, data checked) for this run only.
import { readFileSync } from "node:fs";
import { PublicKey } from "@solana/web3.js";
import { loadKey } from "../src/config.js";
import { fund, warp, chainTime } from "../src/fork.js";
import { client } from "../src/markets.js";
import { loadResolver } from "../src/resolver.js";
import { step, type Entry } from "../src/settle.js";

const reg = JSON.parse(readFileSync(new URL("../web/public/markets.fork.json", import.meta.url), "utf8")) as { markets: Entry[] };
const pick = Number(process.env.SETTLE_MARKET ?? 1);
const base = reg.markets[pick];
const e: Entry = { ...base, spec: { ...base.spec, gw: Number(process.env.SETTLE_GW ?? 12) } as Entry["spec"] };
const r = loadResolver();
const bot = loadKey("bot.json"), checker = loadKey("checker.json");
await fund(bot.publicKey, 0); await fund(checker.publicKey, 0);

const m = (await client(bot).fetchMarket(new PublicKey(e.market))) as unknown as { endTs: { toString(): string } };
const left = Number(m.endTs.toString()) - (await chainTime());
if (left > 0) { console.log(`warp ${left}s past end of trading`); await warp(left); }

const log = async (who: string, roles: Parameters<typeof step>[1]) => {
  const out = await step(r, roles, e); console.log(`${who.padEnd(8)} ${out}`); return out;
};
await log("bot", { bot });                       // propose + bot approve
await log("checker", { checker });               // re-derive, approve
await log("bot", { bot });                       // time lock
console.log("warp 2h"); await warp(7200);
await log("bot", { bot });                       // execute
await log("bot", { bot });                       // settle bet vault
const end = await log("bot", { bot });
if (end !== "done") { console.error("FAIL: bet vault not settled"); process.exit(1); }
console.log("PASS");
