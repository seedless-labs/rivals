// Program and mint ids. No node imports: the browser bundle uses this file too.
import { PublicKey } from "@solana/web3.js";

export const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const SQUADS = new PublicKey("SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf");
export const TXORACLE = new PublicKey("9ExbZjAapQww1vfcisDmrngPinHTEfpjYRWMunJgcKaA");
export const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
// Our own program: pm-AMM's resolver for new markets (programs/rivals_resolver).
export const RESOLVER_PROGRAM = new PublicKey("B38V2uabLjisW8Ge4u8ws9g3LPPAx8z12C8rRv6rcu5S");
