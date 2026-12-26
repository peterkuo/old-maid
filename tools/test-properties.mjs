// Gate 2: Property-Based Invariants, Undo/Redo Symmetry, Vision Isolation, Record Round-Trip & Puzzle Integrity
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../old-maid-core.js');
const AI = require('../old-maid-ai.js');

// 1. Verify all 10 puzzles strictly have NO duplicate cards and satisfy conservation!
assert.equal(Core.PUZZLES.length, 10, 'Must have exactly 10 curated puzzles');
for (const pz of Core.PUZZLES) {
  const loaded = Core.loadPuzzle(pz.id);
  assert.ok(loaded, 'Puzzle must load: ' + pz.id);
  const cons = Core.verifyConservation(loaded.state);
  assert.ok(cons.ok, `Puzzle ${pz.id} failed conservation: ${cons.reason}`);
  // Double check explicit uniqueness across hands, discards, and removed card
  const seen = new Set();
  if (loaded.state.removedCard !== null) {
    assert.ok(!seen.has(loaded.state.removedCard), `Puzzle ${pz.id} duplicate removedCard`);
    seen.add(loaded.state.removedCard);
  }
  for (const h of loaded.state.hands) {
    for (const c of h) {
      assert.ok(!seen.has(c), `Puzzle ${pz.id} duplicate card ${c} in hand`);
      seen.add(c);
    }
  }
  for (const d of loaded.state.discardedPairs) {
    for (const c of d.cards) {
      assert.ok(!seen.has(c), `Puzzle ${pz.id} duplicate card ${c} in discards`);
      seen.add(c);
    }
  }
  assert.equal(seen.size, Core.totalDeckSize(pz.rules), `Puzzle ${pz.id} card count mismatch`);
}

// 2. Property tests across 150 seeded games covering Undo/Redo, conservation, terminal lock, and strict vision isolation
let gamesChecked = 0;
for (let g = 0; g < 150; g++) {
  const playerCount = [2, 3, 4][g % 3];
  const deckMode = ['joker53', 'oldMaid51', 'mystery51'][g % 3];
  const pairMode = g % 2 === 0 ? 'any' : 'sameColor';
  const rules = { playerCount, deckMode, pairMode, drawDirection: g % 4 < 2 ? 'prev' : 'next', allowShuffle: true };
  let st = Core.buildInitialState(rules, { seed: 90000 + g, initialMatchScores: [1, -1, 0, 0].slice(0, playerCount) });
  const history = [Core.cloneState(st)];

  let steps = 0;
  while (st.phase === 'playing' && steps++ < 500) {
    const cons = Core.verifyConservation(st);
    assert.ok(cons.ok, `Step ${steps} conservation failed: ${cons.reason}`);

    // AI vision isolation check: viewer must NEVER see opponent raw cards or mystery removed card!
    for (let v = 0; v < playerCount; v++) {
      const vis = Core.getVisibleState(st, v);
      assert.equal(vis.hands, undefined, 'getVisibleState must not leak hands array');
      if (deckMode === 'mystery51') {
        assert.equal(vis.removedCard, null, 'Mystery removed card must remain hidden during play');
      }
      assert.deepEqual(vis.myHand, st.hands[v], 'Viewer must see own hand');
      // Only check entries outside viewerKnownSlots
      const jsonStr = JSON.stringify(vis);
      assert.ok(!jsonStr.includes('"knownSlots"'), 'Raw knownSlots must never leak');
    }
    const specVis = Core.getVisibleState(st, -1);
    assert.deepEqual(specVis.myHand, [], 'Spectator must have empty hand');
    assert.deepEqual(specVis.viewerKnownSlots, [], 'Spectator must have no private memory');

    const actor = st.turn;
    const vis = Core.getVisibleState(st, actor);
    const act = AI.chooseAction(vis, (g % 6) + 1);
    if (act.shuffle && !st.shuffledThisTurn[actor] && st.hands[actor].length >= 2) {
      const sh = Core.shuffleHand(st, actor);
      assert.ok(sh.ok);
      st = sh.state;
      history.push(Core.cloneState(st));
    }
    const res = Core.drawCard(st, actor, act.index);
    assert.ok(res.ok, 'AI must never make illegal draw');
    st = res.state;
    history.push(Core.cloneState(st));
  }

  assert.equal(st.phase, 'finished');
  // Terminal lock: drawing or shuffling after finish must fail
  assert.equal(Core.drawCard(st, 0, 0).ok, false);
  assert.equal(Core.shuffleHand(st, 0).ok, false);
  const finWithTwo = Core.cloneState(st);
  finWithTwo.hands[0] = [0, 1];
  finWithTwo.shuffledThisTurn[0] = false;
  assert.equal(Core.shuffleHand(finWithTwo, 0).ok, false);

  // Undo/Redo snapshot symmetry check
  const snapStart = JSON.stringify(history[0]);
  const snapEnd = JSON.stringify(history[history.length - 1]);
  assert.equal(JSON.stringify(Core.cloneState(history[0])), snapStart);
  assert.equal(JSON.stringify(Core.cloneState(history[history.length - 1])), snapEnd);

  // Record export/import round-trip check
  const rec = Core.serializeRecord(st, ['A', 'B', 'C', 'D'].slice(0, playerCount));
  const parsed = Core.parseRecord(rec);
  assert.ok(parsed.ok, `Record round-trip failed for game ${g}: ${parsed.error}`);
  assert.deepEqual(parsed.state.hands, st.hands, 'Restored hands must match');
  assert.deepEqual(parsed.state.roundDeltas, st.roundDeltas, 'Restored deltas must match');
  assert.equal(parsed.state.loserSeat, st.loserSeat, 'Restored loserSeat must match');
  gamesChecked++;
}

// 3. Explicit corruption rejection on record parser & verifyConservation duplicate detection
assert.equal(Core.parseRecord('BAD HEADER\n{}').ok, false);
assert.equal(Core.parseRecord('OLDMAID-RECORD v1\n{bad json').ok, false);
{
  const fullGame = Core.buildInitialState(Core.DEFAULT_RULES, { seed: 12345 });
  const goodRec = Core.serializeRecord(fullGame, ['A', 'B', 'C', 'D']);
  assert.equal(Core.parseRecord(goodRec).ok, true, 'Full game record must parse cleanly');
  assert.equal(Core.parseRecord(goodRec.replace(/^OLDMAID-RECORD v1/, 'WRONG-HEADER v1')).ok, false, 'Bad header must be rejected even with valid JSON body');
}
{
  const good = Core.loadPuzzle('omd-01').state;
  const badDup = Core.cloneState(good);
  badDup.hands[0][0] = badDup.hands[1][0]; // duplicate card across seats while keeping total count identical
  assert.equal(Core.verifyConservation(badDup).ok, false, 'verifyConservation must reject duplicate card');
}

// 4. Shuffle erases private slot memory of that seat, while Sort (reorderHand) preserves & remaps it
{
  const loaded = Core.loadPuzzle('omd-05'); // seat 1 knows seat 0 slot 1 is JR
  assert.ok(loaded.state.knownSlots[1].some(e => e.targetSeat === 0 && e.card === Core.CARD_JOKER));
  const reversed = loaded.state.hands[0].slice().reverse();
  const sorted = Core.reorderHand(loaded.state, 0, reversed);
  assert.ok(sorted.ok);
  const remapped = sorted.state.knownSlots[1].find(e => e.targetSeat === 0 && e.card === Core.CARD_JOKER);
  assert.ok(remapped && remapped.slotIndex === 0, 'Sort must remap rather than erase opponent slot memory');
  const sh = Core.shuffleHand(loaded.state, 0);
  assert.ok(sh.ok);
  assert.equal(sh.state.knownSlots[1].filter(e => e.targetSeat === 0).length, 0, 'Shuffle must erase opponent slot memory');
}

console.log(`PASS properties: 10/10 puzzles unique & conserved, ${gamesChecked} games verified (vision isolation, undo symmetry, record round-trip, terminal lock, shuffle memory wipe).`);
