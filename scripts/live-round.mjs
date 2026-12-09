// Live Sepolia round for Cipher Arena: two testnet wallets play a full duel.
// A bids 50 Bold (effective 60), B bids 55 Steady (effective 55) -> A wins.
// Verifies: own-bid user decryption (ACL), opponent cannot decrypt A's bid,
// homomorphic lock, KMS-proof-gated finalize, payout + withdraw, and the
// public re-verification recompute. Writes live-round-result.json.
//
// Run after deploy:  node scripts/live-round.mjs
import { ethers } from "ethers";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const STAKE = ethers.parseEther("0.01");
const BID_A = 50, STANCE_A = 1; // Bold  -> effective 60
const BID_B = 55, STANCE_B = 0; // Steady -> effective 55

const ABI = [
  "function createMatch() payable returns (uint256)",
  "function joinMatch(uint256 matchId) payable",
  "function submitBid(uint256 matchId, bytes32 encBid, bytes32 encStance, bytes inputProof)",
  "function finalize(uint256 matchId, bytes cleartexts, bytes decryptionProof)",
  "function withdraw()",
  "function nextMatchId() view returns (uint256)",
  "function pendingWithdrawals(address) view returns (uint256)",
  "function getMatch(uint256 matchId) view returns (address playerA, address playerB, uint256 stake, uint256 bidDeadline, uint8 phase, bool bidAIn, bool bidBIn, bytes32 bidAHandle, bytes32 bidBHandle, bytes32 stanceAHandle, bytes32 stanceBHandle, bytes32 coinHandle, bytes32 winnerHandle, address winner)",
];

const explorer = (h) => `https://sepolia.etherscan.io/tx/${h}`;
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function main() {
  const deployment = JSON.parse(fs.readFileSync(path.join(root, "deployments", "sepolia.json"), "utf8"));
  const keys = JSON.parse(fs.readFileSync(path.join(root, "testnet-keys.json"), "utf8"));
  const provider = new ethers.JsonRpcProvider(RPC);
  const walletA = new ethers.Wallet(keys.deployer.privateKey, provider);
  const walletB = new ethers.Wallet(keys.player2.privateKey, provider);
  const arenaA = new ethers.Contract(deployment.address, ABI, walletA);
  const arenaB = new ethers.Contract(deployment.address, ABI, walletB);

  const balA = await provider.getBalance(walletA.address);
  let balB = await provider.getBalance(walletB.address);
  log(`A ${walletA.address} balance ${ethers.formatEther(balA)} ETH`);
  log(`B ${walletB.address} balance ${ethers.formatEther(balB)} ETH`);
  if (balB < ethers.parseEther("0.015")) {
    log("Topping up B with 0.02 ETH from A…");
    await (await walletA.sendTransaction({ to: walletB.address, value: ethers.parseEther("0.02") })).wait();
    balB = await provider.getBalance(walletB.address);
    log(`B balance now ${ethers.formatEther(balB)} ETH`);
  }

  log("Initialising FHEVM relayer instance…");
  const fhevm = await createInstance({ ...SepoliaConfig, network: RPC });

  const result = { arena: deployment.address, playerA: walletA.address, playerB: walletB.address, txs: {} };

  // 1) Create + join
  const matchId = await arenaA.nextMatchId();
  let tx = await arenaA.createMatch({ value: STAKE });
  result.txs.create = tx.hash; await tx.wait();
  log(`Match #${matchId} created ${explorer(tx.hash)}`);
  tx = await arenaB.joinMatch(matchId, { value: STAKE });
  result.txs.join = tx.hash; await tx.wait();
  log(`B joined ${explorer(tx.hash)}`);

  // 2) Sealed bids
  async function sealBid(arena, wallet, bid, stance, label) {
    const input = fhevm.createEncryptedInput(deployment.address, wallet.address);
    input.add8(bid);
    input.add8(stance);
    const enc = await input.encrypt();
    const t = await arena.submitBid(matchId, enc.handles[0], enc.handles[1], enc.inputProof, { gasLimit: 4_000_000 });
    await t.wait();
    log(`${label} bid sealed ${explorer(t.hash)}`);
    return t.hash;
  }
  result.txs.bidA = await sealBid(arenaA, walletA, BID_A, STANCE_A, "A");

  // 3) ACL check: A can decrypt own bid; B cannot decrypt A's bid
  const m1 = await arenaA.getMatch(matchId);
  async function userDecryptAs(wallet, handle) {
    const keypair = fhevm.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const eip712 = fhevm.createEIP712(keypair.publicKey, [deployment.address], start, 1);
    const signature = await wallet.signTypedData(
      eip712.domain,
      { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification },
      eip712.message,
    );
    const out = await fhevm.userDecrypt(
      [{ handle, contractAddress: deployment.address }],
      keypair.privateKey, keypair.publicKey, signature.replace("0x", ""),
      [deployment.address], wallet.address, start, 1,
    );
    return out[handle];
  }
  const ownBid = await userDecryptAs(walletA, m1.bidAHandle);
  log(`ACL: A decrypted own bid -> ${ownBid} (expected ${BID_A})`);
  result.aclOwnBidOk = Number(ownBid) === BID_A;
  try {
    const leaked = await userDecryptAs(walletB, m1.bidAHandle);
    log(`ACL WARNING: B decrypted A's bid -> ${leaked}`);
    result.aclOpponentBlocked = false;
  } catch (e) {
    log(`ACL: B correctly blocked from A's bid (${(e.message || "").slice(0, 80)}…)`);
    result.aclOpponentBlocked = true;
  }

  result.txs.bidB = await sealBid(arenaB, walletB, BID_B, STANCE_B, "B");

  // 4) Locked -> public decrypt -> finalize
  const m2 = await arenaA.getMatch(matchId);
  log(`Phase after both bids: ${m2.phase} (2 = Locked)`);
  const handles = [m2.bidAHandle, m2.bidBHandle, m2.stanceAHandle, m2.stanceBHandle, m2.coinHandle, m2.winnerHandle];
  log("Requesting public decryption…");
  const dec = await fhevm.publicDecrypt(handles);
  const v = dec.clearValues;
  const bidA = Number(v[m2.bidAHandle]), bidB = Number(v[m2.bidBHandle]);
  const stA = Number(v[m2.stanceAHandle]), stB = Number(v[m2.stanceBHandle]);
  const coin = Boolean(v[m2.coinHandle]), winnerIsA = Boolean(v[m2.winnerHandle]);
  log(`Revealed: A bid ${bidA} stance ${stA} | B bid ${bidB} stance ${stB} | coin ${coin} | winnerIsA ${winnerIsA}`);
  result.revealed = { bidA, bidB, stA, stB, coin, winnerIsA };

  tx = await arenaA.finalize(matchId, dec.abiEncodedClearValues, dec.decryptionProof, { gasLimit: 2_000_000 });
  result.txs.finalize = tx.hash; await tx.wait();
  log(`Finalized ${explorer(tx.hash)}`);

  // 5) Payout + withdraw + public re-verification
  // Poll: load-balanced RPCs can serve a pre-finalize read right after
  // confirmation, so wait until the settled state is visible.
  let m3;
  for (let i = 0; i < 30; i++) {
    m3 = await arenaA.getMatch(matchId);
    if (Number(m3.phase) === 3 && m3.winner !== ethers.ZeroAddress) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (Number(m3.phase) !== 3) throw new Error(`Match not settled after polling (phase ${m3.phase})`);
  const effA = bidA + (stA === 1 ? 10 : 0), effB = bidB + (stB === 1 ? 10 : 0);
  let recomputed;
  if (effA !== effB) recomputed = effA > effB;
  else if (stA !== stB) recomputed = stA === 0;
  else recomputed = coin;
  const chainWinnerIsA = m3.winner.toLowerCase() === walletA.address.toLowerCase();
  result.reverification = { recomputedWinnerIsA: recomputed, chainWinnerIsA, match: recomputed === chainWinnerIsA };
  log(`Re-verification: recomputed winnerIsA=${recomputed}, on-chain=${chainWinnerIsA}, match=${result.reverification.match}`);

  const winnerWallet = chainWinnerIsA ? walletA : walletB;
  const winnerArena = chainWinnerIsA ? arenaA : arenaB;
  const pending = await arenaA.pendingWithdrawals(winnerWallet.address);
  log(`Winner ${winnerWallet.address} pending ${ethers.formatEther(pending)} ETH (expected 0.02)`);
  const balBefore = await provider.getBalance(winnerWallet.address);
  tx = await winnerArena.withdraw();
  result.txs.withdraw = tx.hash; await tx.wait();
  const balAfter = await provider.getBalance(winnerWallet.address);
  result.payout = { winner: winnerWallet.address, pendingWei: pending.toString(), balanceDeltaWei: (balAfter - balBefore).toString() };
  log(`Withdrawn ${explorer(tx.hash)}; winner balance delta ${ethers.formatEther(balAfter - balBefore)} ETH (net of gas)`);

  result.matchId = matchId.toString();
  result.ok = result.aclOwnBidOk && result.aclOpponentBlocked && result.reverification.match && pending === STAKE * 2n;
  fs.writeFileSync(path.join(root, "live-round-result.json"), JSON.stringify(result, null, 2));
  log(`LIVE ROUND ${result.ok ? "PASSED" : "FAILED — inspect live-round-result.json"}`);
  log(`Video states: match #${matchId} Settled; A=50 Bold vs B=55 Steady; winner A. Demo: open match #${matchId}, use "Re-verify outcome from chain data".`);
}

main().catch((e) => { console.error(e); process.exit(1); });
