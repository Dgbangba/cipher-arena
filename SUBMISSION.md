# Cipher Arena — Zama Season 5 Submission Pack

**Deadline: Tue 15 Dec 2026, 12:59 Lagos** (14 Dec 23:59 AOE). Submit by **Sun 14 Dec** to be safe.
**Submit form:** http://forms.zama.org/zama-developer-program-mainnet-season-5-confidential-gaming
**Prize:** 5,000 cUSDT (1st 2,500 / 2nd 1,500 / 3rd 1,000). cUSDT is a 1:1 USDT wrapper on Ethereum mainnet (ERC-7984, OpenZeppelin-audited); winners unshield to plain USDT in the Zama app at app.zama.org — real, spendable money.
**Judging:** gameplay & UX, confidentiality design, fairness, functionality on Sepolia, demo quality, code quality.

---

## 1. Remaining steps (in order)

**Status 9 Dec 2026 (updated 17:05 UTC / 18:05 Lagos):** deployed, verified, and live-round-proven on Sepolia. Demo hosting via GitHub Pages (Actions build) — URL below.

**Deployment facts**
- **Contract:** `0x21001CD42758B82f90E8015bb3d1af3abaCb0D3b` (Ethereum Sepolia)
- **Etherscan:** https://sepolia.etherscan.io/address/0x21001CD42758B82f90E8015bb3d1af3abaCb0D3b
- **Sourcify:** exact match verified — https://repo.sourcify.dev/11155111/0x21001CD42758B82f90E8015bb3d1af3abaCb0D3b (Blockscout + Routescan also verified via Sourcify propagation; Etherscan source display pending its daily submission quota reset)
- **Demo:** https://dgbangba.github.io/cipher-arena/
- **Live round (match #1, Settled):** A bid 50 Bold (effective 60) vs B bid 55 Steady (effective 55) → A wins. ACL proven live (A decrypted own bid; B blocked). Public re-verification recompute matched on-chain winner. Payout 0.02 ETH withdrawn. Txs: create `0xd41a2c498c76313e548214ce50afaf12c2a82e405eedb47a0a052f85c4d19514`, join `0x9087bfa1566e4d585c1b687bb110f0b8d9b260ded7839f98f21b8addad8880e9`, bid A `0xb6b0a41758871554fba48b1597ff52e6cb211ef5194352f5640bb3e27e900e6a`, bid B `0x98aef6a2875f4fbd4c1aaba0e97ce62293e9a18e688f58c86b9bf8278dfb016f`, finalize `0xd445b0e7dc73657839e1b61b7027657354a190c434275ff0ef4a226073c865f3`, withdraw `0x20f523ab5922e73a9655c431f60e19fc534b167e0694c091637e420120648822`. Match #0 also settled correctly on-chain (same bids, A won, payout withdrawn `0x3f72b45cd6b0e203a2fdcf89840dcc5bfc2ce17407cb7c6a6e5ce24b79608fbb`).
- **Video shot:** open match #1 in the demo, use "Re-verify outcome from chain data".

1. ~~Approve the GitHub push~~ — DONE 9 Dec: repo live at https://github.com/Dgbangba/cipher-arena; demo deploys via GitHub Actions to Pages.
2. ~~Fund the deployer~~ — DONE 9 Dec (Google Cloud faucet, 0.05 Sepolia ETH).
3. ~~Deploy to Sepolia~~ — DONE 9 Dec 16:57 UTC: contract above, Sourcify exact-match verified.
4. ~~Play one full live round~~ — DONE 9 Dec: match #1 PASSED end-to-end (see facts above).
5. ~~Rebuild + republish frontend~~ — DONE: Pages build bakes in the live contract address.
6. **Record the 3-minute video** (you, on camera — script below) — **Sat 12 Dec**.
7. **Post the X thread** (text below) from @donlysnow1, attach the video or link it — **Sun 13 Dec**.
8. **Submit the form** (answers below) with repo URL, demo URL, video URL, X post URL — **Sun 13 Dec**.

---

## 2. Video script (3 minutes, word-for-word)

Rules: real person on camera, your own voice. No AI video/voice. Speak naturally; the timings are guides. Total spoken words ≈ 400 (≈2:50 at normal pace).

**Shot 1 — Hook (0:00–0:25). You on camera, plain background.**
> "On a normal blockchain, a sealed-bid game is impossible. If I bid first, you just open the block explorer, read my bid, and bid one higher. So I built a game where the blockchain itself cannot see the bids. This is Cipher Arena — a sealed-bid duel powered by fully homomorphic encryption from Zama."

**Shot 2 — The game (0:25–0:55). Screen: frontend home page. Cursor over "How it works".**
> "Two players stake the same amount of ETH. Each one secretly bids between 1 and 100, and picks a stance: Steady, or Bold. Bold adds ten to your bid — but if the bids tie, the Bold player loses to the Steady one. So every round is a bluffing game: do you bid high and stay safe, or go Bold and risk the tie?"

**Shot 3 — Sealing a bid (0:55–1:35). Screen: create match in wallet 1, join in wallet 2 (second browser profile), drag the bid slider, pick Bold, click "Encrypt & submit sealed bid", approve in MetaMask. Then click "Decrypt my bid" and show the value; point at the opponent's sealed state.**
> "Watch what happens when I bid. The encryption happens in my browser. What lands on-chain is only a ciphertext handle — my opponent sees nothing, the explorer sees nothing. And here is the proof: I can decrypt my own bid, because the contract's access control grants that right to me alone. My opponent cannot decrypt it. Nobody can."

**Shot 4 — Homomorphic resolution + reveal (1:35–2:25). Screen: second wallet submits its bid; match flips to Locked; click "Reveal bids & settle"; show both bids, stances, coin flip, winner; click "Settle on-chain"; show the winner credited and withdraw.**
> "The moment both bids are in, the contract computes the winner — on the ciphertexts. It compares encrypted values, applies the Bold bonus, and if the bids tie, it rolls an encrypted coin flip that was generated on-chain before anyone could see a bid. Then the reveal: both bids, both stances, and the coin become publicly decryptable. Anyone can recompute this result. And the payout is not trusted — the contract verifies the KMS decryption proof on-chain before a single wei moves. A forged result simply cannot settle. That is in the test suite."

**Shot 5 — Why it matters + close (2:25–3:00). You on camera again; optionally flash the repo/tests.**
> "Cipher Arena is a small game, but it proves a big point: with FHE, hidden information becomes a native game mechanic on-chain — sealed bids, private hands, hidden roles — without commit-reveal workarounds and without trusting a server. The contract, eleven passing tests, and the live Sepolia demo are linked below. Thank you for watching — see you in the arena."

### Recording checklist
- Record in one take per shot if possible; cut between shots is fine.
- Screen shots: use two browser profiles with two different Sepolia wallets, both funded with a little test ETH.
- Keep the bid values interesting: e.g. you bid 50 Bold (effective 60), opponent bids 55 Steady — Bold wins; then mention the tie rule verbally.
- Upload to YouTube (unlisted is fine if the form accepts a link; public is safer). Title: "Cipher Arena — Sealed-Bid Duels on Encrypted State | Zama Season 5".

---

## 3. X thread (post from @donlysnow1)

**Post 1:**
> ⚔️ Cipher Arena: a sealed-bid duel where the blockchain itself can't see your bid.
>
> Built for @zama_fhe Developer Program Season 5 (Confidential Gaming). Bids are FHE ciphertexts, the winner is computed homomorphically, and the payout is KMS-proof verified on-chain.
>
> 🧵👇

**Post 2:**
> The problem: on a transparent chain, sealed bids are broken. Bid first and your opponent reads it off the explorer and bids +1.
>
> In Cipher Arena your bid is encrypted in your browser. The chain stores only a ciphertext handle. Your opponent sees nothing — and neither does anyone else.

**Post 3:**
> The game: stake ETH, bid 1–100, pick a stance.
> 🛡 Steady — bid counts as-is
> 🔥 Bold — +10 to your bid, but you lose ties
>
> Higher effective bid wins. Full ties go to an encrypted on-chain coin flip (FHE.randEbool), rolled before any bid is visible.

**Post 4:**
> Fairness you can check, not trust:
> • Resolution happens on ciphertexts (FHE.gt / FHE.select)
> • After lock, bids + coin become publicly decryptable
> • finalize() verifies the KMS proof on-chain before paying — a forged result cannot settle

**Post 5:**
> Play it on Sepolia: https://dgbangba.github.io/cipher-arena/
> Code + 11 tests: https://github.com/Dgbangba/cipher-arena
> 3-min demo: [VIDEO URL]
>
> Hidden information as a native on-chain game mechanic — that's what FHE unlocks. #FHE #Zama #ConfidentialGaming

---

## 4. Submission form answers (draft — paste, then adjust URLs)

- **Project name:** Cipher Arena
- **One-liner:** Sealed-bid duels where bids stay encrypted end-to-end: the winner is computed homomorphically and the payout is verified against the KMS proof on-chain.
- **Description:** Cipher Arena is a two-player staking duel built on the Zama Protocol. Players submit bids (1–100) and stances (Steady/Bold) as FHE ciphertexts via the relayer SDK; the contract ingests them with FHE.fromExternal, clamps range homomorphically, computes effective bids and the winner with encrypted comparisons and FHE.select, and generates the tiebreak coin with FHE.randEbool at lock time. All outcome inputs are then made publicly decryptable, and finalize() releases the pot only after FHE.checkSignatures verifies the decryption proof on-chain. Pre-lock, each bid is decryptable only by its owner through the ACL. The game is impossible on a transparent chain (the second bidder would read the first bid), which is exactly the Season 5 brief.
- **GitHub repo:** https://github.com/Dgbangba/cipher-arena
- **Live demo (Sepolia):** https://dgbangba.github.io/cipher-arena/
- **Contract (Sepolia):** 0x21001CD42758B82f90E8015bb3d1af3abaCb0D3b — https://sepolia.etherscan.io/address/0x21001CD42758B82f90E8015bb3d1af3abaCb0D3b (Sourcify exact-match verified)
- **Video (3 min):** [VIDEO URL]
- **X post:** [X POST URL]
- **How confidentiality shapes the game:** The core mechanic — sealed bidding with a bluffing stance layer — exists only because bids are encrypted. Remove FHE and the second mover always wins; keep FHE and neither player, nor the chain, nor any observer learns a bid until the outcome is already locked and provable.
- **Fairness:** Tiebreak randomness is generated on-chain (FHE.randEbool) inside the locking transaction, before any decryption is possible. Every input to the outcome becomes publicly decryptable, and settlement is gated by on-chain KMS proof verification, so any third party can recompute the winner from chain data (the frontend includes a one-click re-verification).
- **Team:** Solo — Abdulhafeez Mohammed (Nigeria).

---

## 5. Timeline (Lagos)

| When | What |
| --- | --- |
| Wed 9 Dec | Build complete: contract, 11/11 tests, frontend (this pack) |
| Thu 10 – Fri 11 Dec | Deploy to Sepolia, host frontend, push repo, play a live round |
| Sat 12 Dec | Record video |
| Sun 13 Dec | Post X thread, submit form |
| Tue 15 Dec 12:59 | Hard deadline (buffer day) |
