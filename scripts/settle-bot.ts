// Settle bot. Walks the market registry, moves each market one step, sleeps, repeats.
//   npm run settle              bot only, the checker runs as its own process
//   npm run settle -- --role both --once
import { readFileSync } from "node:fs";
import { NET, loadKey } from "../src/config.js";
import { loadResolver } from "../src/resolver.js";
import { step, type Entry, type Roles } from "../src/settle.js";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const role = arg("--role") ?? "bot";
const once = process.argv.includes("--once");
const every = Number(process.env.SETTLE_EVERY_S ?? 300) * 1000;

const reg = JSON.parse(readFileSync(new URL(`../web/public/markets.${NET}.json`, import.meta.url), "utf8")) as { markets: Entry[] };
const r = loadResolver();
const roles: Roles = {
  bot: role === "checker" ? undefined : loadKey("bot.json"),
  checker: role === "bot" ? undefined : loadKey("checker.json"), // the checker only ever signs a proposal it re-derived
};

async function pass() {
  for (const e of reg.markets) {
    const t = new Date().toISOString().slice(11, 19);
    try { console.log(`${t} ${e.name.padEnd(24)} ${await step(r, roles, e)}`); }
    catch (err) { console.log(`${t} ${e.name.padEnd(24)} waiting: ${(err as Error).message.split("\n")[0]}`); }
  }
}
console.log(`settle bot, ${NET}, role ${role}, ${reg.markets.length} markets`);
do { await pass(); if (!once) await new Promise((s) => setTimeout(s, every)); } while (!once);
