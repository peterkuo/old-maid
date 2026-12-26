// Headless 1,000-game state-machine, idempotency, P2P isolation, serialization & memory stress test.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const Core = require('../old-maid-core.js');
const AI = require('../old-maid-ai.js');
const P2P = require('../p2p-net.js');

const DECK_MODES = ['joker53', 'oldMaid51', 'mystery51'];
const PAIR_MODES = ['any', 'sameColor'];
const DIRECTIONS = ['prev', 'next'];
const PLAYER_COUNTS = [2, 3, 4];

function mulberry(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let lastProcessedReqId = null;

function assertIsolatedPayload(fullState, viewerSeat, payload) {
  const isSpec = !Number.isInteger(viewerSeat) || viewerSeat < 0 || viewerSeat >= fullState.playerCount;
  if (fullState.phase === 'finished') return;

  assert.equal(payload.seed, 0, '[#8] seed leaked mid-round');
  assert.equal(payload.rngState, 0, '[#8] rngState leaked mid-round');
  assert.equal(payload.processedReqIds, undefined, '[#8] processedReqIds must be stripped');
  if (fullState.rules.deckMode === 'mystery51') {
    assert.equal(payload.removedCard, null, '[#8] mystery removedCard leaked mid-round');
  }
  for (let s = 0; s < payload.hands.length; s++) {
    if (isSpec || s !== viewerSeat) {
      assert.ok(payload.hands[s].every(c => c === -1), `[#8] seat ${s} hand leaked to ${viewerSeat}`);
    }
    assert.ok(payload.openingHands[s].every(c => c === -1), `[#8] openingHands[${s}] leaked`);
  }
  if (isSpec) {
    assert.deepEqual(payload.knownSlots, [], '[#8] knownSlots leaked to spectator');
    assert.deepEqual(payload.knownHeld, [], '[#8] knownHeld leaked to spectator');
  } else {
    for (let obs = 0; obs < payload.knownSlots.length; obs++) {
      if (obs !== viewerSeat) {
        assert.deepEqual(payload.knownSlots[obs], [], `[#8] knownSlots[${obs}] leaked to ${viewerSeat}`);
        assert.deepEqual(payload.knownHeld[obs], [], `[#8] knownHeld[${obs}] leaked to ${viewerSeat}`);
      }
    }
  }
  for (const m of payload.moveLog) {
    if (m.type === 'draw' && !m.paired && (isSpec || (m.seat !== viewerSeat && m.target !== viewerSeat))) {
      assert.equal(m.card, -1, `[#8] unpaired draw card leaked to ${viewerSeat}`);
    }
    if (m.type === 'shuffle' && (isSpec || m.seat !== viewerSeat)) {
      assert.deepEqual(m.perm, [], `[#8] shuffle/sort perm leaked to ${viewerSeat}`);
    }
  }
}

const adapter = {
  createGame(seed) {
    lastProcessedReqId = null;
    const idx = seed;
    const rules = {
      playerCount: PLAYER_COUNTS[idx % PLAYER_COUNTS.length],
      deckMode: DECK_MODES[Math.floor(idx / 3) % DECK_MODES.length],
      pairMode: PAIR_MODES[idx % 2],
      drawDirection: DIRECTIONS[Math.floor(idx / 2) % 2],
      allowShuffle: (idx % 5) !== 0
    };
    return Core.buildInitialState(rules, {
      seed,
      startingSeat: idx % rules.playerCount,
      initialMatchScores: [2, -1, 0, -1].slice(0, rules.playerCount)
    });
  },

  getTotalResources(state) {
    let count = state.removedCard !== null ? 1 : 0;
    for (const h of state.hands) count += h.length;
    for (const d of state.discardedPairs) count += d.cards.length;
    return count;
  },

  isGameOver(state) {
    return state.phase === 'finished';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  generateRandomAction(state, actorId, stepSeed) {
    const rand = mulberry(stepSeed);
    const myHand = state.hands[actorId];
    if (state.rules.allowShuffle && !state.shuffledThisTurn[actorId] && myHand.length >= 2 && rand() < 0.16) {
      return { type: 'shuffle', seat: actorId };
    }
    if (myHand.length >= 2 && rand() < 0.06) {
      const order = myHand.slice().reverse();
      return { type: 'reorder', seat: actorId, order };
    }
    const target = Core.getDrawTarget(state, actorId);
    const tLen = state.hands[target].length;
    if (rand() < 0.35) {
      const vis = Core.getVisibleState(state, actorId);
      const act = AI.chooseAction(vis, (stepSeed % 6) + 1, { seed: stepSeed });
      if (Number.isInteger(act.index) && act.index >= 0 && act.index < tLen) {
        return { type: 'draw', seat: actorId, index: act.index };
      }
    }
    return { type: 'draw', seat: actorId, index: Math.floor(rand() * tLen) };
  },

  applyAction(state, action) {
    const res = Core.applyAction(state, action);
    if (!res.ok) {
      throw new Error(`Unexpected illegal action: ${res.error} (${JSON.stringify(action)})`);
    }
    if (!res.ignored && typeof action.reqId === 'string') {
      lastProcessedReqId = action.reqId;
    }
    return res.state;
  },

  simulateReconnectTakeover(state) {
    const bumped = Core.bumpControllerEpoch(state);
    const oldEpochAction = {
      type: 'draw',
      seat: bumped.turn,
      index: 0,
      controllerEpoch: Math.max(0, bumped.controllerEpoch - 1)
    };
    const res = Core.applyAction(bumped, oldEpochAction);
    assert.equal(res.ignored, 'stale_epoch', '[#3] stale controllerEpoch action must be ignored');
    return bumped;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, actorId) {
    const payload = Core.sanitizeStateForPlayer(state, actorId);
    assertIsolatedPayload(state, actorId, payload);
    const specPayload = Core.sanitizeStateForPlayer(state, -1);
    assertIsolatedPayload(state, -1, specPayload);
    return payload;
  },

  deriveUIState(state, actorId) {
    const vis = Core.getVisibleState(state, actorId);
    Core.computeCardTracker(vis);
    if (state.phase === 'playing') {
      AI.evaluateState(vis, 5);
    }
    return vis;
  },

  checkCustomInvariants(state, expectedTotal) {
    const cons = Core.verifyConservation(state);
    assert.equal(cons.ok, true, `[#4] conservation failed: ${cons.reason}`);
    assert.equal(cons.count, expectedTotal, '[#4] total deck count mismatch');
    assert.equal(Number.isInteger(state.seq), true, 'seq must be integer');
    assert.equal(Number.isInteger(state.controllerEpoch), true, 'controllerEpoch must be integer');

    const deltaSum = state.roundDeltas.reduce((a, b) => a + b, 0);
    assert.equal(deltaSum, 0, `[#4] roundDeltas must be zero-sum, got ${deltaSum}`);
    assert.ok(state.roundDeltas.every(x => !Object.is(x, -0)), '[#4] no -0 in roundDeltas');

    if (state.phase === 'finished') {
      assert.equal(state.turn, -1, '[#5] finished state must have turn === -1');
      // Idempotency/stale-seq checks must run BEFORE terminal phase rejection (#15)
      if (lastProcessedReqId) {
        const dupEnd = Core.applyAction(state, { type: 'draw', seat: 0, index: 0, reqId: lastProcessedReqId });
        assert.equal(dupEnd.ok, true);
        assert.equal(dupEnd.ignored, 'duplicate_reqId');
      }
      const staleEnd = Core.applyAction(state, { type: 'draw', seat: 0, index: 0, seq: 0 });
      assert.equal(staleEnd.ok, true);
      assert.equal(staleEnd.ignored, 'stale_seq');
      const liveEnd = Core.applyAction(state, { type: 'draw', seat: 0, index: 0, reqId: 'post-end-new' });
      assert.equal(liveEnd.ok, false);
      assert.equal(liveEnd.error, 'not_playing');
    }
  },

  cleanup() {}
};

// Pre-stress standalone edge checks (#13, #17, #19, #20)
{
  const st = Core.buildInitialState(Core.DEFAULT_RULES, { seed: 777, initialMatchScores: [NaN, Infinity, null, false] });
  assert.deepEqual(st.initialMatchScores, [0, 0, 0, 0], '[#17/#20] bad scores must sanitize to 0');
  for (const badSeat of [NaN, null, false, '', '0', 1.5, -1, 4]) {
    assert.equal(Core.shuffleHand(st, badSeat).ok, false, `[#20] shuffleHand must reject ${String(badSeat)}`);
    assert.equal(Core.reorderHand(st, badSeat, []).ok, false, `[#20] reorderHand must reject ${String(badSeat)}`);
    const vis = Core.getVisibleState(st, badSeat);
    assert.deepEqual(vis.myHand, [], `[#20] getVisibleState must treat ${String(badSeat)} as spectator`);
  }

  // Standalone P2P.filterForSpectator without globalThis.MentalPoker
  const prevMP = globalThis.MentalPoker;
  delete globalThis.MentalPoker;
  try {
    assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: 'x' }), null);
    assert.equal(P2P.filterForSpectator({ type: 'mp_hand_private', cards: [1] }), null);
    assert.equal(P2P.filterForSpectator({ type: 'mp_key_handover', keys: {} }), null);
    const out = P2P.filterForSpectator({
      type: 'state_sync',
      proofBundle: { secret: true },
      state: {
        phase: 'playing',
        rules: { deckMode: 'mystery51' },
        hands: [[1, 2], [3, 4]],
        removedCard: 12,
        knownSlots: [[{ card: 53 }], []],
        knownHeld: [[{ card: 53 }], []],
        processedReqIds: ['r1'],
        undoStack: [{}],
        redoStack: [{}],
        lastAction: { type: 'draw', paired: false, card: 53 },
        moveLog: [
          { type: 'shuffle', seat: 0, perm: [1, 0], turn: 1 },
          { type: 'draw', seat: 1, target: 0, paired: false, card: 53, turn: 2 }
        ]
      }
    });
    assert.equal(out.proofBundle, null);
    assert.equal(out.state.knownSlots, undefined);
    assert.equal(out.state.knownHeld, undefined);
    assert.equal(out.state.processedReqIds, undefined);
    assert.equal(out.state.undoStack, undefined);
    assert.equal(out.state.redoStack, undefined);
    assert.equal(out.state.lastAction.card, -1);
    assert.deepEqual(out.state.moveLog[0].perm, []);
    assert.equal(out.state.moveLog[1].card, -1);
  } finally {
    if (prevMP !== undefined) globalThis.MentalPoker = prevMP;
  }
}

runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 400,
  baseSeed: 2026,
  allowedStates: ['playing', 'finished'],
  allowNegativeChips: true,
  maxHeapGrowthMB: 50,
  label: 'old-maid'
});
