// Node check of the browser read layer against the fork registry.
import { readFileSync } from "node:fs";
import { Connection } from "@solana/web3.js";
import { RPC } from "../src/config.js";
import { chainNow, marketView, proposals, readClient, type Registry } from "../web/chain.js";

const reg = JSON.parse(readFileSync(new URL("../web/public/markets.fork.json", import.meta.url), "utf8")) as Registry;
const conn = new Connection(RPC, "confirmed");
const c = readClient(conn), now = await chainNow(conn);
for (const m of reg.markets) console.log(m.name, (await marketView(c, m.market, m.betVault, now)).yes.toFixed(3));
console.log("proposals", JSON.stringify((await proposals(conn, reg.resolver.multisig)).slice(0, 3)));
