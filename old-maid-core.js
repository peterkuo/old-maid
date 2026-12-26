/*
 * Old Maid Classic core game engine (2-4 players, zero external dependencies).
 * Card IDs follow shared PokerCards convention:
 *   0..51: suit = (id / 13) | 0 (0=C,1=D,2=H,3=S), face = id % 13 (0=A..12=K)
 *   53:    Big Red Joker (JR)
 * Supports:
 *   - deckMode: 'joker53' (default), 'oldMaid51' (remove CQ), 'mystery51' (hide 1 random card)
 *   - pairMode: 'any' (default), 'sameColor' (red+red / black+black)
 *   - drawDirection: 'prev' (default, draw from upstream), 'next' (draw from downstream)
 *   - allowShuffle: boolean (hand shuffle counter-play against position tracking)
 *   - playerCount: 2 | 3 | 4 (default 4)
 * Also exports strict visibleState isolation, OLDMAID-RECORD v1 I/O, and 10 curated puzzles.
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const Cards = root.PokerCards || (typeof require === 'function' ? require('./poker-cards.js') : null);
  const CARD_JOKER = Cards ? Cards.CARD_BIG_JOKER : 53;
  const CARD_CLUB_Q = 11; // suit 0 (C) * 13 + face 11 (Q)

  const DEFAULT_RULES = {
    playerCount: 4,
    deckMode: 'joker53',
    pairMode: 'any',
    drawDirection: 'prev',
    allowShuffle: true
  };

  const RULE_PRESETS = {
    asia: { deckMode: 'joker53', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
    western: { deckMode: 'oldMaid51', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
    mystery: { deckMode: 'mystery51', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
    sameColor: { deckMode: 'joker53', pairMode: 'sameColor', drawDirection: 'prev', allowShuffle: true }
  };

  const SCORING_TABLE = {
    2: [1, -1],
    3: [2, 0, -2],
    4: [2, 1, 0, -3]
  };

  function noNegZero(n) {
    return n === 0 ? 0 : n;
  }

  function suitOf(id) {
    return id === CARD_JOKER ? -1 : ((id / 13) | 0);
  }

  function faceOf(id) {
    return id === CARD_JOKER ? 14 : (id % 13);
  }

  function isRed(id) {
    const s = suitOf(id);
    return s === 1 || s === 2;
  }

  function isJokerCard(id) {
    return id === CARD_JOKER;
  }

  function cardLabel(id) {
    if (id === CARD_JOKER) return '♛JR';
    if (Cards) return Cards.cardLabel(id);
    return String(id);
  }

  function cardCode(id) {
    if (id === CARD_JOKER) return 'JR';
    if (Cards) return Cards.cardCode(id);
    return String(id);
  }

  function parseCard(str) {
    if (typeof str !== 'string') return -1;
    const raw = str.trim().toUpperCase();
    if (raw === 'JR' || raw === '♛JR' || raw === 'JOKER') return CARD_JOKER;
    return Cards ? Cards.parseCard(str) : -1;
  }

  function normalizeRules(raw) {
    const r = Object.assign({}, DEFAULT_RULES, raw || {});
    const pc = Number(r.playerCount);
    r.playerCount = (pc === 2 || pc === 3 || pc === 4) ? pc : 4;
    if (!['joker53', 'oldMaid51', 'mystery51'].includes(r.deckMode)) r.deckMode = 'joker53';
    if (!['any', 'sameColor'].includes(r.pairMode)) r.pairMode = 'any';
    if (!['prev', 'next'].includes(r.drawDirection)) r.drawDirection = 'prev';
    r.allowShuffle = Boolean(r.allowShuffle);
    return r;
  }

  function detectPreset(rules) {
    const r = normalizeRules(rules);
    for (const [name, p] of Object.entries(RULE_PRESETS)) {
      if (r.deckMode === p.deckMode && r.pairMode === p.pairMode &&
          r.drawDirection === p.drawDirection && r.allowShuffle === p.allowShuffle) {
        return name;
      }
    }
    return 'custom';
  }

  function totalDeckSize(rules) {
    const r = normalizeRules(rules);
    return r.deckMode === 'joker53' ? 53 : 52;
  }

  function activeDeckCards(rules) {
    const r = normalizeRules(rules);
    const out = [];
    for (let i = 0; i < 52; i++) {
      if (r.deckMode === 'oldMaid51' && i === CARD_CLUB_Q) continue;
      out.push(i);
    }
    if (r.deckMode === 'joker53') out.push(CARD_JOKER);
    return out;
  }

  function getDeckCardMapping(rules, removedCard) {
    const r = normalizeRules(rules);
    if (r.deckMode === 'joker53') {
      const cards = [];
      for (let i = 0; i < 52; i++) cards.push(i);
      cards.push(CARD_JOKER);
      return { deckSize: 53, cards, removedSlot: -1 };
    }
    if (r.deckMode === 'oldMaid51') {
      const cards = [];
      for (let i = 0; i < 52; i++) {
        if (i !== CARD_CLUB_Q) cards.push(i);
      }
      return { deckSize: 51, cards, removedSlot: -1 };
    }
    // mystery51 encrypts all 52 standard cards; slot 51 stays unrevealed until post-round verify
    const cards = [];
    for (let i = 0; i < 52; i++) cards.push(i);
    return { deckSize: 52, cards, removedSlot: 51, hintRemoved: removedCard };
  }

  function canPair(a, b, pairMode) {
    if (a < 0 || b < 0 || a === b) return false;
    if (isJokerCard(a) || isJokerCard(b)) return false;
    if (faceOf(a) !== faceOf(b)) return false;
    if (pairMode === 'sameColor') {
      return isRed(a) === isRed(b);
    }
    return true;
  }

  function findMatchIndex(hand, card, pairMode) {
    for (let i = 0; i < hand.length; i++) {
      if (canPair(hand[i], card, pairMode)) return i;
    }
    return -1;
  }

  // Deterministic pair stripping: removes all valid pairs from a hand, returns { remaining, pairs }
  function stripPairs(hand, pairMode) {
    const pool = hand.slice();
    const pairs = [];
    const remaining = [];
    const used = new Uint8Array(pool.length);
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      let match = -1;
      for (let j = i + 1; j < pool.length; j++) {
        if (used[j]) continue;
        if (canPair(pool[i], pool[j], pairMode)) {
          match = j;
          break;
        }
      }
      if (match !== -1) {
        used[i] = 1;
        used[match] = 1;
        pairs.push([pool[i], pool[jOr(match)]]);
      } else {
        remaining.push(pool[i]);
      }
    }
    return { remaining, pairs };
  }

  function jOr(x) { return x; }

  // Deterministic Mulberry32 PRNG (seeded, serializable)
  function nextRng(rngState) {
    let t = (rngState + 0x6d2b79f5) | 0;
    const nextState = t;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return { value, state: nextState };
  }

  function shuffleWithRng(arr, rngState) {
    const out = arr.slice();
    let s = rngState | 0;
    for (let i = out.length - 1; i > 0; i--) {
      const r = nextRng(s);
      s = r.state;
      const j = Math.floor(r.value * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return { arr: out, rngState: s };
  }

  function makeMeta() {
    return {
      drawnTurn: null,
      drawnFrom: null,
      isNewArrival: false,
      shuffledSinceArrival: false
    };
  }

  function cloneState(state) {
    return {
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      playerCount: state.playerCount,
      turn: state.turn,
      turnNumber: state.turnNumber,
      startingSeat: state.startingSeat,
      removedCard: state.removedCard,
      hands: state.hands.map(h => h.slice()),
      handMeta: state.handMeta.map(row => row.map(m => Object.assign({}, m))),
      discardedPairs: state.discardedPairs.map(d => ({
        cards: [d.cards[0], d.cards[1]],
        seat: d.seat,
        turn: d.turn,
        opening: Boolean(d.opening)
      })),
      finishOrder: state.finishOrder.slice(),
      loserSeat: state.loserSeat,
      roundDeltas: state.roundDeltas.slice(),
      knownSlots: state.knownSlots.map(map => map.map(entry => Object.assign({}, entry))),
      knownHeld: state.knownHeld.map(list => list.map(entry => Object.assign({}, entry))),
      shuffledThisTurn: state.shuffledThisTurn.slice(),
      lastShuffleTurn: state.lastShuffleTurn.slice(),
      openingHands: state.openingHands.map(h => h.slice()),
      openingDiscards: state.openingDiscards.map(d => ({
        cards: [d.cards[0], d.cards[1]],
        seat: d.seat,
        turn: 0,
        opening: true
      })),
      initialMatchScores: state.initialMatchScores.slice(),
      moveLog: state.moveLog.map(m => Object.assign({}, m)),
      lastAction: state.lastAction ? Object.assign({}, state.lastAction, {
        pair: state.lastAction.pair ? state.lastAction.pair.slice() : null
      }) : null,
      rngState: state.rngState,
      seed: state.seed,
      puzzleId: state.puzzleId || null,
      cryptoProof: state.cryptoProof || null,
      seq: Number.isInteger(state.seq) ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0,
      processedReqIds: Array.isArray(state.processedReqIds) ? state.processedReqIds.slice() : []
    };
  }

  function activeSeats(state) {
    const out = [];
    for (let s = 0; s < state.playerCount; s++) {
      if (state.hands[s].length > 0) out.push(s);
    }
    return out;
  }

  function getDrawTarget(state, drawerSeat) {
    const pc = state.playerCount;
    const step = state.rules.drawDirection === 'prev' ? -1 : 1;
    for (let k = 1; k < pc; k++) {
      const cand = (drawerSeat + k * step + pc * 2) % pc;
      const len = Array.isArray(state.handCounts)
        ? state.handCounts[cand]
        : (state.hands && state.hands[cand] ? state.hands[cand].length : 0);
      if (cand !== drawerSeat && len > 0) return cand;
    }
    return -1;
  }

  function nextActiveSeat(state, fromSeat) {
    const pc = state.playerCount;
    for (let k = 1; k <= pc; k++) {
      const cand = (fromSeat + k) % pc;
      if (state.hands[cand].length > 0) return cand;
    }
    return -1;
  }

  function computeRoundDeltas(playerCount, finishOrder, loserSeat) {
    const deltas = new Array(playerCount).fill(0);
    const table = SCORING_TABLE[playerCount] || SCORING_TABLE[4];
    for (let i = 0; i < finishOrder.length; i++) {
      deltas[finishOrder[i]] = noNegZero(table[i] !== undefined ? table[i] : 0);
    }
    if (loserSeat >= 0 && loserSeat < playerCount) {
      deltas[loserSeat] = noNegZero(table[playerCount - 1]);
    }
    return deltas;
  }

  function sortHandByRank(hand) {
    return hand.slice().sort((a, b) => {
      if (isJokerCard(a) !== isJokerCard(b)) return isJokerCard(a) ? 1 : -1;
      const df = faceOf(a) - faceOf(b);
      return df !== 0 ? df : suitOf(a) - suitOf(b);
    });
  }

  function sortHandBySuit(hand) {
    return hand.slice().sort((a, b) => {
      if (isJokerCard(a) !== isJokerCard(b)) return isJokerCard(a) ? 1 : -1;
      const ds = suitOf(a) - suitOf(b);
      return ds !== 0 ? ds : faceOf(a) - faceOf(b);
    });
  }

  function buildInitialState(rawRules, opts) {
    const o = opts || {};
    const rules = normalizeRules(rawRules);
    const pc = rules.playerCount;
    const baseSeed = Number.isFinite(o.seed) ? (o.seed | 0) : ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) | 0);
    let rngState = baseSeed;

    let hands = [];
    let removedCard = null;
    let openingHands = [];
    let openingDiscards = [];
    let startingSeat = Number.isInteger(o.startingSeat) ? ((o.startingSeat % pc) + pc) % pc : 0;

    if (Array.isArray(o.presetHands) && o.presetHands.length === pc) {
      removedCard = o.removedCard !== undefined ? o.removedCard : (rules.deckMode === 'oldMaid51' ? CARD_CLUB_Q : null);
      openingHands = o.presetHands.map(h => h.slice());
      hands = openingHands.map(h => h.slice());
      if (o.openingDiscard !== false) {
        openingDiscards = [];
        for (let s = 0; s < pc; s++) {
          const stripped = stripPairs(sortHandByRank(hands[s]), rules.pairMode);
          hands[s] = stripped.remaining;
          for (const p of stripped.pairs) {
            openingDiscards.push({ cards: [p[0], p[1]], seat: s, turn: 0, opening: true });
          }
        }
      }
      if (Array.isArray(o.presetDiscards)) {
        for (const p of o.presetDiscards) {
          openingDiscards.push({ cards: [p[0], p[1]], seat: p.seat ?? -1, turn: 0, opening: true });
        }
      }
    } else {
      // Retry deal if opening pair stripping accidentally finishes the game immediately
      for (let attempt = 0; attempt < 60; attempt++) {
        let deck;
        if (rules.deckMode === 'mystery51') {
          const std = [];
          for (let i = 0; i < 52; i++) std.push(i);
          const sh = shuffleWithRng(std, rngState);
          rngState = sh.rngState;
          removedCard = sh.arr.pop();
          deck = sh.arr;
        } else {
          removedCard = rules.deckMode === 'oldMaid51' ? CARD_CLUB_Q : null;
          const sh = shuffleWithRng(activeDeckCards(rules), rngState);
          rngState = sh.rngState;
          deck = sh.arr;
        }

        const dealt = Array.from({ length: pc }, () => []);
        const start = startingSeat % pc;
        for (let i = 0; i < deck.length; i++) {
          dealt[(start + i) % pc].push(deck[i]);
        }
        const strippedHands = [];
        const discs = [];
        let activeCount = 0;
        for (let s = 0; s < pc; s++) {
          const st = stripPairs(sortHandByRank(dealt[s]), rules.pairMode);
          strippedHands.push(st.remaining);
          if (st.remaining.length > 0) activeCount++;
          for (const p of st.pairs) {
            discs.push({ cards: [p[0], p[1]], seat: s, turn: 0, opening: true });
          }
        }
        if (activeCount >= 2 || attempt === 59) {
          openingHands = dealt.map(h => h.slice());
          hands = strippedHands;
          openingDiscards = discs;
          break;
        }
      }
    }

    const handMeta = hands.map(h => h.map(() => makeMeta()));
    const finishOrder = [];
    for (let s = 0; s < pc; s++) {
      if (hands[s].length === 0) finishOrder.push(s);
    }

    // Ensure starting turn belongs to an active player
    let turn = startingSeat;
    if (hands[turn].length === 0) {
      for (let k = 1; k <= pc; k++) {
        const c = (startingSeat + k) % pc;
        if (hands[c].length > 0) { turn = c; break; }
      }
    }

    const activeNow = [];
    for (let s = 0; s < pc; s++) if (hands[s].length > 0) activeNow.push(s);
    const phase = activeNow.length <= 1 ? 'finished' : 'playing';
    const loserSeat = phase === 'finished' ? (activeNow.length === 1 ? activeNow[0] : -1) : -1;
    const roundDeltas = phase === 'finished' ? computeRoundDeltas(pc, finishOrder, loserSeat) : new Array(pc).fill(0);
    if (phase === 'finished') turn = -1;

    const initialMatchScores = Array.isArray(o.initialMatchScores) && o.initialMatchScores.length === pc
      ? o.initialMatchScores.map(n => {
          if (typeof n === 'boolean' || n === null || n === '') return 0;
          const v = Number(n);
          return Number.isFinite(v) ? noNegZero(Math.trunc(v)) : 0;
        })
      : new Array(pc).fill(0);

    const state = {
      rules,
      phase,
      playerCount: pc,
      turn,
      turnNumber: 0,
      startingSeat,
      removedCard,
      hands,
      handMeta,
      discardedPairs: openingDiscards.map(d => ({
        cards: [d.cards[0], d.cards[1]],
        seat: d.seat,
        turn: 0,
        opening: true
      })),
      finishOrder,
      loserSeat,
      roundDeltas,
      knownSlots: Array.from({ length: pc }, () => []), // knownSlots[observer] = [{ targetSeat, slotIndex, card }]
      knownHeld: Array.from({ length: pc }, () => []),  // knownHeld[observer]  = [{ targetSeat, card }]
      shuffledThisTurn: new Array(pc).fill(false),
      lastShuffleTurn: new Array(pc).fill(-1),
      openingHands,
      openingDiscards,
      initialMatchScores,
      moveLog: [],
      lastAction: null,
      rngState,
      seed: baseSeed,
      puzzleId: o.puzzleId || null,
      cryptoProof: null,
      seq: 0,
      controllerEpoch: 0,
      processedReqIds: []
    };

    // Optional puzzle-supplied private memories and hot-card flags
    if (Array.isArray(o.presetHotMeta)) {
      for (const hm of o.presetHotMeta) {
        if (state.handMeta[hm.seat]?.[hm.index]) {
          state.handMeta[hm.seat][hm.index] = {
            drawnTurn: hm.drawnTurn ?? 1,
            drawnFrom: hm.drawnFrom ?? -1,
            isNewArrival: Boolean(hm.isNewArrival),
            shuffledSinceArrival: Boolean(hm.shuffledSinceArrival)
          };
        }
      }
    }
    if (Array.isArray(o.presetKnownSlots)) {
      for (const ks of o.presetKnownSlots) {
        if (state.knownSlots[ks.observer]) {
          state.knownSlots[ks.observer].push({
            targetSeat: ks.targetSeat,
            slotIndex: ks.slotIndex,
            card: ks.card
          });
          state.knownHeld[ks.observer].push({
            targetSeat: ks.targetSeat,
            card: ks.card
          });
        }
      }
    }

    return state;
  }

  function removeKnownCardFromSeat(state, targetSeat, card) {
    for (let obs = 0; obs < state.playerCount; obs++) {
      state.knownSlots[obs] = state.knownSlots[obs].filter(
        e => !(e.targetSeat === targetSeat && e.card === card)
      );
      state.knownHeld[obs] = state.knownHeld[obs].filter(
        e => !(e.targetSeat === targetSeat && e.card === card)
      );
    }
  }

  function shiftKnownSlotsAfterRemoval(state, targetSeat, removedIndex) {
    for (let obs = 0; obs < state.playerCount; obs++) {
      const next = [];
      for (const e of state.knownSlots[obs]) {
        if (e.targetSeat !== targetSeat) {
          next.push(e);
        } else if (e.slotIndex < removedIndex) {
          next.push(e);
        } else if (e.slotIndex > removedIndex) {
          next.push({ targetSeat: e.targetSeat, slotIndex: e.slotIndex - 1, card: e.card });
        }
        // entry at removedIndex is dropped
      }
      state.knownSlots[obs] = next;
    }
  }

  function clearSlotKnowledgeForSeat(state, seat) {
    for (let obs = 0; obs < state.playerCount; obs++) {
      state.knownSlots[obs] = state.knownSlots[obs].filter(e => e.targetSeat !== seat);
    }
  }

  function shuffleHand(state, seat, customPerm) {
    if (state.phase !== 'playing') return { ok: false, error: 'not_playing' };
    if (!state.rules.allowShuffle) return { ok: false, error: 'shuffle_disabled' };
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.playerCount) return { ok: false, error: 'invalid_seat' };
    const hand = state.hands[seat];
    if (hand.length < 2) return { ok: false, error: 'too_few_cards' };
    if (state.shuffledThisTurn[seat]) return { ok: false, error: 'already_shuffled' };

    const next = cloneState(state);
    let perm;
    if (Array.isArray(customPerm) && customPerm.length === hand.length) {
      const seen = new Set(customPerm);
      if (seen.size !== hand.length || customPerm.some(i => !Number.isInteger(i) || i < 0 || i >= hand.length)) {
        return { ok: false, error: 'invalid_perm' };
      }
      perm = customPerm.slice();
    } else {
      const idx = hand.map((_, i) => i);
      const sh = shuffleWithRng(idx, next.rngState);
      next.rngState = sh.rngState;
      perm = sh.arr;
      // Guarantee visible position change when length >= 2
      if (perm.every((v, i) => v === i)) {
        const tmp = perm[0];
        perm[0] = perm[1];
        perm[1] = tmp;
      }
    }

    const oldHand = next.hands[seat];
    const oldMeta = next.handMeta[seat];
    next.hands[seat] = perm.map(i => oldHand[i]);
    next.handMeta[seat] = perm.map(i => ({
      drawnTurn: oldMeta[i].drawnTurn,
      drawnFrom: oldMeta[i].drawnFrom,
      isNewArrival: false,
      shuffledSinceArrival: true
    }));
    clearSlotKnowledgeForSeat(next, seat);
    next.shuffledThisTurn[seat] = true;
    next.lastShuffleTurn[seat] = next.turnNumber;
    next.moveLog.push({
      type: 'shuffle',
      seat,
      perm: perm.slice(),
      turn: next.turnNumber
    });
    next.lastAction = {
      type: 'shuffle',
      seat,
      target: -1,
      cardIndex: -1,
      paired: false,
      pair: null,
      turn: next.turnNumber
    };
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;
    return { ok: true, state: next, perm };
  }

  function reorderHand(state, seat, newCardsOrder) {
    if (state.phase !== 'playing') return { ok: false, error: 'not_playing' };
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.playerCount) return { ok: false, error: 'invalid_seat' };
    const hand = state.hands[seat];
    if (!Array.isArray(newCardsOrder) || newCardsOrder.length !== hand.length) {
      return { ok: false, error: 'invalid_order' };
    }
    const perm = [];
    const used = new Set();
    for (const c of newCardsOrder) {
      const idx = hand.indexOf(c);
      if (idx === -1 || used.has(idx)) return { ok: false, error: 'invalid_order' };
      used.add(idx);
      perm.push(idx);
    }
    // Reordering only rearranges the player's local view; remap opponent slot knowledge
    // so Sort can NEVER bypass allowShuffle=false or erase opponent slot memory.
    const next = cloneState(state);
    const oldMeta = next.handMeta[seat];
    next.hands[seat] = newCardsOrder.slice();
    next.handMeta[seat] = perm.map(i => Object.assign({}, oldMeta[i]));
    const invPerm = new Array(perm.length);
    for (let newIdx = 0; newIdx < perm.length; newIdx++) invPerm[perm[newIdx]] = newIdx;
    for (let obs = 0; obs < next.playerCount; obs++) {
      next.knownSlots[obs] = next.knownSlots[obs].map(e => {
        if (e.targetSeat !== seat) return e;
        const mapped = invPerm[e.slotIndex];
        return mapped !== undefined ? { targetSeat: e.targetSeat, slotIndex: mapped, card: e.card } : e;
      });
    }
    next.moveLog.push({ type: 'shuffle', seat, perm: perm.slice(), turn: next.turnNumber, sort: true });
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;
    return { ok: true, state: next, perm };
  }

  function drawCard(state, drawerSeat, targetIndex) {
    if (state.phase !== 'playing') return { ok: false, error: 'not_playing' };
    if (drawerSeat !== state.turn) return { ok: false, error: 'not_your_turn' };
    const targetSeat = getDrawTarget(state, drawerSeat);
    if (targetSeat === -1) return { ok: false, error: 'no_target' };
    const targetHand = state.hands[targetSeat];
    if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= targetHand.length) {
      return { ok: false, error: 'invalid_index' };
    }

    const next = cloneState(state);
    next.turnNumber += 1;
    const card = next.hands[targetSeat][targetIndex];

    // Remove card from target
    next.hands[targetSeat].splice(targetIndex, 1);
    next.handMeta[targetSeat].splice(targetIndex, 1);
    shiftKnownSlotsAfterRemoval(next, targetSeat, targetIndex);
    removeKnownCardFromSeat(next, targetSeat, card);

    let targetEscaped = false;
    if (next.hands[targetSeat].length === 0 && !next.finishOrder.includes(targetSeat)) {
      next.finishOrder.push(targetSeat);
      targetEscaped = true;
    }

    // Attempt immediate pair discard in drawer's hand
    const partnerIdx = findMatchIndex(next.hands[drawerSeat], card, next.rules.pairMode);
    let paired = false;
    let pairCards = null;
    let drawerEscaped = false;

    if (partnerIdx !== -1) {
      const partner = next.hands[drawerSeat][partnerIdx];
      next.hands[drawerSeat].splice(partnerIdx, 1);
      next.handMeta[drawerSeat].splice(partnerIdx, 1);
      shiftKnownSlotsAfterRemoval(next, drawerSeat, partnerIdx);
      removeKnownCardFromSeat(next, drawerSeat, partner);
      paired = true;
      pairCards = [partner, card];
      next.discardedPairs.push({
        cards: [partner, card],
        seat: drawerSeat,
        turn: next.turnNumber,
        opening: false
      });
      if (next.hands[drawerSeat].length === 0 && !next.finishOrder.includes(drawerSeat)) {
        next.finishOrder.push(drawerSeat);
        drawerEscaped = true;
      }
    } else {
      const insertIdx = next.hands[drawerSeat].length;
      next.hands[drawerSeat].push(card);
      next.handMeta[drawerSeat].push({
        drawnTurn: next.turnNumber,
        drawnFrom: targetSeat,
        isNewArrival: true,
        shuffledSinceArrival: false
      });
      // Target privately knows exactly what card went to drawer's new slot
      next.knownSlots[targetSeat].push({
        targetSeat: drawerSeat,
        slotIndex: insertIdx,
        card
      });
      next.knownHeld[targetSeat].push({
        targetSeat: drawerSeat,
        card
      });
    }

    next.shuffledThisTurn[drawerSeat] = false;

    next.moveLog.push({
      type: 'draw',
      seat: drawerSeat,
      target: targetSeat,
      index: targetIndex,
      card,
      paired,
      pair: pairCards ? [pairCards[0], pairCards[1]] : null,
      targetEscaped,
      drawerEscaped,
      turn: next.turnNumber
    });

    next.lastAction = {
      type: 'draw',
      seat: drawerSeat,
      target: targetSeat,
      cardIndex: targetIndex,
      paired,
      pair: pairCards ? [pairCards[0], pairCards[1]] : null,
      targetEscaped,
      drawerEscaped,
      turn: next.turnNumber
    };

    const stillActive = activeSeats(next);
    if (stillActive.length <= 1) {
      next.phase = 'finished';
      next.loserSeat = stillActive.length === 1 ? stillActive[0] : -1;
      next.roundDeltas = computeRoundDeltas(next.playerCount, next.finishOrder, next.loserSeat);
      next.turn = -1;
    } else {
      next.turn = nextActiveSeat(next, drawerSeat);
      next.shuffledThisTurn[next.turn] = false;
    }
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;

    return { ok: true, state: next, card, paired, pair: pairCards, targetSeat, targetEscaped, drawerEscaped };
  }

  const MAX_PROCESSED_REQ_IDS = 128;

  function bumpControllerEpoch(state) {
    const next = cloneState(state);
    next.controllerEpoch = (Number.isInteger(next.controllerEpoch) ? next.controllerEpoch : 0) + 1;
    next.seq = (Number.isInteger(next.seq) ? next.seq : 0) + 1;
    return next;
  }

  // Unified authoritative action wrapper: checks reqId idempotency, stale seq, and controllerEpoch
  // BEFORE checking terminal phase (KNOWN_BUGS #15).
  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') {
      return { ok: false, error: 'invalid_action', state };
    }
    const reqIds = Array.isArray(state.processedReqIds) ? state.processedReqIds : [];
    const curSeq = Number.isInteger(state.seq) ? state.seq : 0;
    const curEpoch = Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0;

    if (typeof action.reqId === 'string' && action.reqId && reqIds.includes(action.reqId)) {
      return { ok: true, ignored: 'duplicate_reqId', state };
    }
    if (typeof action.seq === 'number' && Number.isFinite(action.seq) && action.seq < curSeq) {
      return { ok: true, ignored: 'stale_seq', state };
    }
    if (Number.isInteger(action.controllerEpoch) && action.controllerEpoch < curEpoch) {
      return { ok: true, ignored: 'stale_epoch', state };
    }
    if (state.phase !== 'playing') {
      return { ok: false, error: 'not_playing', state };
    }

    let res;
    if (action.type === 'draw') {
      res = drawCard(state, action.seat, action.index);
    } else if (action.type === 'shuffle') {
      res = shuffleHand(state, action.seat, action.perm);
    } else if (action.type === 'reorder') {
      res = reorderHand(state, action.seat, action.order);
    } else {
      return { ok: false, error: 'unknown_action', state };
    }
    if (!res.ok) return Object.assign({}, res, { state });

    if (typeof action.reqId === 'string' && action.reqId) {
      res.state.processedReqIds.push(action.reqId);
      if (res.state.processedReqIds.length > MAX_PROCESSED_REQ_IDS) {
        res.state.processedReqIds = res.state.processedReqIds.slice(-MAX_PROCESSED_REQ_IDS);
      }
    }
    return res;
  }

  function verifyConservation(state) {
    const expected = totalDeckSize(state.rules);
    const seen = new Set();
    let count = 0;

    if (state.removedCard !== null) {
      if (seen.has(state.removedCard)) return { ok: false, reason: 'dup_removed' };
      seen.add(state.removedCard);
      count += 1;
    }
    for (let s = 0; s < state.playerCount; s++) {
      for (const c of state.hands[s]) {
        if (seen.has(c)) return { ok: false, reason: 'dup_hand_' + c };
        seen.add(c);
        count += 1;
      }
    }
    for (const d of state.discardedPairs) {
      for (const c of d.cards) {
        if (seen.has(c)) return { ok: false, reason: 'dup_discard_' + c };
        seen.add(c);
        count += 1;
      }
      if (!canPair(d.cards[0], d.cards[1], state.rules.pairMode)) {
        return { ok: false, reason: 'illegal_pair' };
      }
    }
    if (count !== expected) return { ok: false, reason: 'count_' + count + '_vs_' + expected };
    if (state.rules.deckMode === 'oldMaid51' && state.removedCard !== CARD_CLUB_Q) {
      return { ok: false, reason: 'bad_removed_cq' };
    }
    return { ok: true, count };
  }

  // Strictly isolated perspective for AI & Online Spectators (viewerSeat = -1 for spectator)
  function getVisibleState(state, viewerSeat) {
    const isSpectator = !Number.isInteger(viewerSeat) || viewerSeat < 0 || viewerSeat >= state.playerCount;
    const isFinished = state.phase === 'finished';
    const revealMystery = isFinished || state.rules.deckMode === 'oldMaid51';
    return {
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      playerCount: state.playerCount,
      turn: state.turn,
      turnNumber: state.turnNumber,
      viewerSeat,
      targetSeat: state.phase === 'playing' ? getDrawTarget(state, state.turn) : -1,
      myHand: isSpectator ? [] : state.hands[viewerSeat].slice(),
      handCounts: state.hands.map(h => h.length),
      publicHandMeta: state.handMeta.map(row => row.map(m => ({
        drawnTurn: m.drawnTurn,
        drawnFrom: m.drawnFrom,
        isNewArrival: m.isNewArrival,
        shuffledSinceArrival: m.shuffledSinceArrival
      }))),
      discardedPairs: state.discardedPairs.map(d => ({
        cards: [d.cards[0], d.cards[1]],
        seat: d.seat,
        turn: d.turn,
        opening: Boolean(d.opening)
      })),
      removedCard: revealMystery ? state.removedCard : null,
      finishOrder: state.finishOrder.slice(),
      loserSeat: isFinished ? state.loserSeat : -1,
      roundDeltas: isFinished ? state.roundDeltas.slice() : new Array(state.playerCount).fill(0),
      shuffledThisTurn: state.shuffledThisTurn.slice(),
      lastShuffleTurn: state.lastShuffleTurn.slice(),
      viewerKnownSlots: isSpectator ? [] : state.knownSlots[viewerSeat].map(e => Object.assign({}, e)),
      viewerKnownHeld: isSpectator ? [] : state.knownHeld[viewerSeat].map(e => Object.assign({}, e)),
      lastAction: state.lastAction ? Object.assign({}, state.lastAction, {
        pair: state.lastAction.pair ? state.lastAction.pair.slice() : null
      }) : null
    };
  }

  // Canonical remote/player state sanitizer (single source of truth for P2P & QA isolation).
  // Self-contained: never depends on external globals like MentalPoker (KNOWN_BUGS #13, #19).
  function sanitizeStateForPlayer(fullState, viewerSeat) {
    const isSpectator = !Number.isInteger(viewerSeat) || viewerSeat < 0 || viewerSeat >= fullState.playerCount;
    const copy = cloneState(fullState);
    const isFinished = fullState.phase === 'finished';
    copy.handCounts = fullState.hands.map(h => (Array.isArray(h) ? h.length : 0));
    copy.seed = 0;
    copy.rngState = 0;
    if (!isFinished) {
      copy.hands = fullState.hands.map((h, s) => (!isSpectator && s === viewerSeat ? h.slice() : h.map(() => -1)));
      if (fullState.rules.deckMode === 'mystery51') copy.removedCard = null;
      copy.openingHands = fullState.openingHands.map(h => h.map(() => -1));
      copy.moveLog = fullState.moveLog.map(m => {
        if (!m || typeof m !== 'object') return m;
        if (m.type === 'draw' && !m.paired) {
          const canSeeCard = !isSpectator && (m.seat === viewerSeat || m.target === viewerSeat);
          return Object.assign({}, m, { card: canSeeCard ? m.card : -1 });
        }
        if (m.type === 'shuffle') {
          const canSeePerm = !isSpectator && m.seat === viewerSeat;
          return canSeePerm ? Object.assign({}, m) : Object.assign({}, m, { perm: [] });
        }
        return Object.assign({}, m);
      });
      if (copy.lastAction && copy.lastAction.type === 'draw' && !copy.lastAction.paired && 'card' in copy.lastAction) {
        const canSeeLast = !isSpectator && (copy.lastAction.seat === viewerSeat || copy.lastAction.target === viewerSeat);
        if (!canSeeLast) copy.lastAction.card = -1;
      }
      copy.cryptoProof = copy.cryptoProof && typeof copy.cryptoProof === 'object'
        ? { ok: Boolean(copy.cryptoProof.ok), count: Number(copy.cryptoProof.count) || 0 }
        : null;
    }
    copy.knownSlots = isSpectator
      ? []
      : fullState.knownSlots.map((arr, obs) => (obs === viewerSeat ? arr : []));
    copy.knownHeld = isSpectator
      ? []
      : fullState.knownHeld.map((arr, obs) => (obs === viewerSeat ? arr : []));
    delete copy.processedReqIds;
    return copy;
  }

  // Record format: OLDMAID-RECORD v1
  function serializeRecord(state, seatNames) {
    const payload = {
      format: 'OLDMAID-RECORD',
      version: 1,
      rules: normalizeRules(state.rules),
      seed: state.seed,
      startingSeat: state.startingSeat,
      removedCard: state.removedCard,
      seatNames: Array.isArray(seatNames) ? seatNames.slice(0, state.playerCount) : [],
      initialMatchScores: state.initialMatchScores.slice(),
      openingHands: state.openingHands.map(h => h.map(cardCode)),
      moves: state.moveLog.map(m => {
        if (m.type === 'shuffle') {
          const item = { t: 'S', s: m.seat, p: m.perm };
          if (m.sort) item.so = 1;
          return item;
        }
        return { t: 'D', s: m.seat, tg: m.target, i: m.index };
      })
    };
    return 'OLDMAID-RECORD v1\n' + JSON.stringify(payload, null, 2);
  }

  function parseRecord(text) {
    const raw = String(text || '').trim();
    const lines = raw.split(/\r?\n/);
    if (!lines[0] || !/^OLDMAID-RECORD\s+v1$/i.test(lines[0].trim())) {
      return { ok: false, error: 'header_mismatch' };
    }
    let data;
    try {
      data = JSON.parse(lines.slice(1).join('\n'));
    } catch {
      return { ok: false, error: 'invalid_json' };
    }
    if (!data || data.format !== 'OLDMAID-RECORD' || !Array.isArray(data.openingHands)) {
      return { ok: false, error: 'missing_fields' };
    }
    const rules = normalizeRules(data.rules);
    if (data.openingHands.length !== rules.playerCount) {
      return { ok: false, error: 'seat_mismatch' };
    }
    const openingHands = data.openingHands.map(row => row.map(parseCard));
    if (openingHands.some(row => row.some(c => c < 0))) {
      return { ok: false, error: 'invalid_card' };
    }
    let removedCard = null;
    if (data.removedCard !== null && data.removedCard !== undefined) {
      removedCard = Number.isInteger(data.removedCard) ? data.removedCard : parseCard(String(data.removedCard));
    }
    let state = buildInitialState(rules, {
      seed: Number.isFinite(data.seed) ? (data.seed | 0) : 1,
      startingSeat: Number.isInteger(data.startingSeat) ? data.startingSeat : 0,
      removedCard,
      presetHands: openingHands,
      initialMatchScores: data.initialMatchScores
    });
    const snapshots = [cloneState(state)];
    const moves = Array.isArray(data.moves) ? data.moves : [];
    for (const mv of moves) {
      if (!mv || typeof mv !== 'object' || !Number.isInteger(mv.s)) {
        return { ok: false, error: 'unknown_move' };
      }
      if (mv.t === 'S') {
        if (mv.so) {
          const hand = state.hands[mv.s];
          if (!Array.isArray(hand)) return { ok: false, error: 'replay_sort_invalid_seat' };
          const reordered = Array.isArray(mv.p) ? mv.p.map(idx => hand[idx]) : hand;
          const res = reorderHand(state, mv.s, reordered);
          if (!res.ok) return { ok: false, error: 'replay_sort_' + res.error };
          state = res.state;
        } else {
          const res = shuffleHand(state, mv.s, mv.p);
          if (!res.ok) return { ok: false, error: 'replay_shuffle_' + res.error };
          state = res.state;
        }
      } else if (mv.t === 'D') {
        const res = drawCard(state, mv.s, mv.i);
        if (!res.ok) return { ok: false, error: 'replay_draw_' + res.error };
        state = res.state;
      } else {
        return { ok: false, error: 'unknown_move' };
      }
      snapshots.push(cloneState(state));
    }
    const cons = verifyConservation(state);
    if (!cons.ok) return { ok: false, error: 'conservation_' + cons.reason };
    return {
      ok: true,
      state,
      snapshots,
      seatNames: Array.isArray(data.seatNames) ? data.seatNames : []
    };
  }

  // Helper to construct filler discarded pairs so every puzzle strictly satisfies 52/53 card conservation!
  function buildFillerDiscards(usedCardsSet, rules) {
    const discards = [];
    const pool = activeDeckCards(rules).filter(c => !usedCardsSet.has(c));
    const st = stripPairs(pool, rules.pairMode);
    if (st.remaining.length !== 0) {
      throw new Error('Puzzle definition violates pair parity! Leftover: ' + st.remaining.map(cardCode).join(','));
    }
    for (const p of st.pairs) discards.push({ cards: [p[0], p[1]], seat: -1 });
    return discards;
  }

  function c(code) { return parseCard(code); }

  function buildPuzzleSpecs() {
    const raw = [
      {
        id: 'omd-01',
        rules: { playerCount: 2, deckMode: 'joker53', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        hands: [['C7', 'H9'], ['S7', 'D9', 'JR']],
        hotMeta: [{ seat: 1, index: 2, isNewArrival: true }],
        knownSlots: [{ observer: 0, targetSeat: 1, slotIndex: 2, card: 'JR' }],
        bestSlots: [0, 1],
        avoidSlots: [2],
        preferShuffle: false,
        titleKey: 'pz1Title', descKey: 'pz1Desc'
      },
      {
        id: 'omd-02',
        rules: { playerCount: 3, deckMode: 'joker53', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        hands: [['C4'], ['H4', 'S8'], ['D8', 'JR']],
        hotMeta: [{ seat: 2, index: 1, isNewArrival: true }],
        knownSlots: [{ observer: 0, targetSeat: 2, slotIndex: 1, card: 'JR' }],
        bestSlots: [0],
        avoidSlots: [1],
        preferShuffle: false,
        titleKey: 'pz2Title', descKey: 'pz2Desc'
      },
      {
        id: 'omd-03',
        rules: { playerCount: 2, deckMode: 'mystery51', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        removedCard: 'SA',
        hands: [['C2', 'H5'], ['D2', 'S5', 'HA']],
        hotMeta: [{ seat: 1, index: 2, isNewArrival: true }],
        knownSlots: [],
        bestSlots: [0, 1],
        avoidSlots: [2],
        preferShuffle: false,
        titleKey: 'pz3Title', descKey: 'pz3Desc'
      },
      {
        id: 'omd-04',
        rules: { playerCount: 2, deckMode: 'joker53', pairMode: 'sameColor', drawDirection: 'prev', allowShuffle: true },
        hands: [['CA', 'H6'], ['SA', 'D6', 'JR']],
        hotMeta: [{ seat: 1, index: 2, isNewArrival: true }],
        knownSlots: [{ observer: 0, targetSeat: 1, slotIndex: 2, card: 'JR' }],
        bestSlots: [0, 1],
        avoidSlots: [2],
        preferShuffle: false,
        titleKey: 'pz4Title', descKey: 'pz4Desc'
      },
      {
        id: 'omd-05',
        rules: { playerCount: 2, deckMode: 'joker53', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        hands: [['C3', 'JR'], ['H3']],
        hotMeta: [{ seat: 0, index: 1, isNewArrival: true }],
        knownSlots: [{ observer: 1, targetSeat: 0, slotIndex: 1, card: 'JR' }],
        bestSlots: [0],
        avoidSlots: [],
        preferShuffle: true,
        titleKey: 'pz5Title', descKey: 'pz5Desc'
      },
      {
        id: 'omd-06',
        rules: { playerCount: 2, deckMode: 'joker53', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        hands: [['CK', 'H10'], ['DK', 'JR', 'S10']],
        hotMeta: [{ seat: 1, index: 1, isNewArrival: true }],
        knownSlots: [{ observer: 0, targetSeat: 1, slotIndex: 0, card: 'DK' }],
        bestSlots: [0],
        avoidSlots: [1],
        preferShuffle: false,
        titleKey: 'pz6Title', descKey: 'pz6Desc'
      },
      {
        id: 'omd-07',
        rules: { playerCount: 4, deckMode: 'joker53', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        hands: [['C5'], ['H5'], ['D9'], ['S9', 'JR']],
        hotMeta: [{ seat: 3, index: 1, isNewArrival: true }],
        knownSlots: [{ observer: 0, targetSeat: 3, slotIndex: 1, card: 'JR' }],
        bestSlots: [0],
        avoidSlots: [1],
        preferShuffle: false,
        titleKey: 'pz7Title', descKey: 'pz7Desc'
      },
      {
        id: 'omd-08',
        rules: { playerCount: 2, deckMode: 'oldMaid51', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        removedCard: 'CQ',
        hands: [['CK'], ['SK', 'HQ']],
        hotMeta: [{ seat: 1, index: 1, isNewArrival: true }],
        knownSlots: [{ observer: 0, targetSeat: 1, slotIndex: 0, card: 'SK' }],
        bestSlots: [0],
        avoidSlots: [1],
        preferShuffle: false,
        titleKey: 'pz8Title', descKey: 'pz8Desc'
      },
      {
        id: 'omd-09',
        rules: { playerCount: 3, deckMode: 'joker53', pairMode: 'sameColor', drawDirection: 'prev', allowShuffle: true },
        hands: [['HJ', 'C9'], ['DJ', 'S9'], ['C8', 'S8', 'JR']],
        hotMeta: [{ seat: 2, index: 2, isNewArrival: true }],
        knownSlots: [{ observer: 0, targetSeat: 2, slotIndex: 2, card: 'JR' }],
        bestSlots: [0, 1],
        avoidSlots: [2],
        preferShuffle: false,
        titleKey: 'pz9Title', descKey: 'pz9Desc'
      },
      {
        id: 'omd-10',
        rules: { playerCount: 2, deckMode: 'mystery51', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
        removedCard: 'HK',
        hands: [['C7', 'C8'], ['D7', 'D8', 'CK']],
        hotMeta: [{ seat: 1, index: 2, isNewArrival: true }],
        knownSlots: [],
        bestSlots: [0, 1],
        avoidSlots: [2],
        preferShuffle: false,
        titleKey: 'pz10Title', descKey: 'pz10Desc'
      }
    ];

    return raw.map(p => {
      const handsIds = p.hands.map(row => row.map(c));
      const used = new Set();
      let rem = null;
      if (p.rules.deckMode === 'oldMaid51') {
        rem = CARD_CLUB_Q;
      } else if (p.rules.deckMode === 'mystery51') {
        rem = c(p.removedCard);
        used.add(rem);
      }
      for (const row of handsIds) {
        for (const id of row) used.add(id);
      }
      const filler = buildFillerDiscards(used, p.rules);
      const hotMeta = (p.hotMeta || []).map(h => ({
        seat: h.seat,
        index: h.index,
        drawnTurn: 1,
        drawnFrom: (h.seat + 1) % p.rules.playerCount,
        isNewArrival: Boolean(h.isNewArrival),
        shuffledSinceArrival: false
      }));
      const knownSlots = (p.knownSlots || []).map(k => ({
        observer: k.observer,
        targetSeat: k.targetSeat,
        slotIndex: k.slotIndex,
        card: c(k.card)
      }));
      return {
        id: p.id,
        rules: normalizeRules(p.rules),
        removedCard: rem,
        hands: handsIds,
        presetDiscards: filler.map(d => d.cards),
        hotMeta,
        knownSlots,
        bestSlots: p.bestSlots,
        avoidSlots: p.avoidSlots,
        preferShuffle: Boolean(p.preferShuffle),
        titleKey: p.titleKey,
        descKey: p.descKey
      };
    });
  }

  const PUZZLES = buildPuzzleSpecs();

  function loadPuzzle(puzzleId) {
    const pz = PUZZLES.find(p => p.id === puzzleId);
    if (!pz) return null;
    const state = buildInitialState(pz.rules, {
      seed: 1000 + PUZZLES.indexOf(pz),
      startingSeat: 0,
      removedCard: pz.removedCard,
      presetHands: pz.hands,
      openingDiscard: false,
      presetDiscards: pz.presetDiscards.map(pair => {
        const o = [pair[0], pair[1]];
        o.seat = -1;
        return o;
      }),
      presetHotMeta: pz.hotMeta,
      presetKnownSlots: pz.knownSlots,
      puzzleId: pz.id
    });
    return { puzzle: pz, state };
  }

  // Helper for tracker matrix
  function computeCardTracker(visibleState) {
    const deck = activeDeckCards(visibleState.rules);
    const status = {};
    for (const id of deck) status[id] = 'unseen';
    for (const d of visibleState.discardedPairs) {
      status[d.cards[0]] = 'played';
      status[d.cards[1]] = 'played';
    }
    if (visibleState.removedCard !== null && status[visibleState.removedCard] !== undefined) {
      status[visibleState.removedCard] = 'removed';
    }
    for (const id of visibleState.myHand) {
      status[id] = 'mine';
    }
    const counts = { played: 0, mine: 0, unseen: 0, removed: 0 };
    for (const id of deck) counts[status[id]] += 1;

    // Parity groups (helps deduce Mystery Joker!)
    const oddGroupKeys = [];
    const groupCounts = {};
    for (const id of deck) {
      if (isJokerCard(id) || status[id] === 'played') continue;
      const g = visibleState.rules.pairMode === 'sameColor'
        ? (faceOf(id) + ':' + (isRed(id) ? 'R' : 'B'))
        : String(faceOf(id));
      groupCounts[g] = (groupCounts[g] || 0) + 1;
    }
    for (const [g, cnt] of Object.entries(groupCounts)) {
      if (cnt % 2 === 1) oddGroupKeys.push(g);
    }

    return { deck, status, counts, oddGroupKeys };
  }

  const api = {
    CARD_JOKER,
    CARD_CLUB_Q,
    DEFAULT_RULES,
    RULE_PRESETS,
    SCORING_TABLE,
    PUZZLES,
    noNegZero,
    suitOf,
    faceOf,
    isRed,
    isJokerCard,
    cardLabel,
    cardCode,
    parseCard,
    normalizeRules,
    detectPreset,
    totalDeckSize,
    activeDeckCards,
    getDeckCardMapping,
    canPair,
    findMatchIndex,
    stripPairs,
    nextRng,
    shuffleWithRng,
    cloneState,
    activeSeats,
    getDrawTarget,
    nextActiveSeat,
    computeRoundDeltas,
    sortHandByRank,
    sortHandBySuit,
    buildInitialState,
    shuffleHand,
    reorderHand,
    drawCard,
    bumpControllerEpoch,
    applyAction,
    verifyConservation,
    getVisibleState,
    sanitizeStateForPlayer,
    serializeRecord,
    parseRecord,
    loadPuzzle,
    computeCardTracker
  };

  root.OldMaidCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
