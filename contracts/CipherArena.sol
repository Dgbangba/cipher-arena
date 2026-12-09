// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title CipherArena — sealed-bid duels on encrypted state
/// @notice A two-player duel that cannot exist on a transparent chain:
///         bids and stances are submitted as FHE ciphertexts, the winner is
///         computed homomorphically on-chain, and only then are the inputs
///         made publicly decryptable so anyone can verify the outcome.
/// @dev Game rules
///      - Both players stake the same amount of ETH.
///      - Each player secretly bids 1..100 and picks a stance:
///        Steady (0) or Bold (1). Bold adds +10 to your effective bid,
///        but if effective bids tie and exactly one player went Bold,
///        the Steady player wins the tie (Bold overreached).
///      - Higher effective bid wins. Remaining ties are decided by an
///        encrypted on-chain coin flip (FHE.randEbool), generated at lock
///        time — before anyone can see the bids.
///      - After both bids lock, bids, stances, the coin and the encrypted
///        winner flag become publicly decryptable. `finalize` verifies the
///        KMS decryption proof on-chain (FHE.checkSignatures) and credits
///        the pot to the winner. Anyone can recompute the result from the
///        revealed inputs.
///      - Out-of-range bids are clamped to 1 homomorphically (an encrypted
///        condition cannot revert a transaction).
///      - If a player never bids before the deadline, the player who did
///        bid claims the whole pot; if neither bid, both are refunded.
contract CipherArena is ZamaEthereumConfig, ReentrancyGuard {
    uint8 public constant STANCE_STEADY = 0;
    uint8 public constant STANCE_BOLD = 1;
    uint8 public constant BOLD_BONUS = 10;
    uint8 public constant MIN_BID = 1;
    uint8 public constant MAX_BID = 100;
    uint256 public constant BID_WINDOW = 10 minutes;

    enum Phase {
        Open, // created, waiting for an opponent
        Bidding, // both staked, bids open
        Locked, // both bids in, outcome computed (still encrypted)
        Settled, // pot credited to the winner
        Refunded, // stakes returned (cancel / no-bid timeout)
        Claimed // one-sided timeout: the bidder took the pot
    }

    struct Match {
        address playerA;
        address playerB;
        uint256 stake;
        uint256 bidDeadline;
        Phase phase;
        bool bidAIn;
        bool bidBIn;
        euint8 bidA;
        euint8 bidB;
        euint8 stanceA;
        euint8 stanceB;
        ebool coin; // encrypted tiebreak coin flip (true favours A)
        ebool winnerIsA; // encrypted outcome
        address winner;
    }

    uint256 public nextMatchId;
    mapping(uint256 => Match) private _matches;
    mapping(address => uint256) public pendingWithdrawals;

    event MatchCreated(uint256 indexed matchId, address indexed playerA, uint256 stake);
    event MatchJoined(uint256 indexed matchId, address indexed playerB, uint256 bidDeadline);
    event MatchCancelled(uint256 indexed matchId);
    event BidSubmitted(uint256 indexed matchId, address indexed player);
    event MatchLocked(uint256 indexed matchId);
    event MatchSettled(uint256 indexed matchId, address indexed winner, uint256 pot);
    event MatchRefunded(uint256 indexed matchId);
    event TimeoutClaimed(uint256 indexed matchId, address indexed claimer, uint256 pot);
    event Withdrawn(address indexed player, uint256 amount);

    error WrongPhase();
    error WrongStake();
    error NotAPlayer();
    error AlreadyBid();
    error DeadlinePassed();
    error DeadlineNotReached();
    error NothingToWithdraw();
    error TransferFailed();

    // ------------------------------------------------------------------
    // Match lifecycle
    // ------------------------------------------------------------------

    /// @notice Create a match and stake `msg.value`. Anyone can join by
    ///         matching the stake.
    function createMatch() external payable returns (uint256 matchId) {
        if (msg.value == 0) revert WrongStake();
        matchId = nextMatchId++;
        Match storage m = _matches[matchId];
        m.playerA = msg.sender;
        m.stake = msg.value;
        m.phase = Phase.Open;
        emit MatchCreated(matchId, msg.sender, msg.value);
    }

    /// @notice Join an open match by matching the creator's stake.
    function joinMatch(uint256 matchId) external payable {
        Match storage m = _matches[matchId];
        if (m.phase != Phase.Open) revert WrongPhase();
        if (msg.value != m.stake) revert WrongStake();
        if (msg.sender == m.playerA) revert NotAPlayer();
        m.playerB = msg.sender;
        m.bidDeadline = block.timestamp + BID_WINDOW;
        m.phase = Phase.Bidding;
        emit MatchJoined(matchId, msg.sender, m.bidDeadline);
    }

    /// @notice Cancel an open (unjoined) match and reclaim the stake.
    function cancelMatch(uint256 matchId) external {
        Match storage m = _matches[matchId];
        if (m.phase != Phase.Open) revert WrongPhase();
        if (msg.sender != m.playerA) revert NotAPlayer();
        m.phase = Phase.Refunded;
        pendingWithdrawals[m.playerA] += m.stake;
        emit MatchCancelled(matchId);
    }

    // ------------------------------------------------------------------
    // Bidding
    // ------------------------------------------------------------------

    /// @notice Submit your sealed bid and stance. Both values arrive as
    ///         FHE ciphertexts with an input proof; the plaintext never
    ///         touches the chain. Only you (and this contract) can decrypt
    ///         your bid until the match locks.
    /// @param encBid Encrypted bid, expected 1..100 (clamped to 1 if out of range)
    /// @param encStance Encrypted stance: 0 = Steady, 1 = Bold (anything else counts as Steady)
    /// @param inputProof ZK input proof binding both ciphertexts to this contract and sender
    function submitBid(
        uint256 matchId,
        externalEuint8 encBid,
        externalEuint8 encStance,
        bytes calldata inputProof
    ) external {
        Match storage m = _matches[matchId];
        if (m.phase != Phase.Bidding) revert WrongPhase();
        if (block.timestamp > m.bidDeadline) revert DeadlinePassed();
        bool isA = msg.sender == m.playerA;
        if (!isA && msg.sender != m.playerB) revert NotAPlayer();
        if (isA ? m.bidAIn : m.bidBIn) revert AlreadyBid();

        euint8 bid = FHE.fromExternal(encBid, inputProof);
        euint8 stance = FHE.fromExternal(encStance, inputProof);

        // Clamp the bid into [MIN_BID, MAX_BID] homomorphically: an
        // out-of-range bid silently becomes MIN_BID instead of reverting.
        ebool inRange = FHE.and(FHE.ge(bid, MIN_BID), FHE.le(bid, MAX_BID));
        bid = FHE.select(inRange, bid, FHE.asEuint8(MIN_BID));
        // Normalise stance to exactly 0 or 1.
        stance = FHE.select(FHE.eq(stance, STANCE_BOLD), FHE.asEuint8(STANCE_BOLD), FHE.asEuint8(STANCE_STEADY));

        FHE.allowThis(bid);
        FHE.allowThis(stance);
        FHE.allow(bid, msg.sender); // only the bidder can decrypt their own bid pre-lock
        FHE.allow(stance, msg.sender);

        if (isA) {
            m.bidA = bid;
            m.stanceA = stance;
            m.bidAIn = true;
        } else {
            m.bidB = bid;
            m.stanceB = stance;
            m.bidBIn = true;
        }
        emit BidSubmitted(matchId, msg.sender);

        if (m.bidAIn && m.bidBIn) {
            _lockMatch(matchId, m);
        }
    }

    /// @dev Compute the encrypted outcome and make every input to it
    ///      publicly decryptable. The coin flip is generated here, at lock
    ///      time, so neither player can influence it after seeing a bid.
    function _lockMatch(uint256 matchId, Match storage m) internal {
        ebool aBold = FHE.eq(m.stanceA, STANCE_BOLD);
        ebool bBold = FHE.eq(m.stanceB, STANCE_BOLD);

        euint8 effA = FHE.add(m.bidA, FHE.select(aBold, FHE.asEuint8(BOLD_BONUS), FHE.asEuint8(0)));
        euint8 effB = FHE.add(m.bidB, FHE.select(bBold, FHE.asEuint8(BOLD_BONUS), FHE.asEuint8(0)));

        ebool aHigher = FHE.gt(effA, effB);
        ebool tied = FHE.eq(effA, effB);
        // If exactly one player went Bold, the Steady player wins the tie.
        ebool stanceDecides = FHE.xor(aBold, bBold);
        ebool steadyIsA = FHE.not(aBold);
        ebool coin = FHE.randEbool();
        ebool tieWinnerIsA = FHE.select(stanceDecides, steadyIsA, coin);
        ebool winnerIsA = FHE.select(tied, tieWinnerIsA, aHigher);

        m.coin = coin;
        m.winnerIsA = winnerIsA;
        FHE.allowThis(coin);
        FHE.allowThis(winnerIsA);

        // Reveal phase: every input to the outcome becomes publicly
        // decryptable so anyone can verify the result independently.
        FHE.makePubliclyDecryptable(m.bidA);
        FHE.makePubliclyDecryptable(m.bidB);
        FHE.makePubliclyDecryptable(m.stanceA);
        FHE.makePubliclyDecryptable(m.stanceB);
        FHE.makePubliclyDecryptable(coin);
        FHE.makePubliclyDecryptable(winnerIsA);

        m.phase = Phase.Locked;
        emit MatchLocked(matchId);
    }

    // ------------------------------------------------------------------
    // Settlement
    // ------------------------------------------------------------------

    /// @notice Settle a locked match. Anyone may call this with the
    ///         cleartexts and KMS proof returned by public decryption of
    ///         the six outcome handles; the proof is verified on-chain, so
    ///         a forged result cannot pay out.
    /// @param cleartexts ABI-encoded decrypted values in handle order:
    ///        (bidA, bidB, stanceA, stanceB, coin, winnerIsA)
    /// @param decryptionProof KMS proof from the relayer's publicDecrypt
    function finalize(uint256 matchId, bytes calldata cleartexts, bytes calldata decryptionProof) external {
        Match storage m = _matches[matchId];
        if (m.phase != Phase.Locked) revert WrongPhase();

        bytes32[] memory handles = new bytes32[](6);
        handles[0] = euint8.unwrap(m.bidA);
        handles[1] = euint8.unwrap(m.bidB);
        handles[2] = euint8.unwrap(m.stanceA);
        handles[3] = euint8.unwrap(m.stanceB);
        handles[4] = ebool.unwrap(m.coin);
        handles[5] = ebool.unwrap(m.winnerIsA);

        FHE.checkSignatures(handles, cleartexts, decryptionProof);

        (, , , , , bool winnerIsA) = abi.decode(cleartexts, (uint8, uint8, uint8, uint8, bool, bool));
        m.winner = winnerIsA ? m.playerA : m.playerB;
        m.phase = Phase.Settled;
        uint256 pot = m.stake * 2;
        pendingWithdrawals[m.winner] += pot;
        emit MatchSettled(matchId, m.winner, pot);
    }

    /// @notice After the bid deadline: if exactly one player bid, they take
    ///         the pot; if neither bid, both stakes are refunded.
    function claimTimeout(uint256 matchId) external {
        Match storage m = _matches[matchId];
        if (m.phase != Phase.Bidding) revert WrongPhase();
        if (block.timestamp <= m.bidDeadline) revert DeadlineNotReached();

        if (m.bidAIn && !m.bidBIn) {
            m.phase = Phase.Claimed;
            m.winner = m.playerA;
            pendingWithdrawals[m.playerA] += m.stake * 2;
            emit TimeoutClaimed(matchId, m.playerA, m.stake * 2);
        } else if (m.bidBIn && !m.bidAIn) {
            m.phase = Phase.Claimed;
            m.winner = m.playerB;
            pendingWithdrawals[m.playerB] += m.stake * 2;
            emit TimeoutClaimed(matchId, m.playerB, m.stake * 2);
        } else {
            m.phase = Phase.Refunded;
            pendingWithdrawals[m.playerA] += m.stake;
            pendingWithdrawals[m.playerB] += m.stake;
            emit MatchRefunded(matchId);
        }
    }

    /// @notice Withdraw credited winnings/refunds (pull payment).
    function withdraw() external nonReentrant {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pendingWithdrawals[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// @notice Public match state plus the ciphertext handles the frontend
    ///         needs for decryption (own-bid user decryption pre-lock,
    ///         public decryption after lock).
    function getMatch(
        uint256 matchId
    )
        external
        view
        returns (
            address playerA,
            address playerB,
            uint256 stake,
            uint256 bidDeadline,
            Phase phase,
            bool bidAIn,
            bool bidBIn,
            bytes32 bidAHandle,
            bytes32 bidBHandle,
            bytes32 stanceAHandle,
            bytes32 stanceBHandle,
            bytes32 coinHandle,
            bytes32 winnerHandle,
            address winner
        )
    {
        Match storage m = _matches[matchId];
        return (
            m.playerA,
            m.playerB,
            m.stake,
            m.bidDeadline,
            m.phase,
            m.bidAIn,
            m.bidBIn,
            euint8.unwrap(m.bidA),
            euint8.unwrap(m.bidB),
            euint8.unwrap(m.stanceA),
            euint8.unwrap(m.stanceB),
            ebool.unwrap(m.coin),
            ebool.unwrap(m.winnerIsA),
            m.winner
        );
    }
}
