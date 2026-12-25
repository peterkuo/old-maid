// Gate 1: Independent Reference Model Differential Testing
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../old-maid-core.js');

// Independent reference implementations (do not share Core helpers)
function refIsRed(id) {
  if (id === 53) return false;
  const suit = Math.floor(id / 13);
  return suit === 1 || suit === 2;
}
function refFace(id) {
  return id === 53 ? 14 : (id % 13);
}
function refCanPair(a, b, pairMode) {
  if (a === b || a === 53 || b === 53) return false;
  if (refFace(a) !== refFace(b)) return false;
  return pairMode === 'sameColor' ? refIsRed(a) === refIsRed(b) : true;
}
function refStripPairs(hand, pairMode) {
  const used = new Set();
  const pairs = [];
  const rem = [];
  for (let i = 0; i < hand.length; i++) {
    if (used.has(i)) continue;
    let found = -1;
    for (let j = i + 1; j < hand.length; j++) {
      if (!used.has(j) && refCanPair(hand[i], hand[j], pairMode)) { found = j; break; }
    }
    if (found !== -1) {
      used.add(i); used.add(found);
      pairs.push([hand[i], hand[found]]);
    } else rem.push(hand[i]);
  }
  return { rem, pairs };
}
function refTarget(hands, drawer, dir) {
  const pc = hands.length;
  const step = dir === 'prev' ? -1 : 1;
  for (let k = 1; k < pc; k++) {
    const c = (drawer + k * step + pc * 2) % pc;
    if (hands[c].length > 0) return c;
  }
  return -1;
}
function refDeltas(pc, finishOrder, loserSeat) {
  const t = { 2: [1, -1], 3: [2, 0, -2], 4: [2, 1, 0, -3] }[pc];
  const d = new Array(pc).fill(0);
  finishOrder.forEach((s, i) => { d[s] = t[i] === 0 ? 0 : t[i]; });
  if (loserSeat >= 0) d[loserSeat] = t[pc - 1] === 0 ? 0 : t[pc - 1];
  return d;
}

const combos = [];
for (const playerCount of [2, 3, 4]) {
  for (const deckMode of ['joker53', 'oldMaid51', 'mystery51']) {
    for (const pairMode of ['any', 'sameColor']) {
      for (const drawDirection of ['prev', 'next']) {
        combos.push({ playerCount, deckMode, pairMode, drawDirection, allowShuffle: true });
      }
    }
  }
}

let totalGames = 0;
let totalSteps = 0;

for (const rules of combos) {
  for (let g = 0; g < 10; g++) {
    const seed = 7000 + totalGames * 31;
    let st = Core.buildInitialState(rules, { seed, startingSeat: g % rules.playerCount });
    // Reference mirrors exact opening hands and removed card
    const refHands = st.openingHands.map(h => {
      const sorted = h.slice().sort((a, b) => {
        if ((a === 53) !== (b === 53)) return a === 53 ? 1 : -1;
        const df = refFace(a) - refFace(b);
        return df !== 0 ? df : Math.floor(a / 13) - Math.floor(b / 13);
      });
      return refStripPairs(sorted, rules.pairMode).rem;
    });
    const refFinish = [];
    for (let s = 0; s < rules.playerCount; s++) if (refHands[s].length === 0) refFinish.push(s);
    const expTotal = rules.deckMode === 'joker53' ? 53 : 52;
    let refDiscardCount = st.openingDiscards.length * 2;
    let rng = (seed * 1103515245 + 12345) >>> 0;
    const rand = () => { rng = (rng * 1664525 + 1013904223) >>> 0; return rng / 4294967296; };

    let safety = 0;
    while (st.phase === 'playing' && safety++ < 600) {
      const actor = st.turn;
      const target = refTarget(refHands, actor, rules.drawDirection);
      assert.equal(Core.getDrawTarget(st, actor), target, 'Target mismatch');

      if (rand() < 0.25 && refHands[actor].length >= 2 && !st.shuffledThisTurn[actor]) {
        const sh = Core.shuffleHand(st, actor);
        assert.ok(sh.ok);
        refHands[actor] = sh.perm.map(i => refHands[actor][i]);
        st = sh.state;
        assert.deepEqual(st.hands[actor], refHands[actor], 'Shuffle perm mismatch');
      }

      const idx = Math.floor(rand() * refHands[target].length);
      const res = Core.drawCard(st, actor, idx);
      assert.ok(res.ok, 'Draw should succeed');

      // Apply to reference
      const drawn = refHands[target].splice(idx, 1)[0];
      if (refHands[target].length === 0 && !refFinish.includes(target)) refFinish.push(target);
      const match = refHands[actor].findIndex(c => refCanPair(c, drawn, rules.pairMode));
      if (match !== -1) {
        refHands[actor].splice(match, 1);
        refDiscardCount += 2;
        if (refHands[actor].length === 0 && !refFinish.includes(actor)) refFinish.push(actor);
      } else {
        refHands[actor].push(drawn);
      }

      st = res.state;
      totalSteps++;
      for (let s = 0; s < rules.playerCount; s++) {
        assert.deepEqual(st.hands[s], refHands[s], `Hand mismatch seat ${s}`);
      }
      assert.deepEqual(st.finishOrder, refFinish, 'Finish order mismatch');
      const cardSum = refHands.reduce((a, h) => a + h.length, 0) + refDiscardCount + (st.removedCard !== null ? 1 : 0);
      assert.equal(cardSum, expTotal, 'Conservation count mismatch');
    }
    assert.equal(st.phase, 'finished', 'Game must finish cleanly');
    const expectedLoser = refHands.findIndex(h => h.length > 0);
    assert.equal(st.loserSeat, expectedLoser, 'Loser seat mismatch');
    const expDeltas = refDeltas(rules.playerCount, refFinish, expectedLoser);
    assert.deepEqual(st.roundDeltas, expDeltas, 'Round deltas mismatch');
    const zeroSum = st.roundDeltas.reduce((a, b) => a + b, 0);
    assert.equal(zeroSum, 0, 'Must be strictly zero-sum');
    assert.ok(st.roundDeltas.every(x => !Object.is(x, -0)), 'Must avoid -0');
    totalGames++;
  }
}

console.log(`PASS differential: ${totalGames} games (${combos.length} rule combos), ${totalSteps} steps matched reference 100%.`);
