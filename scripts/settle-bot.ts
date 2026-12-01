// Settle bot. Walks the market registry, moves each market one step, sleeps, repeats.
//   npm run settle              bot only, the checker runs as its own process
//   npm run settle -- --role both --once
import { readFileSync } from "node:fs";
import { DRY, HOME, TAG, loadKey } from "../src/config.js";
import { join } from "node:path";
import { loadResolver } from "../src/resolver.js";
import { step, type Entry, type Roles } from "../src/settle.js";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const role = arg("--role") ?? "bot";
const once = process.argv.includes("--once");
const every = Number(process.env.SETTLE_EVERY_S ?? 300) * 1000;

// Re-read every pass, so markets listed while the bot runs are picked up without a restart.
const REG = DRY ? join(HOME, "markets.dry.json") : new URL(`../web/public/markets.${TAG}.json`, import.meta.url);
const registry = () => { try { return (JSON.parse(readFileSync(REG, "utf8")) as { markets: Entry[] }).markets; } catch { return []; } };
const r = loadResolver();
const roles: Roles = {
  bot: role === "checker" ? undefined : loadKey("bot.json"),
  checker: role === "bot" ? undefined : loadKey("checker.json"), // the checker only ever signs a proposal it re-derived
};

async function pass() {
  for (const e of registry()) {
    const t = new Date().toISOString().slice(11, 19);
    try { console.log(`${t} ${e.name.padEnd(24)} ${await step(r, roles, e)}`); }
    catch (err) { console.log(`${t} ${e.name.padEnd(24)} waiting: ${(err as Error).message.split("\n")[0]}`); }
  }
}
console.log(`settle bot, ${TAG}, role ${role}, ${registry().length} markets`);
do { await pass(); if (!once) await new Promise((s) => setTimeout(s, every)); } while (!once);
