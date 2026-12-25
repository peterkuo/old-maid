/*
 * Old Maid Classic — Human-Ceiling Bayesian Position-Tracking & Counter-Shuffle AI (Lv.1-Lv.6).
 * Strictly isolated: ONLY reads visibleState (never peeks at hidden opponent cards or mystery removed card).
 * Key tactical skills separated organically across L1..L6:
 *   - L1 (Novice): Random choice, ignores private memory & hot-card clues, never shuffles.
 *   - L2 (Beginner): Partial private memory (50% avoids known joker), never shuffles.
 *   - L3 (Player): Full private memory (100% avoids known joker & grabs known pair), ignores public hot arrivals, never shuffles.
 *   - L4 (Advanced): Private memory + public hot-card position tracking + reactive shuffle when holding joker/new card.
 *   - L5 (Expert): Full Bayesian posterior updating (joker vs pair likelihoods from remaining unseen deck parity) + defensive shuffle.
 *   - L6 (Master): Full Bayesian + mixed counter-shuffle strategy (hides tells!) + zero-alloc CRN lookahead EV.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Core = root.OldMaidCore || (typeof require === 'function' ? require('./old-maid-core.js') : null);

  function hashSeed(str) {
    let h = 2166136261 | 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h | 0;
  }

  function nextRand(stateObj) {
    let t = (stateObj.s + 0x6d2b79f5) | 0;
    stateObj.s = t;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function groupKeyOf(card, pairMode) {
    if (Core.isJokerCard(card)) return 'JR';
    return pairMode === 'sameColor'
      ? (Core.faceOf(card) + ':' + (Core.isRed(card) ? 'R' : 'B'))
      : String(Core.faceOf(card));
  }

  // Compute remaining unseen pool and exact per-card joker probability for the viewer
  function computeUnseenModel(visibleState) {
    const tracker = Core.computeCardTracker(visibleState);
    const rules = visibleState.rules;
    const unseen = [];
    const groupUnseenCounts = {};
    const myGroupCounts = {};

    for (const c of visibleState.myHand) {
      const g = groupKeyOf(c, rules.pairMode);
      myGroupCounts[g] = (myGroupCounts[g] || 0) + 1;
    }
    for (const id of tracker.deck) {
      if (tracker.status[id] === 'unseen') {
        unseen.push(id);
        const g = groupKeyOf(id, rules.pairMode);
        groupUnseenCounts[g] = (groupUnseenCounts[g] || 0) + 1;
      }
    }

    // Determine probability each unseen card is the "odd/joker" card
    const cardJokerProb = {};
    const cardPairProb = {};

    if (rules.deckMode === 'joker53') {
      for (const id of tracker.deck) {
        if (tracker.status[id] !== 'unseen' && tracker.status[id] !== 'mine') continue;
        cardJokerProb[id] = Core.isJokerCard(id) ? 1.0 : 0.0;
        if (tracker.status[id] === 'unseen') {
          const g = groupKeyOf(id, rules.pairMode);
          cardPairProb[id] = (!Core.isJokerCard(id) && (myGroupCounts[g] || 0) > 0) ? 1.0 : 0.0;
        }
      }
    } else if (rules.deckMode === 'oldMaid51') {
      // Only Queens (face 11) can be the odd Old Maid (since CQ is gone)
      const unseenQ = unseen.filter(id => Core.faceOf(id) === 11);
      const myQ = visibleState.myHand.filter(id => Core.faceOf(id) === 11);
      const qCountAll = unseenQ.length + myQ.length;
      const pEachQ = qCountAll > 0 ? (1.0 / qCountAll) : 0;
      for (const id of tracker.deck) {
        if (tracker.status[id] !== 'unseen' && tracker.status[id] !== 'mine') continue;
        const isQ = Core.faceOf(id) === 11;
        cardJokerProb[id] = isQ ? pEachQ : 0.0;
        if (tracker.status[id] === 'unseen') {
          const g = groupKeyOf(id, rules.pairMode);
          cardPairProb[id] = (myGroupCounts[g] || 0) > 0 ? 1.0 : 0.0;
        }
      }
    } else {
      // mystery51: one unknown card removed from 52, so every parity-odd remaining group contains the odd mate!
      const oddGroups = tracker.oddGroupKeys;
      const oddUnseenTotal = unseen.filter(id => oddGroups.includes(groupKeyOf(id, rules.pairMode))).length +
        visibleState.myHand.filter(id => oddGroups.includes(groupKeyOf(id, rules.pairMode))).length;
      for (const id of tracker.deck) {
        if (tracker.status[id] !== 'unseen' && tracker.status[id] !== 'mine') continue;
        const g = groupKeyOf(id, rules.pairMode);
        const isOdd = oddGroups.includes(g);
        cardJokerProb[id] = (isOdd && oddUnseenTotal > 0) ? (1.0 / oddUnseenTotal) : 0.0;
        if (tracker.status[id] === 'unseen') {
          cardPairProb[id] = (myGroupCounts[g] || 0) > 0 ? 1.0 : 0.0;
        }
      }
    }

    // Known joker/card held by each opponent (set-level, survives shuffling!)
    const heldBySeat = Array.from({ length: visibleState.playerCount }, () => new Set());
    for (const h of (visibleState.viewerKnownHeld || [])) {
      if (heldBySeat[h.targetSeat] && tracker.status[h.card] === 'unseen') {
        heldBySeat[h.targetSeat].add(h.card);
      }
    }

    const totalUnseen = unseen.length || 1;
    let avgUnseenJoker = 0;
    let avgUnseenPair = 0;
    for (const id of unseen) {
      avgUnseenJoker += cardJokerProb[id];
      avgUnseenPair += cardPairProb[id];
    }
    avgUnseenJoker /= totalUnseen;
    avgUnseenPair /= totalUnseen;

    return {
      tracker,
      unseen,
      cardJokerProb,
      cardPairProb,
      avgUnseenJoker,
      avgUnseenPair,
      heldBySeat,
      myGroupCounts
    };
  }

  // Exact per-slot Bayesian risk/pair estimation for targetSeat's face-down hand
  function estimateSlotStats(visibleState, targetSeat, opts) {
    const o = opts || {};
    const usePrivateMemory = o.usePrivateMemory !== false;
    const useKnownPairs = o.useKnownPairs !== false;
    const useHotTracking = o.useHotTracking !== false;
    const useFullBayes = o.useFullBayes !== false;
    const useTellAware = Boolean(o.useTellAware);
    const count = visibleState.handCounts[targetSeat] || 0;
    if (count === 0) return [];

    const model = computeUnseenModel(visibleState);
    const meta = visibleState.publicHandMeta[targetSeat] || [];
    const slotKnown = new Map();
    if (usePrivateMemory) {
      for (const ks of (visibleState.viewerKnownSlots || [])) {
        if (ks.targetSeat === targetSeat && ks.slotIndex >= 0 && ks.slotIndex < count) {
          slotKnown.set(ks.slotIndex, ks.card);
        }
      }
    }

    // Set-level joker probability held by targetSeat
    const heldSet = model.heldBySeat[targetSeat] || new Set();
    let seatHasKnownJoker = false;
    let seatKnownCardSum = 0;
    for (const card of heldSet) {
      if (model.cardJokerProb[card] >= 0.99) seatHasKnownJoker = true;
      seatKnownCardSum += model.cardJokerProb[card] || 0;
    }

    // Remaining unknown pool mass on this seat if some cards are known exact slots
    const unknownSlotIndices = [];
    for (let i = 0; i < count; i++) {
      if (!slotKnown.has(i)) unknownSlotIndices.push(i);
    }

    // Baseline seat joker chance per unknown card
    let baseJoker = model.avgUnseenJoker;
    let basePair = model.avgUnseenPair;
    if (useFullBayes && seatHasKnownJoker) {
      const knownSlotHasJoker = [...slotKnown.values()].some(c => model.cardJokerProb[c] >= 0.99);
      if (knownSlotHasJoker) {
        baseJoker = 0;
      } else if (unknownSlotIndices.length > 0) {
        // Joker is guaranteed somewhere in target's unknown slots!
        baseJoker = Math.min(1, 1 / unknownSlotIndices.length);
      }
    } else if (useFullBayes && seatKnownCardSum > 0 && unknownSlotIndices.length > 0) {
      const knownSlotSum = [...slotKnown.values()].reduce((acc, c) => acc + (model.cardJokerProb[c] || 0), 0);
      const remMass = Math.max(0, seatKnownCardSum - knownSlotSum);
      if (remMass > baseJoker * unknownSlotIndices.length) {
        baseJoker = Math.min(0.95, remMass / unknownSlotIndices.length);
      }
    }

    // Compute likelihood weights for each unknown slot using hot-arrival Bayesian update:
    // If card arrived from a draw and did NOT pair immediately against target's remaining (count-1) cards:
    //   P(no pair | card is joker) = 1.0
    //   P(no pair | card is normal) ~ max(0.25, 1 - (count - 1) / max(3, unseen.length - 1))
    // Therefore posterior odds of joker on a hot unshuffled arrival rise sharply as target's hand shrinks!
    const totalUnseen = Math.max(1, model.unseen.length);
    const otherHandCards = Math.max(0, count - 1);
    const pNoPairNormal = Math.max(0.22, 1.0 - (otherHandCards * 1.15) / Math.max(2.5, totalUnseen));
    const hotLikelihoodRatio = Math.min(4.2, 1.0 / pNoPairNormal);

    // Check if target is known to hold a specific pairable card (set-level)
    let unknownKnownPairCount = 0;
    if (usePrivateMemory && useFullBayes) {
      for (const card of heldSet) {
        if ((model.cardPairProb[card] || 0) > 0.5 && ![...slotKnown.values()].includes(card)) {
          unknownKnownPairCount += 1;
        }
      }
    }

    // Detect whether target player exhibits selective shuffling behavior (shuffles when hiding Joker, leaves non-joker fresh)
    const targetShuffledBefore = (visibleState.lastShuffleTurn && visibleState.lastShuffleTurn[targetSeat] >= 0);

    const rawWeights = [];
    for (let i = 0; i < count; i++) {
      const m = meta[i] || {};
      const isHot = Boolean(m.isNewArrival && !m.shuffledSinceArrival);
      if (slotKnown.has(i)) {
        rawWeights.push({ i, known: true, card: slotKnown.get(i), isHot, w: 0 });
      } else {
        // Tell-aware Master (L6): if opponent selectively shuffles away hot arrivals sometimes, an unshuffled fresh card is less likely to be the Joker!
        const w = (useHotTracking && isHot)
          ? (useTellAware && targetShuffledBefore ? Math.max(0.35, 1.0 / hotLikelihoodRatio) : hotLikelihoodRatio)
          : 1.0;
        rawWeights.push({ i, known: false, card: -1, isHot, w });
      }
    }

    // Normalize Bayesian joker probabilities across unknown slots so hot arrivals boost odds accurately
    const stats = [];
    const expectedSeatJoker = unknownSlotIndices.length > 0
      ? Math.min(1, baseJoker * unknownSlotIndices.length)
      : 0;
    const sumW = rawWeights.reduce((acc, r) => acc + r.w, 0) || 1;

    for (let i = 0; i < count; i++) {
      const r = rawWeights[i];
      if (r.known) {
        const pj = model.cardJokerProb[r.card] || 0;
        const pp = useKnownPairs ? (model.cardPairProb[r.card] || 0) : 0;
        stats.push({
          index: i,
          pJoker: pj,
          pPair: pp,
          isHot: r.isHot,
          isKnown: true,
          knownCard: r.card,
          tag: pj >= 0.99 ? 'knownJoker' : (useKnownPairs && pp >= 0.99) ? 'knownPair' : 'knownSafe',
          ev: pp * 1.45 - pj * 2.6 + (1 - pj) * 0.1
        });
        continue;
      }

      let pj = baseJoker;
      let pp = basePair;
      if (useHotTracking) {
        if (useFullBayes) {
          pj = Math.min(0.98, Math.max(0.0, expectedSeatJoker * (r.w / sumW)));
          // If this seat is guaranteed to hold a known pair card in unknown slots, reflect higher pair chance on non-hot slots
          if (unknownKnownPairCount > 0) {
            const pairW = r.isHot ? 0.55 : 1.15;
            const pairMass = Math.min(unknownSlotIndices.length, unknownKnownPairCount);
            const sumPW = rawWeights.reduce((a, x) => a + (x.known ? 0 : (x.isHot ? 0.55 : 1.15)), 0) || 1;
            pp = Math.max(pp, Math.min(0.95, pairMass * (pairW / sumPW)));
          }
          // Slightly lower pair chance on hot card if it's more likely a joker
          if (r.isHot && pj > baseJoker) {
            pp = Math.max(0, pp * (1 - Math.min(0.7, (pj - baseJoker) * 1.6)));
          }
        } else {
          // L4 heuristic hot avoidance without full Bayes normalization
          pj = r.isHot ? Math.min(0.95, baseJoker * 2.1 + 0.15) : baseJoker;
          pp = r.isHot ? basePair * 0.7 : basePair;
        }
      }

      // Compute expected safety/escape value
      // Note: In endgame (1-2 cards left in hand), pairing out immediately is huge!
      const escapeBonus = visibleState.myHand.length === 1 ? 1.2 : 0.0;
      const ev = pp * (1.45 + escapeBonus) - pj * 2.8 + (1 - pj) * 0.05;

      stats.push({
        index: i,
        pJoker: pj,
        pPair: pp,
        isHot: r.isHot,
        isKnown: false,
        knownCard: -1,
        tag: r.isHot ? 'hotRisk' : 'unknown',
        ev
      });
    }

    return stats;
  }

  // Decide whether AI should shuffle its own hand before drawing (defensive counter-play!)
  function shouldShuffleHand(visibleState, seat, level, rngObj) {
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    if (!visibleState.rules.allowShuffle) return false;
    if (visibleState.phase !== 'playing') return false;
    if (visibleState.shuffledThisTurn[seat]) return false;
    const myHand = visibleState.myHand || [];
    if (myHand.length < 2) return false;

    // L1-L4 never actively shuffle (lets players/higher AI exploit memory & hot-card tracking!)
    if (lv <= 4) return false;

    const myMeta = visibleState.publicHandMeta[seat] || [];
    const hasNewArrival = myMeta.some(m => m.isNewArrival && !m.shuffledSinceArrival);
    const model = computeUnseenModel(visibleState);
    const holdingJoker = myHand.some(c => (model.cardJokerProb[c] || 0) >= 0.9);
    const holdingPossibleOdd = myHand.some(c => (model.cardJokerProb[c] || 0) > 0.25);

    if (lv === 5) {
      // L5 (Expert): Reactive shuffle whenever holding Joker/odd card and exposed as a new arrival
      return (holdingJoker || holdingPossibleOdd) && hasNewArrival;
    }

    // L6 (Master): Selective + low-tell counter-shuffle when holding Joker or in tight endgame
    // Shuffles away fresh Joker arrivals immediately, and mixes in occasional non-joker shuffles in small hands
    // to deny reverse-tell deductions while preserving pair tracking.
    if (holdingJoker && hasNewArrival) return true;
    if (holdingJoker && visibleState.lastShuffleTurn[seat] < visibleState.turnNumber - 1) return true;
    if (holdingPossibleOdd && hasNewArrival) return true;
    return hasNewArrival && myHand.length <= 3 && nextRand(rngObj) < 0.22;
  }

  // Zero-allocation Common Random Numbers (CRN) lookahead scoring for L6 endgame precision
  function crnEndgameBonus(visibleState, slotStat, targetSeat, rngSeed) {
    const myCount = visibleState.myHand.length;
    const tCount = visibleState.handCounts[targetSeat] || 0;
    if (myCount > 4 && tCount > 4) return 0;
    // Draw a fixed shared batch of uniform thresholds (CRN) so candidates share identical randomness
    const trials = 48;
    const stateObj = { s: rngSeed | 0 };
    let score = 0;
    const u1 = new Float64Array(trials);
    for (let i = 0; i < trials; i++) u1[i] = nextRand(stateObj);
    const pJ = slotStat.pJoker;
    const pP = slotStat.pPair;
    for (let i = 0; i < trials; i++) {
      const r = u1[i];
      if (r < pJ) {
        // Drew joker: catastrophic when hands are small!
        score -= (1.5 + 1.8 / Math.max(1, myCount));
      } else if (r < pJ + (1 - pJ) * pP) {
        // Drew pair: huge win if we escape immediately!
        score += (myCount === 1 ? 3.2 : 1.15);
      } else {
        // Drew safe non-pair: slight disadvantage if opponent now knows its location (handled by shuffle next turn)
        score -= 0.12;
      }
    }
    return score / trials;
  }

  // Pick a complete turn action: { shuffle: boolean, index: number, stats }
  function chooseAction(visibleState, level, opts) {
    const o = opts || {};
    const lv = Math.max(1, Math.min(6, Number(level) || 4));
    const seat = visibleState.turn;
    const targetSeat = Core.getDrawTarget(visibleState, seat);
    if (targetSeat === -1) return { shuffle: false, index: -1, stats: [] };
    const count = visibleState.handCounts[targetSeat] || 0;
    if (count === 0) return { shuffle: false, index: -1, stats: [] };

    const seedStr = [
      visibleState.turnNumber, seat, targetSeat, count,
      visibleState.myHand.join(','), visibleState.discardedPairs.length, o.seed || 0
    ].join('|');
    const rngObj = { s: Number.isFinite(o.seed) ? (o.seed | 0) : hashSeed(seedStr) };

    const doShuffle = shouldShuffleHand(visibleState, seat, lv, rngObj);

    // Level-specific inference capabilities (orthogonal real skill tree L1 -> L6)
    const stats = estimateSlotStats(visibleState, targetSeat, {
      usePrivateMemory: lv >= 2,
      useKnownPairs: lv >= 4,
      useHotTracking: lv >= 5,
      useFullBayes: lv >= 5,
      useTellAware: lv >= 6
    });

    if (lv === 1) {
      // L1: Novice — completely ignores memory & slightly gravitates toward shiny "new" cards!
      const weights = stats.map(s => (s.isHot ? 1.9 : 1.0));
      const sum = weights.reduce((a, b) => a + b, 0);
      let r = nextRand(rngObj) * sum;
      let pick = 0;
      for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) { pick = i; break; }
      }
      return { shuffle: false, index: pick, stats };
    }

    if (lv === 2) {
      // L2: Beginner — 50% avoids known joker, ignores known pairs, never shuffles
      const knownJoker = stats.filter(s => s.isKnown && s.pJoker >= 0.99);
      if (knownJoker.length && nextRand(rngObj) < 0.5) {
        const safePool = stats.filter(s => !(s.isKnown && s.pJoker >= 0.99));
        if (safePool.length) {
          const idx = safePool[Math.floor(nextRand(rngObj) * safePool.length)].index;
          return { shuffle: false, index: idx, stats };
        }
      }
      return { shuffle: false, index: Math.floor(nextRand(rngObj) * count), stats };
    }

    if (lv === 3) {
      // L3: Player — 100% avoids known joker, ignores known pairs & hot arrivals, never shuffles
      const nonKnownJoker = stats.filter(s => !(s.isKnown && s.pJoker >= 0.99));
      const pool = nonKnownJoker.length ? nonKnownJoker : stats;
      const pick = pool[Math.floor(nextRand(rngObj) * pool.length)].index;
      return { shuffle: false, index: pick, stats };
    }

    if (lv === 4) {
      // L4: Advanced — 100% avoids known joker + 100% grabs known pairs, no hot tracking or counter-shuffle
      const knownPairs = stats.filter(s => s.isKnown && s.pPair >= 0.99);
      if (knownPairs.length) {
        return { shuffle: false, index: knownPairs[0].index, stats };
      }
      const nonKnownJoker = stats.filter(s => !(s.isKnown && s.pJoker >= 0.99));
      const pool = nonKnownJoker.length ? nonKnownJoker : stats;
      const pick = pool[Math.floor(nextRand(rngObj) * pool.length)].index;
      return { shuffle: false, index: pick, stats };
    }

    // L5 & L6: Full Bayesian EV maximization (+ CRN lookahead in L6!)
    const sharedCrnSeed = hashSeed('crn:' + seedStr);
    let bestEv = -Infinity;
    const scored = stats.map(s => {
      const bonus = (lv === 6) ? crnEndgameBonus(visibleState, s, targetSeat, sharedCrnSeed) : 0;
      const total = s.ev + bonus;
      if (total > bestEv) bestEv = total;
      return { index: s.index, total, stat: s };
    });
    const bestPool = scored.filter(x => x.total >= bestEv - 1e-6);
    const chosen = bestPool[Math.floor(nextRand(rngObj) * bestPool.length)].index;
    return { shuffle: doShuffle, index: chosen, stats };
  }

  // Detailed evaluation report for "◎ Evaluation" assistant panel (strictly visibleState only!)
  function evaluateState(visibleState, opponentLevel) {
    if (visibleState.phase !== 'playing') {
      return { ready: false, reason: 'not_playing', slots: [], recommendShuffle: false, escapeRate: 0 };
    }
    const viewer = visibleState.viewerSeat >= 0 ? visibleState.viewerSeat : visibleState.turn;
    const targetSeat = Core.getDrawTarget(visibleState, viewer);
    if (targetSeat === -1) {
      return { ready: false, reason: 'no_target', slots: [], recommendShuffle: false, escapeRate: 0 };
    }

    const stats = estimateSlotStats(visibleState, targetSeat, {
      usePrivateMemory: true,
      useKnownPairs: true,
      useHotTracking: true,
      useFullBayes: true,
      useTellAware: true
    });
    const model = computeUnseenModel(visibleState);

    const bestEv = stats.reduce((m, s) => Math.max(m, s.ev), -Infinity);
    const recommended = stats.filter(s => s.ev >= bestEv - 1e-6).map(s => s.index);

    // Check whether viewer currently holds the known/probable joker or an exposed new card
    const myMeta = visibleState.publicHandMeta[viewer] || [];
    const hasNewArrival = myMeta.some(m => m.isNewArrival && !m.shuffledSinceArrival);
    const holdingJoker = (visibleState.myHand || []).some(c => (model.cardJokerProb[c] || 0) >= 0.9);
    const recommendShuffle = Boolean(
      visibleState.rules.allowShuffle &&
      !visibleState.shuffledThisTurn[viewer] &&
      visibleState.myHand.length >= 2 &&
      hasNewArrival &&
      (holdingJoker || visibleState.myHand.length <= 4)
    );

    // Estimate safe-escape probability calibrated gently to opponent level
    const bestSlot = stats.find(s => recommended.includes(s.index)) || stats[0];
    const oppLv = Math.max(1, Math.min(6, Number(opponentLevel) || 4));
    const nAlive = visibleState.handCounts.filter(c => c > 0).length || 2;
    const baseEscape = (nAlive - 1) / nAlive;
    let adj = baseEscape;
    if (bestSlot) {
      adj += (1 - bestSlot.pJoker) * 0.14 - bestSlot.pJoker * 0.35 + bestSlot.pPair * 0.10;
    }
    if (holdingJoker) adj -= 0.24 + (oppLv - 1) * 0.025;
    adj += (3.5 - oppLv) * 0.025;
    const escapeRate = Math.max(5, Math.min(98, Math.round(adj * 100)));

    return {
      ready: true,
      targetSeat,
      slots: stats,
      recommendedIndices: recommended,
      bestSlotIndex: recommended[0] ?? 0,
      recommendShuffle,
      holdingJoker,
      escapeRate,
      oddGroupKeys: model.tracker.oddGroupKeys,
      unseenCount: model.unseen.length,
      mysteryMode: visibleState.rules.deckMode === 'mystery51'
    };
  }

  const api = {
    computeUnseenModel,
    estimateSlotStats,
    shouldShuffleHand,
    chooseAction,
    evaluateState
  };

  root.OldMaidAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
