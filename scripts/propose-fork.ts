// Fork: propose + approve (bot, checker) a resolve on the first registry market so the page shows
// the memo sha256 and the 2h time lock counting down. Evidence is a labelled fork record, not FPL data.
import { PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { NET, loadKey } from "../src/config.js";
import { client } from "../src/markets.js";
import { fund } from "../src/fork.js";
import { approve, evidenceHash, loadResolver, propose } from "../src/resolver.js";

if (NET !== "fork") throw new Error("fork only");
const reg = JSON.parse(readFileSync("web/public/markets.fork.json", "utf8")) as { resolver: { multisig: string }; markets: { market: string; betVault: string }[] };
const r = loadResolver();
if (r.multisig.toBase58() !== reg.resolver.multisig) throw new Error("registry resolver != squads.fork.json");
const bot = loadKey("bot.json"), checker = loadKey("checker.json");
for (const k of [bot, checker]) await fund(k.publicKey, 0);
const m = reg.markets[0];
const intent = { betVault: new PublicKey(m.betVault), market: new PublicKey(m.market), side: "yes" as const, evidence: evidenceHash(JSON.stringify({ fork: "display test", market: m.market })) };
const c = client(bot);
const index = await propose(c, r, bot, intent);
await approve(c, r, bot, index, intent);
await approve(client(checker), r, checker, index, intent);
console.log({ index: index.toString(), market: m.market.slice(0, 8), sha256: intent.evidence });
