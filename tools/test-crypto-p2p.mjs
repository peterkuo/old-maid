// Gate 5: Mental Poker 257-bit SRA (53 / 51 / 52 decks) & P2P Blind-Draw / Spectator Anti-Leak Tests
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');
const Core = require('../old-maid-core.js');

// 1. Verify SRA round-trip & post-round zero-trust proof for ALL 3 Old Maid deck sizes (53, 51, 52)
for (const deckMode of ['joker53', 'oldMaid51', 'mystery51']) {
  const mapInfo = Core.getDeckCardMapping({ deckMode }, null);
  const pids = ['p0', 'p1', 'p2', 'p3'];
  const session = MP.runFullProtocol(pids, { deckSize: mapInfo.deckSize });
  const hands = session.dealHands();
  const seen = new Set();
  for (const pid of pids) {
    for (const slotCard of hands[pid]) {
      assert.ok(!seen.has(slotCard), `Duplicate slotCard in ${deckMode}`);
      seen.add(slotCard);
    }
  }
  while (true) {
    const f = session.flipNextPublicCard();
    if (!f) break;
    assert.ok(!seen.has(f.card), 'Duplicate stock card');
    seen.add(f.card);
  }
  assert.equal(seen.size, mapInfo.deckSize, `All ${mapInfo.deckSize} cards accounted for`);

  const proof = session.buildProofBundle();
  const vr = MP.verifyProofBundle(proof);
  assert.equal(vr.ok, true, `SRA proof must pass for ${deckMode}: ${vr.errors.join(', ')}`);

  // Tampering detection: flip 1 card key scalar
  const badProof = JSON.parse(JSON.stringify(proof));
  badProof.participants[0].cardKeys[0].d = badProof.participants[1].cardKeys[0].d;
  assert.equal(MP.verifyProofBundle(badProof).ok, false, 'Tampered key must fail proof verification');

  // Tampering detection: alter shuffle transcript permutation
  const badShuffle = JSON.parse(JSON.stringify(proof));
  badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
  assert.equal(MP.verifyProofBundle(badShuffle).ok, false, 'Tampered shuffle must fail proof verification');
}

// 2. Single-slot blind-draw key release must NOT leak any other slot!
{
  const session = MP.runFullProtocol(['alice', 'bob', 'carol'], { deckSize: 53 });
  const targetSlot = 7;
  const releasedKeys = session.participants.map(p => MP.releaseSlotKey(p, targetSlot));
  const lookup = MP.buildCardLookup(53);
  const revealedCard = MP.unsealSlotCard(session.relockedDeck, targetSlot, releasedKeys.map(k => k.d), lookup);
  assert.ok(revealedCard >= 0 && revealedCard < 53);
  // Attempting to unseal slot 8 with slot 7's keys MUST fail
  assert.throws(() => {
    MP.unsealSlotCard(session.relockedDeck, 8, releasedKeys.map(k => k.d), lookup);
  });
}

// 3. Key handover on voluntary leave -> AI takeover
{
  const session = MP.runFullProtocol(['p0', 'p1'], { deckSize: 53 });
  const bundle = MP.exportRemainingKeys(session.participants[1], [0, 1, 2]);
  const replacement = MP.createParticipantState('ai-1', 53);
  MP.importSeatKeys(replacement, bundle);
  assert.equal(replacement.cardKeys[1].d, session.participants[1].cardKeys[1].d);
}

// 4. P2P prefix, room code, spectator filtering & mystery card masking
assert.equal(P2P.PEER_PREFIX, 'taione-omd-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);
assert.equal(P2P.genRoomCode().length, 4);

assert.equal(P2P.filterForSpectator({ type: 'private_hand', cards: [1, 2] }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_slot_key_private', slot: 3, d: 'abc' }), null);
assert.equal(P2P.filterForSpectator({ type: 'omd_private_sync', seat: 0 }), null);
assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);

const specSync = P2P.filterForSpectator({
  type: 'state_sync',
  state: {
    phase: 'playing',
    rules: { deckMode: 'mystery51' },
    hands: [[1, 2], [3, 4]],
    removedCard: 17,
    viewerKnownSlots: [{ slotIndex: 0, card: 53 }]
  }
});
assert.deepEqual(specSync.state.hands, [[-1, -1], [-1, -1]], 'Spectator must receive masked hands');
assert.deepEqual(specSync.state.handCounts, [2, 2]);
assert.equal(specSync.state.removedCard, null, 'Spectator must not see mystery removedCard mid-round');
assert.equal(specSync.state.viewerKnownSlots, undefined, 'Spectator must not receive private memory');

// Defensive Array.isArray guard for malformed state_sync payloads
const weirdSync = P2P.filterForSpectator({
  type: 'state_sync',
  state: { phase: 'playing', hands: 'corrupted' }
});
assert.ok(weirdSync);

console.log('PASS crypto-p2p: SRA 53/51/52 verified, single-slot key isolation ok, tamper detection ok, spectator filter ok.');
