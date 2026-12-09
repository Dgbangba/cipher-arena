# Cipher Arena — Sealed-Bid Duels on Encrypted State

**A two-player duel that cannot exist on a transparent blockchain.** Players stake Sepolia ETH, seal a secret bid (1–100) and a stance (Steady or Bold) as FHE ciphertexts, and the winner is computed *homomorphically* on-chain — the contract compares ciphertexts and rolls an encrypted coin flip without ever decrypting a bid. Only after the outcome is locked do the inputs become publicly decryptable, so anyone can verify the result, and the payout itself is gated by an on-chain KMS proof check.

Built for the **Zama Developer Program Mainnet Season 5: Confidential Gaming** bounty, on the Zama Protocol (FHEVM).

## Why this game needs confidentiality

On a public chain, a sealed-bid duel is broken by design: the second player reads the first bid off the explorer and bids one higher. Commit–reveal schemes patch this with extra rounds and liveness assumptions (a player who dislikes the reveal can simply refuse to reveal). Cipher Arena removes the patchwork:

- **Bids never exist in plaintext on-chain.** They are encrypted in the player's browser and stored as ciphertext handles. The opponent, spectators, and block explorers see nothing.
- **Resolution is homomorphic.** Effective bids (bid + Bold bonus), comparisons, the tie rules, and the winner flag are all computed with FHE operations (`FHE.gt`, `FHE.eq`, `FHE.select`, …) on encrypted values.
- **Fairness is verifiable, not trusted.** The tiebreak coin is generated on-chain with `FHE.randEbool()` at lock time — before any bid is visible. After locking, bids, stances, coin, and winner flag are made publicly decryptable (`FHE.makePubliclyDecryptable`), and `finalize` only pays out after `FHE.checkSignatures` verifies the KMS decryption proof on-chain. A forged result cannot settle (covered by a test).
- **Your bid is yours.** Pre-lock, the ACL grants decryption of your bid handle to you alone (`FHE.allow(bid, player)`) — the frontend's "Decrypt my bid" button proves your opponent cannot do the same.

## Game rules

1. Player A creates a match with a stake; Player B joins by matching it.
2. Both players submit an encrypted bid (1–100) and stance within 10 minutes:
   - **Steady** — your bid counts as-is.
   - **Bold** — +10 to your effective bid, but if effective bids tie and exactly one player went Bold, the Steady player wins the tie.
3. Higher effective bid wins. Remaining ties go to the encrypted coin flip.
4. Out-of-range bids are clamped to 1 homomorphically (an encrypted condition cannot revert).
5. Timeout: if only one player bid, they take the pot; if neither bid, both are refunded.
6. Winnings are credited pull-style; call `withdraw()` to collect.

## Repository layout

```
contracts/CipherArena.sol   The game contract (FHEVM, inherits ZamaEthereumConfig)
test/CipherArena.ts         11 Hardhat tests on the FHEVM mock (full rounds, ties, timeouts, forged-proof rejection)
scripts/deploy.ts           Sepolia deployment; writes deployments/sepolia.json
frontend/                   Vite + TypeScript demo (ethers v6 + @zama-fhe/relayer-sdk)
```

## Run it

```bash
npm install
npx hardhat test            # 11 passing
```

Deploy to Sepolia (needs a deployer key with Sepolia ETH — free faucets: sepoliafaucet.com, Google Cloud Web3 faucet, Alchemy faucet):

```bash
cp .env.example .env        # set DEPLOYER_PRIVATE_KEY (testnet only)
npx hardhat run scripts/deploy.ts --network sepolia
```

Run the frontend:

```bash
cd frontend
npm install
cp .env.example .env        # set VITE_ARENA_ADDRESS to the deployed address
npm run dev                 # or: npm run build, then host dist/ anywhere static
```

Playing a full round takes two wallets (two browser profiles work): create a match in one, join from the other, seal bids in both, then reveal & settle from either.

## How the FHE flow works

| Step | Mechanism |
| --- | --- |
| Bid submission | Browser encrypts bid + stance with the relayer SDK (`createEncryptedInput().add8().add8().encrypt()`); contract ingests via `FHE.fromExternal` with the ZK input proof |
| Range clamp | `FHE.select(FHE.and(FHE.ge(bid,1), FHE.le(bid,100)), bid, 1)` — invalid bids become 1 without reverting |
| Resolution | `FHE.add`/`FHE.gt`/`FHE.eq`/`FHE.xor`/`FHE.select` compute effective bids, tie handling, and `winnerIsA` entirely on ciphertexts |
| Tiebreak randomness | `FHE.randEbool()` generated in `_lockMatch`, before any decryption is possible |
| Reveal | `FHE.makePubliclyDecryptable` on all six outcome handles |
| Settlement | Frontend calls relayer `publicDecrypt`, then `finalize(cleartexts, proof)`; contract verifies with `FHE.checkSignatures` before crediting the winner |
| Own-bid privacy | `FHE.allow(bid, bidder)` — user decryption via EIP-712-signed request in the frontend |

## Security notes

- Pull-payment withdrawals with `ReentrancyGuard`; stakes are never pushed.
- Settlement is permissionless but proof-gated: anyone can finalize, nobody can forge.
- The coin flip is generated inside `_lockMatch`, which runs in the same transaction as the second bid — neither player can see a bid before the coin exists.
- Bids are bound to the contract and sender by the input proof (`FHE.fromExternal`), so ciphertexts cannot be replayed into another match or by another player.

## License

MIT
