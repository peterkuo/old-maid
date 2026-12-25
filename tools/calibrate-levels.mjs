// Gate 3: AI Level Calibration (2 Hi + 2 Lo Duplicate Seated Evaluation) + Tactical Tests + Latency P95
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../old-maid-core.js');
const AI = require('../old-maid-ai.js');

// Tactical verification on curated puzzles
{
  // pz1: Opponent slot #2 (0-based) is known Red Joker; L3-L6 MUST avoid it 100% across multiple seeds
  const pz1 = Core.loadPuzzle('omd-01').state;
  for (let lv = 3; lv <= 6; lv++) {
    for (let sd = 1; sd <= 20; sd++) {
      const act = AI.chooseAction(Core.getVisibleState(pz1, 0), lv, { seed: sd });
      assert.notEqual(act.index, 2, `Lv.${lv} must avoid known Joker in pz1 (seed ${sd})`);
    }
  }
  // pz5: Holding Joker as fresh arrival — L5-L6 MUST proactively shuffle to erase memory!
  const pz5 = Core.loadPuzzle('omd-05').state;
  for (let lv = 5; lv <= 6; lv++) {
    const act = AI.chooseAction(Core.getVisibleState(pz5, 0), lv);
    assert.equal(act.shuffle, true, `Lv.${lv} must proactively shuffle when holding fresh Joker in pz5`);
  }
  // pz6: Known pair DK at slot 0 — L4-L6 MUST grab slot 0 immediately
  const pz6 = Core.loadPuzzle('omd-06').state;
  for (let lv = 4; lv <= 6; lv++) {
    const act = AI.chooseAction(Core.getVisibleState(pz6, 0), lv);
    assert.equal(act.index, 0, `Lv.${lv} must grab known pair DK in pz6`);
  }
}

// Duplicate 2 Hi + 2 Lo evaluation across 4 seats to eliminate seat & deal luck noise
function playMatch(levels, seed, deckMode = 'joker53') {
  const rules = { playerCount: 4, deckMode, pairMode: 'any', drawDirection: 'prev', allowShuffle: true };
  let st = Core.buildInitialState(rules, { seed, startingSeat: 0 });
  const latencies = { hi: [], lo: [] };
  let safety = 0;
  while (st.phase === 'playing' && safety++ < 400) {
    const seat = st.turn;
    const lv = levels[seat];
    const vis = Core.getVisibleState(st, seat);
    const t0 = performance.now();
    const act = AI.chooseAction(vis, lv, { seed: seed * 1000 + safety });
    const dt = performance.now() - t0;
    if (lv >= 5) latencies.hi.push(dt);
    else latencies.lo.push(dt);
    if (act.shuffle && !st.shuffledThisTurn[seat] && st.hands[seat].length >= 2) {
      const sh = Core.shuffleHand(st, seat);
      if (sh.ok) st = sh.state;
    }
    const res = Core.drawCard(st, seat, act.index);
    assert.ok(res.ok, `Illegal draw by Lv.${lv}`);
    st = res.state;
  }
  return { state: st, latencies };
}

function comparePair(hiLv, loLv, pairsCount) {
  let hiEscapes = 0, loEscapes = 0;
  let hiTotal = 0, loTotal = 0;
  const allTimes = [];
  for (let d = 0; d < pairsCount; d++) {
    const seed = 42000 + hiLv * 5000 + d * 17;
    // Duplicate configuration A: Hi at [0, 2], Lo at [1, 3]
    const rA = playMatch([hiLv, loLv, hiLv, loLv], seed);
    for (let s = 0; s < 4; s++) {
      const escaped = rA.state.loserSeat !== s ? 1 : 0;
      if (s === 0 || s === 2) { hiEscapes += escaped; hiTotal++; }
      else { loEscapes += escaped; loTotal++; }
    }
    allTimes.push(...rA.latencies.hi, ...rA.latencies.lo);

    // Duplicate configuration B (swapped seats): Lo at [0, 2], Hi at [1, 3]
    const rB = playMatch([loLv, hiLv, loLv, hiLv], seed);
    for (let s = 0; s < 4; s++) {
      const escaped = rB.state.loserSeat !== s ? 1 : 0;
      if (s === 1 || s === 3) { hiEscapes += escaped; hiTotal++; }
      else { loEscapes += escaped; loTotal++; }
    }
  }
  allTimes.sort((a, b) => a - b);
  const p95 = allTimes[Math.floor(allTimes.length * 0.95)] || 0;
  return {
    hiRate: hiEscapes / hiTotal,
    loRate: loEscapes / loTotal,
    edge: (hiEscapes / hiTotal) - (loEscapes / loTotal),
    p95
  };
}

// Check full L1..L6 adjacent ladder (duplicate pairs per comparison)
const FAST = process.argv.includes('--fast');
const PAIRS = FAST ? 100 : 800;
const pairs = [
  [2, 1],
  [3, 2],
  [4, 3],
  [5, 4],
  [6, 5]
];

let maxP95 = 0;
const summary = [];
if (!FAST) {
  for (const [hi, lo] of pairs) {
    const res = comparePair(hi, lo, PAIRS);
    maxP95 = Math.max(maxP95, res.p95);
    summary.push(`L${hi} vs L${lo}: ${(res.hiRate * 100).toFixed(1)}% vs ${(res.loRate * 100).toFixed(1)}% (Δ=${(res.edge * 100).toFixed(1)}pp, P95=${res.p95.toFixed(2)}ms)`);
    assert.ok(res.edge >= -0.005, `Expected L${hi} >= L${lo}, got Δ=${res.edge.toFixed(4)}`);
  }
  const bigGap = comparePair(6, 1, 400);
  assert.ok(bigGap.edge > 0.08, `Expected L6 to beat L1 by >8pp, got ${(bigGap.edge * 100).toFixed(1)}pp`);
  const shuffleGap = comparePair(6, 3, 500);
  assert.ok(shuffleGap.edge > 0.02, `Expected L6 (shuffle+Bayes) to beat L3 (no shuffle) by >2pp, got ${(shuffleGap.edge * 100).toFixed(1)}pp`);
  assert.ok(maxP95 < 400, `AI P95 latency exceeded 400ms: ${maxP95.toFixed(2)}ms`);
  console.log('PASS calibrate-levels:');
  for (const line of summary) console.log('  ' + line);
  console.log(`  L6 vs L1 check: Δ=+${(bigGap.edge * 100).toFixed(1)}pp | L6 vs L3 check: Δ=+${(shuffleGap.edge * 100).toFixed(1)}pp | Max P95=${maxP95.toFixed(2)}ms`);
} else {
  console.log('PASS calibrate-levels (fast tactical mode)');
}
