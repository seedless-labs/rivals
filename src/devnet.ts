// rivals_resolver on devnet: deployed once by a devnet-only deployer key (its upgrade authority),
// config initialised once against the devnet squads vault. Same bond and 2h window story as mainnet.
import { Keypair, Transaction, type PublicKey } from "@solana/web3.js";
import { NET, connection, loadKey } from "./config.js";
import { fetchConfig, initConfigIx } from "./resolverProgram.js";

export const DEVNET_BOND = 50_000_000n, DEVNET_WINDOW = 7200n; // 0.05 sol bond, 2h challenge window

export async function ensureDevnetResolver(backstop: PublicKey) {
  if (NET !== "devnet") throw new Error("ensureDevnetResolver is devnet only");
  const conn = connection();
  const cfg = await fetchConfig(conn);
  if (cfg) return cfg; // set once; list-league checks the backstop matches
  const deployer: Keypair = loadKey("resolver-devnet-deployer.json");
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: deployer.publicKey, blockhash, lastValidBlockHeight })
    .add(initConfigIx(deployer.publicKey, backstop, DEVNET_BOND, DEVNET_WINDOW));
  tx.sign(deployer);
  const sig = await conn.sendRawTransaction(tx.serialize());
  await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  console.log("rivals_resolver config init", sig);
  return (await fetchConfig(conn))!;
}
