import { ethers } from "ethers";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/web";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const ARENA_ADDRESS = (import.meta as any).env?.VITE_ARENA_ADDRESS as string | undefined;
const SEPOLIA_CHAIN_ID = 11155111n;

const ARENA_ABI = [
  "function createMatch() payable returns (uint256)",
  "function joinMatch(uint256 matchId) payable",
  "function cancelMatch(uint256 matchId)",
  "function submitBid(uint256 matchId, bytes32 encBid, bytes32 encStance, bytes inputProof)",
  "function finalize(uint256 matchId, bytes cleartexts, bytes decryptionProof)",
  "function claimTimeout(uint256 matchId)",
  "function withdraw()",
  "function nextMatchId() view returns (uint256)",
  "function pendingWithdrawals(address) view returns (uint256)",
  "function getMatch(uint256 matchId) view returns (address playerA, address playerB, uint256 stake, uint256 bidDeadline, uint8 phase, bool bidAIn, bool bidBIn, bytes32 bidAHandle, bytes32 bidBHandle, bytes32 stanceAHandle, bytes32 stanceBHandle, bytes32 coinHandle, bytes32 winnerHandle, address winner)",
  "event MatchCreated(uint256 indexed matchId, address indexed playerA, uint256 stake)",
  "event MatchJoined(uint256 indexed matchId, address indexed playerB, uint256 bidDeadline)",
  "event BidSubmitted(uint256 indexed matchId, address indexed player)",
  "event MatchLocked(uint256 indexed matchId)",
  "event MatchSettled(uint256 indexed matchId, address indexed winner, uint256 pot)",
];

const PHASES = ["Open", "Bidding", "Locked", "Settled", "Refunded", "Claimed"];

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let provider: ethers.BrowserProvider | undefined;
let signer: ethers.Signer | undefined;
let account = "";
let arena: ethers.Contract | undefined;
let fhevmInstance: any;
let selectedMatch: bigint | undefined;
let selectedStance = 0; // 0 Steady, 1 Bold

const $ = (id: string) => document.getElementById(id)!;
const toast = (msg: string) => {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 4200);
};
const short = (a: string) => (a && a !== ethers.ZeroAddress ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const eth = (wei: bigint) => `${ethers.formatEther(wei)} ETH`;

// ---------------------------------------------------------------------------
// Wallet + FHEVM setup
// ---------------------------------------------------------------------------
async function connect() {
  if (!(window as any).ethereum) {
    toast("No wallet found. Install MetaMask (or another injected wallet) and reload.");
    return;
  }
  if (!ARENA_ADDRESS) {
    toast("Contract address not configured. Deploy first, then set VITE_ARENA_ADDRESS.");
    return;
  }
  provider = new ethers.BrowserProvider((window as any).ethereum);
  const network = await provider.getNetwork();
  if (network.chainId !== SEPOLIA_CHAIN_ID) {
    try {
      await (window as any).ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0xaa36a7" }],
      });
    } catch {
      toast("Please switch your wallet to Sepolia testnet.");
      return;
    }
    provider = new ethers.BrowserProvider((window as any).ethereum);
  }
  signer = await provider.getSigner();
  account = await signer.getAddress();
  arena = new ethers.Contract(ARENA_ADDRESS, ARENA_ABI, signer);

  $("connectBtn").textContent = `Connected: ${short(account)}`;
  ($("createBtn") as HTMLButtonElement).disabled = false;
  $("createHint").textContent = "Your stake is matched by whoever joins your duel.";

  toast("Initialising FHEVM relayer…");
  fhevmInstance = await createInstance({ ...SepoliaConfig, network: (window as any).ethereum });
  toast("Ready. Bids you submit are encrypted in your browser.");

  await refreshBoard();
  await refreshPending();
}

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------
async function refreshBoard() {
  const list = $("matchList");
  if (!arena) {
    list.innerHTML = `<p class="muted">Connect your wallet to load matches.</p>`;
    return;
  }
  const count = Number(await arena.nextMatchId());
  if (count === 0) {
    list.innerHTML = `<p class="muted">No matches yet — create the first duel above.</p>`;
    return;
  }
  const rows: string[] = [];
  for (let i = count - 1; i >= Math.max(0, count - 20); i--) {
    const m = await arena.getMatch(BigInt(i));
    const phase = PHASES[Number(m.phase)] ?? m.phase;
    const mine = account && (m.playerA.toLowerCase() === account.toLowerCase() || m.playerB.toLowerCase() === account.toLowerCase());
    rows.push(`
      <div class="match-row">
        <div>
          <strong>Match #${i}</strong> <span class="badge ${phase.toLowerCase()}">${phase}</span>
          ${mine ? `<span class="badge">you</span>` : ""}
          <div class="muted">Stake ${eth(m.stake)} · A ${short(m.playerA)} vs B ${short(m.playerB)}</div>
        </div>
        <button data-open="${i}">Open</button>
      </div>`);
  }
  list.innerHTML = rows.join("");
  list.querySelectorAll("[data-open]").forEach((b) =>
    b.addEventListener("click", () => openMatch(BigInt((b as HTMLElement).dataset.open!))),
  );
}

async function refreshPending() {
  if (!arena || !account) return;
  const pending = await arena.pendingWithdrawals(account);
  $("pendingOut").textContent = eth(pending);
  ($("withdrawBtn") as HTMLButtonElement).disabled = pending === 0n;
}

// ---------------------------------------------------------------------------
// Match view
// ---------------------------------------------------------------------------
async function openMatch(matchId: bigint) {
  selectedMatch = matchId;
  selectedStance = 0;
  await renderMatch();
}

async function renderMatch() {
  if (!arena || selectedMatch === undefined) return;
  const m = await arena.getMatch(selectedMatch);
  const phase = PHASES[Number(m.phase)];
  const isA = account && m.playerA.toLowerCase() === account.toLowerCase();
  const isB = account && m.playerB.toLowerCase() === account.toLowerCase();
  const myBidIn = isA ? m.bidAIn : isB ? m.bidBIn : false;
  const deadline = Number(m.bidDeadline);
  const secsLeft = deadline ? Math.max(0, deadline - Math.floor(Date.now() / 1000)) : 0;

  $("matchCard").hidden = false;
  $("matchTitle").innerHTML = `Match #${selectedMatch} <span class="badge ${phase.toLowerCase()}">${phase}</span>`;

  let html = `
    <dl class="kv">
      <dt>Player A</dt><dd>${short(m.playerA)} ${isA ? "(you)" : ""} — bid ${m.bidAIn ? "sealed 🔒" : "not in"}</dd>
      <dt>Player B</dt><dd>${short(m.playerB)} ${isB ? "(you)" : ""} — bid ${m.bidBIn ? "sealed 🔒" : "not in"}</dd>
      <dt>Stake each</dt><dd>${eth(m.stake)} · pot ${eth(m.stake * 2n)}</dd>
      ${phase === "Bidding" ? `<dt>Bid deadline</dt><dd>${secsLeft}s left</dd>` : ""}
      ${m.winner !== ethers.ZeroAddress ? `<dt>Winner</dt><dd>${short(m.winner)}</dd>` : ""}
    </dl>`;

  if (phase === "Open") {
    if (isA) html += `<button id="cancelBtn">Cancel match &amp; reclaim stake</button>`;
    else html += `<button id="joinBtn" class="primary">Join duel — stake ${eth(m.stake)}</button>`;
  }

  if (phase === "Bidding" && (isA || isB) && !myBidIn) {
    html += `
      <div class="sealed">
        <h3>Seal your move</h3>
        <label>Your bid: <strong id="bidOut">50</strong> / 100</label>
        <input id="bidRange" type="range" min="1" max="100" value="50" />
        <div class="stance-toggle">
          <button id="stanceSteady" class="active">🛡 Steady</button>
          <button id="stanceBold">🔥 Bold (+10, loses ties)</button>
        </div>
        <button id="bidBtn" class="primary">Encrypt &amp; submit sealed bid</button>
        <p class="muted">Encryption happens locally. The chain stores only a ciphertext handle — your opponent, and everyone else, sees nothing.</p>
      </div>`;
  }

  if (phase === "Bidding" && (isA || isB) && myBidIn) {
    html += `
      <div class="sealed">
        <p>Your bid is sealed 🔒. Only you can decrypt it:</p>
        <button id="peekBtn">Decrypt my bid (only I can)</button>
        <span id="peekOut"></span>
        <p class="muted">Waiting for your opponent. If they never bid, claim the pot after the deadline.</p>
      </div>`;
  }

  if (phase === "Bidding" && secsLeft === 0) {
    html += `<button id="timeoutBtn" class="primary">Claim timeout outcome</button>`;
  }

  if (phase === "Locked") {
    html += `
      <div class="sealed">
        <h3>Both bids locked — outcome computed on ciphertexts</h3>
        <p class="muted">The winner flag already exists on-chain, encrypted. Reveal the inputs and settle: the contract verifies the KMS proof before paying.</p>
        <button id="revealBtn" class="primary">Reveal bids &amp; settle</button>
        <div id="revealOut"></div>
      </div>`;
  }

  if (phase === "Settled") {
    html += `<p>🏆 <strong>${short(m.winner)}</strong> takes the pot. Bids and the coin flip are publicly decryptable on-chain — anyone can recompute this result.</p>
      <button id="verifyBtn">Re-verify outcome from chain data</button> <span id="verifyOut"></span>`;
  }

  $("matchBody").innerHTML = html;
  wireMatchButtons(m, isA, isB);
}

function wireMatchButtons(m: any, isA: boolean, isB: boolean) {
  const on = (id: string, fn: () => void) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", fn);
  };

  on("joinBtn", async () => {
    await (await arena!.joinMatch(selectedMatch, { value: m.stake })).wait();
    toast("Joined. Seal your bid!");
    await renderMatch(); await refreshBoard();
  });
  on("cancelBtn", async () => {
    await (await arena!.cancelMatch(selectedMatch)).wait();
    toast("Match cancelled; stake credited for withdrawal.");
    await renderMatch(); await refreshBoard(); await refreshPending();
  });

  const range = document.getElementById("bidRange") as HTMLInputElement | null;
  if (range) range.addEventListener("input", () => ($("bidOut").textContent = range.value));
  on("stanceSteady", () => { selectedStance = 0; $("stanceSteady").classList.add("active"); $("stanceBold").classList.remove("active"); });
  on("stanceBold", () => { selectedStance = 1; $("stanceBold").classList.add("active"); $("stanceSteady").classList.remove("active"); });

  on("bidBtn", async () => {
    const bid = Number((document.getElementById("bidRange") as HTMLInputElement).value);
    toast("Encrypting your bid with FHE…");
    const input = fhevmInstance.createEncryptedInput(ARENA_ADDRESS, account);
    input.add8(bid);
    input.add8(selectedStance);
    const encrypted = await input.encrypt();
    await (await arena!.submitBid(selectedMatch, encrypted.handles[0], encrypted.handles[1], encrypted.inputProof)).wait();
    toast("Bid sealed on-chain 🔒");
    await renderMatch(); await refreshBoard();
  });

  on("peekBtn", async () => {
    const mm = await arena!.getMatch(selectedMatch);
    const handle = isA ? mm.bidAHandle : mm.bidBHandle;
    const stanceHandle = isA ? mm.stanceAHandle : mm.stanceBHandle;
    const keypair = fhevmInstance.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const eip712 = fhevmInstance.createEIP712(keypair.publicKey, [ARENA_ADDRESS], start, 1);
    const signature = await signer!.signTypedData(eip712.domain, { UserDecryptRequestVerification: eip712.types.UserDecryptRequestVerification }, eip712.message);
    const results = await fhevmInstance.userDecrypt(
      [
        { handle, contractAddress: ARENA_ADDRESS },
        { handle: stanceHandle, contractAddress: ARENA_ADDRESS },
      ],
      keypair.privateKey, keypair.publicKey, signature.replace("0x", ""), [ARENA_ADDRESS], account, start, 1,
    );
    $("peekOut").textContent = `Your bid: ${results[handle]} · stance: ${Number(results[stanceHandle]) === 1 ? "Bold 🔥" : "Steady 🛡"}`;
  });

  on("timeoutBtn", async () => {
    await (await arena!.claimTimeout(selectedMatch)).wait();
    toast("Timeout outcome claimed.");
    await renderMatch(); await refreshBoard(); await refreshPending();
  });

  on("revealBtn", async () => {
    const mm = await arena!.getMatch(selectedMatch);
    const handles = [mm.bidAHandle, mm.bidBHandle, mm.stanceAHandle, mm.stanceBHandle, mm.coinHandle, mm.winnerHandle];
    toast("Requesting public decryption from the KMS…");
    const result = await fhevmInstance.publicDecrypt(handles);
    const v = result.clearValues;
    const bidA = Number(v[mm.bidAHandle]); const bidB = Number(v[mm.bidBHandle]);
    const stA = Number(v[mm.stanceAHandle]); const stB = Number(v[mm.stanceBHandle]);
    const coin = Boolean(v[mm.coinHandle]); const winnerIsA = Boolean(v[mm.winnerHandle]);
    const effA = bidA + (stA === 1 ? 10 : 0); const effB = bidB + (stB === 1 ? 10 : 0);
    $("revealOut").innerHTML = `
      <div class="reveal-grid">
        <div class="reveal-box ${winnerIsA ? "winner" : ""}"><div>Player A</div><div class="big">${bidA}</div><div>${stA === 1 ? "Bold 🔥" : "Steady 🛡"} · effective ${effA}</div></div>
        <div class="reveal-box ${!winnerIsA ? "winner" : ""}"><div>Player B</div><div class="big">${bidB}</div><div>${stB === 1 ? "Bold 🔥" : "Steady 🛡"} · effective ${effB}</div></div>
      </div>
      <p>Coin flip (ties only): ${coin ? "favours A" : "favours B"} · Winner: <strong>${winnerIsA ? "Player A" : "Player B"}</strong></p>
      <button id="settleBtn" class="primary">Settle on-chain (KMS proof verified)</button>`;
    document.getElementById("settleBtn")!.addEventListener("click", async () => {
      await (await arena!.finalize(selectedMatch, result.abiEncodedClearValues, result.decryptionProof)).wait();
      toast("Settled. Winner credited — withdraw below.");
      await renderMatch(); await refreshBoard(); await refreshPending();
    });
  });

  on("verifyBtn", async () => {
    const mm = await arena!.getMatch(selectedMatch);
    const handles = [mm.bidAHandle, mm.bidBHandle, mm.stanceAHandle, mm.stanceBHandle, mm.coinHandle, mm.winnerHandle];
    const result = await fhevmInstance.publicDecrypt(handles);
    const v = result.clearValues;
    const bidA = Number(v[mm.bidAHandle]); const bidB = Number(v[mm.bidBHandle]);
    const stA = Number(v[mm.stanceAHandle]); const stB = Number(v[mm.stanceBHandle]);
    const coin = Boolean(v[mm.coinHandle]);
    const effA = bidA + (stA === 1 ? 10 : 0); const effB = bidB + (stB === 1 ? 10 : 0);
    let winnerIsA: boolean;
    if (effA !== effB) winnerIsA = effA > effB;
    else if (stA !== stB) winnerIsA = stA === 0;
    else winnerIsA = coin;
    const chainWinnerIsA = mm.winner.toLowerCase() === mm.playerA.toLowerCase();
    $("verifyOut").textContent = winnerIsA === chainWinnerIsA
      ? `✅ Recomputed from revealed bids (${bidA} vs ${bidB}): outcome matches the on-chain winner.`
      : "❌ Mismatch — investigate.";
  });
}

// ---------------------------------------------------------------------------
// Wire up
// ---------------------------------------------------------------------------
$("connectBtn").addEventListener("click", () => connect().catch((e) => toast(e.shortMessage || e.message)));
$("refreshBtn").addEventListener("click", () => refreshBoard().catch((e) => toast(e.message)));
$("createBtn").addEventListener("click", async () => {
  try {
    const stake = ethers.parseEther(($("stakeInput") as HTMLInputElement).value || "0.01");
    const tx = await arena!.createMatch({ value: stake });
    await tx.wait();
    toast("Duel created. Share the match number with your opponent.");
    await refreshBoard();
    const count = Number(await arena!.nextMatchId());
    await openMatch(BigInt(count - 1));
  } catch (e: any) { toast(e.shortMessage || e.message); }
});
$("withdrawBtn").addEventListener("click", async () => {
  try {
    await (await arena!.withdraw()).wait();
    toast("Withdrawn.");
    await refreshPending();
  } catch (e: any) { toast(e.shortMessage || e.message); }
});

if (!ARENA_ADDRESS) {
  $("createHint").textContent = "Contract not deployed yet — deploy to Sepolia, then set VITE_ARENA_ADDRESS in frontend/.env.";
}
refreshBoard().catch(() => undefined);
setInterval(() => { if (selectedMatch !== undefined) renderMatch().catch(() => undefined); }, 15000);
