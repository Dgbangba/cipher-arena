import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { time } from "@nomicfoundation/hardhat-network-helpers";

const STAKE = ethers.parseEther("0.01");
const STEADY = 0;
const BOLD = 1;

describe("CipherArena", function () {
  async function deployArena() {
    const [alice, bob, carol] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("CipherArena");
    const arena = await factory.deploy();
    await arena.waitForDeployment();
    return { arena, arenaAddr: await arena.getAddress(), alice, bob, carol };
  }

  async function createAndJoin(arena: any, alice: any, bob: any) {
    await arena.connect(alice).createMatch({ value: STAKE });
    const matchId = 0n;
    await arena.connect(bob).joinMatch(matchId, { value: STAKE });
    return matchId;
  }

  async function bid(arena: any, arenaAddr: string, player: any, matchId: bigint, bidValue: number, stance: number) {
    const input = fhevm.createEncryptedInput(arenaAddr, player.address);
    input.add8(bidValue);
    input.add8(stance);
    const encrypted = await input.encrypt();
    return arena.connect(player).submitBid(matchId, encrypted.handles[0], encrypted.handles[1], encrypted.inputProof);
  }

  async function settle(arena: any, matchId: bigint) {
    const m = await arena.getMatch(matchId);
    const handles = [m.bidAHandle, m.bidBHandle, m.stanceAHandle, m.stanceBHandle, m.coinHandle, m.winnerHandle];
    const result: any = await fhevm.publicDecrypt(handles);
    return { tx: await arena.finalize(matchId, result.abiEncodedClearValues, result.decryptionProof), result, handles };
  }

  it("plays a full round: higher sealed bid wins the pot", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);

    await bid(arena, arenaAddr, alice, matchId, 70, STEADY);
    await expect(bid(arena, arenaAddr, bob, matchId, 40, STEADY)).to.emit(arena, "MatchLocked");

    const { tx } = await settle(arena, matchId);
    await expect(tx).to.emit(arena, "MatchSettled").withArgs(matchId, alice.address, STAKE * 2n);
    expect(await arena.pendingWithdrawals(alice.address)).to.equal(STAKE * 2n);

    await expect(arena.connect(alice).withdraw()).to.changeEtherBalance(alice, STAKE * 2n);
  });

  it("keeps bids encrypted: only the bidder can decrypt their own bid before lock", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);
    await bid(arena, arenaAddr, alice, matchId, 55, BOLD);

    const m = await arena.getMatch(matchId);
    const ownBid = await fhevm.userDecryptEuint(FhevmType.euint8, m.bidAHandle, arenaAddr, alice);
    expect(ownBid).to.equal(55n);

    // Bob has no ACL access to Alice's bid handle.
    await expect(fhevm.userDecryptEuint(FhevmType.euint8, m.bidAHandle, arenaAddr, bob)).to.be.rejected;
  });

  it("Bold stance adds +10 to the effective bid", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);

    // Alice 50 Bold -> 60 effective; Bob 55 Steady -> 55. Alice wins.
    await bid(arena, arenaAddr, alice, matchId, 50, BOLD);
    await bid(arena, arenaAddr, bob, matchId, 55, STEADY);
    const { tx } = await settle(arena, matchId);
    await expect(tx).to.emit(arena, "MatchSettled").withArgs(matchId, alice.address, STAKE * 2n);
  });

  it("on an effective tie, the Steady player beats the Bold player", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);

    // Alice 60 Steady -> 60; Bob 50 Bold -> 60. Tie: Steady (Alice) wins.
    await bid(arena, arenaAddr, alice, matchId, 60, STEADY);
    await bid(arena, arenaAddr, bob, matchId, 50, BOLD);
    const { tx } = await settle(arena, matchId);
    await expect(tx).to.emit(arena, "MatchSettled").withArgs(matchId, alice.address, STAKE * 2n);
  });

  it("on a full tie, the encrypted coin flip decides and is publicly verifiable", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);

    await bid(arena, arenaAddr, alice, matchId, 42, STEADY);
    await bid(arena, arenaAddr, bob, matchId, 42, STEADY);

    const m = await arena.getMatch(matchId);
    const coin = await fhevm.publicDecryptEbool(m.coinHandle);
    const expectedWinner = coin ? alice.address : bob.address;

    const { tx } = await settle(arena, matchId);
    await expect(tx).to.emit(arena, "MatchSettled").withArgs(matchId, expectedWinner, STAKE * 2n);
  });

  it("clamps an out-of-range bid to 1 instead of reverting", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);

    await bid(arena, arenaAddr, alice, matchId, 250, STEADY); // out of range -> becomes 1
    await bid(arena, arenaAddr, bob, matchId, 2, STEADY);
    const { tx } = await settle(arena, matchId);
    await expect(tx).to.emit(arena, "MatchSettled").withArgs(matchId, bob.address, STAKE * 2n);
  });

  it("rejects a forged settlement proof", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);
    await bid(arena, arenaAddr, alice, matchId, 70, STEADY);
    await bid(arena, arenaAddr, bob, matchId, 40, STEADY);

    const m = await arena.getMatch(matchId);
    const handles = [m.bidAHandle, m.bidBHandle, m.stanceAHandle, m.stanceBHandle, m.coinHandle, m.winnerHandle];
    const result: any = await fhevm.publicDecrypt(handles);
    // Flip the winner flag in the cleartexts: proof must no longer verify.
    const forged = ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint8", "uint8", "uint8", "uint8", "bool", "bool"],
      [70, 40, 0, 0, false, false],
    );
    await expect(arena.finalize(matchId, forged, result.decryptionProof)).to.be.reverted;
  });

  it("timeout: the only bidder takes the pot", async function () {
    const { arena, arenaAddr, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);
    await bid(arena, arenaAddr, alice, matchId, 10, STEADY);

    await time.increase(11 * 60);
    await expect(arena.claimTimeout(matchId)).to.emit(arena, "TimeoutClaimed").withArgs(matchId, alice.address, STAKE * 2n);
    expect(await arena.pendingWithdrawals(alice.address)).to.equal(STAKE * 2n);
  });

  it("timeout: no bids refunds both players", async function () {
    const { arena, alice, bob } = await deployArena();
    const matchId = await createAndJoin(arena, alice, bob);

    await time.increase(11 * 60);
    await expect(arena.claimTimeout(matchId)).to.emit(arena, "MatchRefunded").withArgs(matchId);
    expect(await arena.pendingWithdrawals(alice.address)).to.equal(STAKE);
    expect(await arena.pendingWithdrawals(bob.address)).to.equal(STAKE);
  });

  it("enforces match rules: stake match, no self-join, no double bid, players only", async function () {
    const { arena, arenaAddr, alice, bob, carol } = await deployArena();
    await arena.connect(alice).createMatch({ value: STAKE });
    await expect(arena.connect(bob).joinMatch(0n, { value: STAKE / 2n })).to.be.revertedWithCustomError(arena, "WrongStake");
    await expect(arena.connect(alice).joinMatch(0n, { value: STAKE })).to.be.revertedWithCustomError(arena, "NotAPlayer");
    await arena.connect(bob).joinMatch(0n, { value: STAKE });

    await expect(bid(arena, arenaAddr, carol, 0n, 10, STEADY)).to.be.revertedWithCustomError(arena, "NotAPlayer");
    await bid(arena, arenaAddr, alice, 0n, 10, STEADY);
    await expect(bid(arena, arenaAddr, alice, 0n, 20, STEADY)).to.be.revertedWithCustomError(arena, "AlreadyBid");
  });

  it("creator can cancel an open match and reclaim the stake", async function () {
    const { arena, alice, bob } = await deployArena();
    await arena.connect(alice).createMatch({ value: STAKE });
    await expect(arena.connect(bob).cancelMatch(0n)).to.be.revertedWithCustomError(arena, "NotAPlayer");
    await expect(arena.connect(alice).cancelMatch(0n)).to.emit(arena, "MatchCancelled").withArgs(0n);
    expect(await arena.pendingWithdrawals(alice.address)).to.equal(STAKE);
  });
});
