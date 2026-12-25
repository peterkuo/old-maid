// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants — 100% KILLED required)
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const corePath = 'old-maid-core.js';
const aiPath = 'old-maid-ai.js';
const coreSrc = readFileSync(corePath, 'utf8');
const aiSrc = readFileSync(aiPath, 'utf8');

const mutants = [
  { name: 'M01: allow mismatched face pairing', file: corePath, find: 'if (faceOf(a) !== faceOf(b)) return false;', replace: '/* mutated */' },
  { name: 'M02: break sameColor check', file: corePath, find: "if (pairMode === 'sameColor') {", replace: "if (pairMode === 'NEVER') {" },
  { name: 'M03: corrupt drawDirection', file: corePath, find: "const step = state.rules.drawDirection === 'prev' ? -1 : 1;", replace: "const step = 1;" },
  { name: 'M04: leak mystery removedCard in visibleState', file: corePath, find: "const revealMystery = isFinished || state.rules.deckMode === 'oldMaid51';", replace: "const revealMystery = true;" },
  { name: 'M05: skip shuffle memory wipe', file: corePath, find: 'clearSlotKnowledgeForSeat(next, seat);', replace: '/* skip memory wipe */' },
  { name: 'M06: wrong card_club_q id', file: corePath, find: 'const CARD_CLUB_Q = 11;', replace: 'const CARD_CLUB_Q = 10;' },
  { name: 'M07: break non-zero-sum scoring', file: corePath, find: '4: [2, 1, 0, -3]', replace: '4: [2, 1, 0, -1]' },
  { name: 'M08: skip conservation dup check', file: corePath, find: "if (seen.has(c)) return { ok: false, reason: 'dup_hand_' + c };", replace: '/* skip */' },
  { name: 'M09: allow post-finish shuffle/draw', file: corePath, find: "if (state.phase !== 'playing') return { ok: false, error: 'not_playing' };", replace: "if (state.phase === 'never') return { ok: false, error: 'not_playing' };", replaceAll: true },
  { name: 'M10: break L6 proactive shuffle', file: aiPath, find: 'if (holdingJoker && hasNewArrival) return true;', replace: 'if (holdingJoker && hasNewArrival) return false;' },
  { name: 'M11: break L3-L6 known joker avoidance', file: aiPath, find: 'const nonKnownJoker = stats.filter(s => !(s.isKnown && s.pJoker >= 0.99));', replace: 'const nonKnownJoker = stats;' },
  { name: 'M12: break record header check', file: corePath, find: 'if (!lines[0] || !/^OLDMAID-RECORD\\s+v1$/i.test(lines[0].trim())) {', replace: 'if (false) {' }
];

let killed = 0;
const tmp = mkdtempSync(join(tmpdir(), 'omd-mut-'));
try {
  // Prepare clean sandbox copy of modules and test suites
  for (const f of ['poker-cards.js', 'old-maid-core.js', 'old-maid-ai.js']) {
    copyFileSync(f, join(tmp, f));
  }
  const testDir = join(tmp, 'tools');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(testDir, { recursive: true });
  for (const t of ['test-differential.mjs', 'test-properties.mjs', 'calibrate-levels.mjs']) {
    copyFileSync(join('tools', t), join(testDir, t));
  }

  for (const m of mutants) {
    const base = m.file === corePath ? coreSrc : aiSrc;
    assert.ok(base.includes(m.find), `Mutant anchor not found: ${m.name}`);
    const mutated = m.replaceAll ? base.replaceAll(m.find, m.replace) : base.replace(m.find, m.replace);
    writeFileSync(join(tmp, m.file), mutated, 'utf8');

    let survived = true;
    for (const suite of ['test-differential.mjs', 'test-properties.mjs', 'calibrate-levels.mjs']) {
      try {
        const args = suite === 'calibrate-levels.mjs' ? [join(testDir, suite), '--fast'] : [join(testDir, suite)];
        execFileSync(process.execPath, args, { cwd: tmp, stdio: 'pipe', timeout: 30000 });
      } catch {
        survived = false;
        break;
      }
    }
    // Restore original file before next mutant
    writeFileSync(join(tmp, m.file), base, 'utf8');
    if (!survived) killed++;
    else throw new Error(`MUTANT SURVIVED: ${m.name}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

assert.equal(killed, mutants.length);
console.log(`PASS mutation: ${killed}/${mutants.length} mutants KILLED (100%).`);
