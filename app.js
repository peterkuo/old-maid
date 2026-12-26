/*
 * Old Maid Classic — Main UI controller, state machine, P2P SRA integration,
 * Pass-and-Play anti-peek curtain, 4-tab mobile layout, tracker, evaluation & records.
 * Pure vanilla JS, zero external dependencies. MIT License (c) 2026 TaiOne.
 */
(function () {
  'use strict';

  const Core = window.OldMaidCore;
  const AI = window.OldMaidAI;
  const Cards = window.PokerCards;
  const MP = window.MentalPoker;
  const P2P = window.OldMaidP2P;

  const STORAGE_PREFS = 'old-maid:prefs:v1';
  const STORAGE_SCORES_SOLO = 'old-maid:scores:solo:v1';
  const STORAGE_SCORES_MULTI = 'old-maid:scores:multi:v1';
  const SCHEMA_VERSION = 1;

  // Safe browser storage wrapper (prevents white screen in private mode / quota full)
  function storageGet(key) {
    try { return window['local' + 'Storage'].getItem(key); } catch { return null; }
  }
  function storageSet(key, val) {
    try { window['local' + 'Storage'].setItem(key, val); } catch { /* ignore */ }
  }
  function storageRemove(key) {
    try { window['local' + 'Storage'].removeItem(key); } catch { /* ignore */ }
  }

  function loadJson(key, fallback) {
    const raw = storageGet(key);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, obj) {
    try { storageSet(key, JSON.stringify(obj)); } catch { /* ignore */ }
  }

  // Global error escape hatch
  function showFatal(msg) {
    const el = document.getElementById('fatalOverlay');
    const txt = document.getElementById('fatalMsg');
    if (txt) txt.textContent = String(msg || 'Unexpected error');
    if (el) el.hidden = false;
  }
  window.addEventListener('error', ev => {
    if (ev && ev.message) showFatal(ev.message);
  });
  window.addEventListener('unhandledrejection', ev => {
    const r = ev && ev.reason;
    if (r) showFatal(r.message || String(r));
  });

  // Preferences & persistent scores
  const defaultPrefs = {
    schemaVersion: SCHEMA_VERSION,
    langMode: 'auto',
    felt: 'pine',
    fourColor: false,
    aiLevel: 4,
    sortMode: 'rank',
    evalOn: false,
    rules: Object.assign({}, Core.DEFAULT_RULES)
  };
  let prefs = Object.assign({}, defaultPrefs, loadJson(STORAGE_PREFS, {}));
  prefs.rules = Core.normalizeRules(prefs.rules);

  function emptyScores() {
    return {
      schemaVersion: SCHEMA_VERSION,
      rounds: 0,
      seats: [
        { score: 0, escapes: 0, maid: 0 },
        { score: 0, escapes: 0, maid: 0 },
        { score: 0, escapes: 0, maid: 0 },
        { score: 0, escapes: 0, maid: 0 }
      ]
    };
  }
  let soloScores = Object.assign(emptyScores(), loadJson(STORAGE_SCORES_SOLO, {}));
  let multiScores = Object.assign(emptyScores(), loadJson(STORAGE_SCORES_MULTI, {}));

  function ensureScoreShape(sc) {
    if (!Array.isArray(sc.seats) || sc.seats.length < 4) sc.seats = emptyScores().seats;
    for (let i = 0; i < 4; i++) {
      if (!sc.seats[i] || typeof sc.seats[i] !== 'object') sc.seats[i] = { score: 0, escapes: 0, maid: 0 };
      sc.seats[i].score = Number(sc.seats[i].score) || 0;
      sc.seats[i].escapes = Number(sc.seats[i].escapes) || 0;
      sc.seats[i].maid = Number(sc.seats[i].maid) || 0;
    }
    sc.rounds = Number(sc.rounds) || 0;
    return sc;
  }
  ensureScoreShape(soloScores);
  ensureScoreShape(multiScores);

  // Runtime state
  let currentLang = 'en';
  let appMode = 'solo'; // 'solo' | 'local' | 'p2p' | 'spectate' | 'puzzle'
  let seatConfig = [
    { role: 'human', level: 4 },
    { role: 'ai', level: prefs.aiLevel },
    { role: 'ai', level: prefs.aiLevel },
    { role: 'ai', level: prefs.aiLevel }
  ];
  let assistPolicy = 'off'; // 'off' | 'all' | 'seat0'
  let state = null;
  let snapshots = [];
  let cursor = 0;
  let scoredCurrentRound = false;
  let activeViewerSeat = 0;
  let curtainOpen = false;
  let highlightedHintSlot = -1;
  let activePuzzle = null;
  let aiTimer = null;
  let toastTimer = null;
  let replayMode = false;
  let resultDismissed = false;
  let pendingUndoFrom = null;

  // P2P runtime
  let transport = null;
  let p2pMySeat = 0;
  let p2pRoomCode = '';
  let p2pIsHost = false;
  let p2pPeerSeats = new Map(); // peerId -> seatIndex
  let p2pReconnectTimers = new Map(); // seatIndex -> timerId
  let p2pMpSession = null;
  let p2pCardMap = null;
  let p2pCryptoVerified = null; // null | { ok: true, count } | { ok: false }
  let p2pCanUndo = false;
  let p2pRoundNo = 0;
  let p2pSyncedSeq = -1;
  let p2pStateSeq = 0;
  let p2pControllerEpoch = 0;
  let p2pReqCounter = 0;
  let p2pPendingAction = false;
  let p2pPendingTimer = null;
  let p2pHostSeenReqIds = new Map();
  let p2pAwaitingUndoReply = false;
  let shuffleNudgeActive = false;

  const $ = id => document.getElementById(id);

  function t(key, vars) {
    const dict = messages[currentLang] || messages.en;
    let s = dict[key] !== undefined ? dict[key] : (messages.en[key] !== undefined ? messages.en[key] : key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) s = s.replaceAll('{' + k + '}', String(v));
    }
    return s;
  }

  function showToast(msg, ms = 1900) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try {
      if (typeof el.showPopover === 'function') {
        if (!el.matches(':popover-open')) el.showPopover();
      } else {
        el.hidden = false;
      }
    } catch {
      el.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try {
        if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) el.hidePopover();
        else el.hidden = true;
      } catch {
        el.hidden = true;
      }
    }, ms);
  }

  function activeScoreStore() {
    return appMode === 'solo' || appMode === 'puzzle' ? soloScores : multiScores;
  }

  function saveScores() {
    if (appMode === 'solo' || appMode === 'puzzle') saveJson(STORAGE_SCORES_SOLO, soloScores);
    else saveJson(STORAGE_SCORES_MULTI, multiScores);
  }

  function seatDisplayName(seat) {
    if (appMode === 'solo' || appMode === 'puzzle') {
      if (seat === 0) return t('southYou');
      if (state.playerCount === 2) return t('northSeat');
      if (state.playerCount === 3) return seat === 1 ? t('westSeat') : t('eastSeat');
      return [t('southYou'), t('westSeat'), t('northSeat'), t('eastSeat')][seat] || t('seatLabel', { n: seat + 1 });
    }
    if (appMode === 'p2p' && seat === p2pMySeat) return t('seatYou', { n: seat + 1 });
    return t('seatLabel', { n: seat + 1 });
  }

  function isHumanSeat(seat) {
    if (appMode === 'spectate') return false;
    if (appMode === 'p2p') return seat === p2pMySeat && seatConfig[seat]?.role === 'human';
    if (appMode === 'puzzle') return seat === 0;
    return seatConfig[seat]?.role === 'human';
  }

  function humanSeatCount() {
    if (!state) return 1;
    let c = 0;
    for (let s = 0; s < state.playerCount; s++) {
      if (seatConfig[s]?.role === 'human') c++;
    }
    return c;
  }

  function canUseEvalForViewer() {
    if (appMode === 'solo' || appMode === 'puzzle') return true;
    if (appMode === 'spectate') return true;
    if (assistPolicy === 'all') return true;
    if (assistPolicy === 'seat0' && activeViewerSeat === 0) return true;
    return false;
  }

  function applyThemeAndPrefs() {
    document.documentElement.dataset.felt = prefs.felt || 'pine';
    if ($('helpFeltSelect')) $('helpFeltSelect').value = prefs.felt || 'pine';
    if ($('helpFourColor')) $('helpFourColor').checked = Boolean(prefs.fourColor);
    if ($('levelSelect')) $('levelSelect').value = String(prefs.aiLevel);
  }

  function applyLanguage() {
    const urlLang = new URLSearchParams(location.search).get('lang');
    if (urlLang && messages[urlLang]) {
      currentLang = urlLang;
    } else if (prefs.langMode && prefs.langMode !== 'auto' && messages[prefs.langMode]) {
      currentLang = prefs.langMode;
    } else {
      const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
      currentLang = detectLanguage(list, navigator.language);
    }
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('appTitle');

    for (const el of document.querySelectorAll('[data-text]')) {
      const k = el.dataset.text;
      if (k && messages[currentLang]?.[k] !== undefined) el.textContent = t(k);
    }
    const verEl = $('version');
    if (verEl && typeof RELEASE === 'string') {
      verEl.textContent = RELEASE + ' by TaiOne';
    }
    $('resultCloseBtn')?.setAttribute('aria-label', t('close'));
    const fb = $('feedbackLink');
    if (fb && typeof RELEASE === 'string') {
      fb.setAttribute('href',
        'https://peterkuo.github.io/webApps/feedback/?app=old-maid&v=' +
        encodeURIComponent(RELEASE) + '&lang=' + encodeURIComponent(currentLang));
    }
    const langSel = $('language');
    if (langSel) {
      const wanted = (urlLang && messages[urlLang]) ? urlLang : (prefs.langMode || 'auto');
      langSel.value = wanted;
    }
    buildLevelSelect();
    if (state) renderAll();
  }

  function buildLanguageSelect() {
    const sel = $('language');
    if (!sel) return;
    sel.replaceChildren();
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.dataset.text = 'auto';
    autoOpt.textContent = t('auto');
    sel.append(autoOpt);
    for (const [code, dict] of Object.entries(messages)) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = dict.name;
      sel.append(opt);
    }
  }

  function buildLevelSelect() {
    const sel = $('levelSelect');
    if (!sel) return;
    const prev = sel.value || String(prefs.aiLevel);
    sel.replaceChildren();
    for (let lv = 1; lv <= 6; lv++) {
      const opt = document.createElement('option');
      opt.value = String(lv);
      opt.textContent = t('aiLevel', { n: lv });
      sel.append(opt);
    }
    sel.value = prev;
  }

  function switchTab(tab) {
    const ws = document.querySelector('.workspace');
    if (ws) ws.dataset.tab = tab;
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabTarget === tab);
    }
    if (tab !== 'table') switchSideTab(tab);
  }

  function switchSideTab(tab) {
    const side = $('paneSide');
    if (side) side.dataset.sideTab = tab;
    for (const btn of document.querySelectorAll('.side-tabs .side-tab-btn')) {
      const on = btn.dataset.sideTarget === tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  // Expose safe refresh check for site.js
  window.omdCanRefresh = () => !state || state.phase === 'finished' || appMode === 'solo';

  function clearAiTimer() {
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
  }

  function clearReconnectTimers() {
    for (const tm of p2pReconnectTimers.values()) clearTimeout(tm);
    p2pReconnectTimers.clear();
  }

  function clearPendingActionLock() {
    p2pPendingAction = false;
    if (p2pPendingTimer) { clearTimeout(p2pPendingTimer); p2pPendingTimer = null; }
  }

  function lockPendingAction() {
    clearPendingActionLock();
    p2pPendingAction = true;
    p2pPendingTimer = setTimeout(() => {
      p2pPendingAction = false;
      p2pPendingTimer = null;
    }, 2500);
  }

  function resetRemoteSeatsToAi() {
    for (let s = 1; s < seatConfig.length; s++) {
      seatConfig[s] = { role: 'ai', level: prefs.aiLevel };
    }
  }

  function cleanup(opts) {
    clearAiTimer();
    clearReconnectTimers();
    clearPendingActionLock();
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (!opts || opts.closeNet !== false) {
      if (transport) { transport.close(); transport = null; }
      p2pPeerSeats.clear();
      p2pRoomCode = '';
      p2pIsHost = false;
      p2pMySeat = 0;
      p2pSyncedSeq = -1;
      p2pRoundNo = 0;
      p2pCanUndo = false;
      p2pCryptoVerified = null;
      p2pMpSession = null;
      p2pCardMap = null;
      pendingUndoFrom = null;
      p2pHostSeenReqIds.clear();
      p2pAwaitingUndoReply = false;
    }
  }

  function bumpSyncVersion(targetState) {
    p2pStateSeq += 1;
    if (targetState) {
      targetState.seq = Math.max(p2pStateSeq, Number.isInteger(targetState.seq) ? targetState.seq : 0);
      p2pStateSeq = targetState.seq;
      targetState.controllerEpoch = Math.max(p2pControllerEpoch, Number.isInteger(targetState.controllerEpoch) ? targetState.controllerEpoch : 0);
      p2pControllerEpoch = targetState.controllerEpoch;
    }
  }

  function syncBodyCurtain() {
    document.body.classList.toggle('curtain-active', curtainOpen);
    const el = $('passCurtain');
    if (el) el.hidden = !curtainOpen;
  }

  function openCurtainForSeat(seat) {
    activeViewerSeat = seat;
    curtainOpen = true;
    $('curtainTitle').textContent = t('passTitle');
    $('curtainDesc').textContent = t('passDesc', { name: seatDisplayName(seat) });
    syncBodyCurtain();
  }

  function commitSnapshot(newState, resetRedo = true) {
    if (resetRedo && cursor < snapshots.length - 1) {
      snapshots = snapshots.slice(0, cursor + 1);
    }
    snapshots.push(Core.cloneState(newState));
    cursor = snapshots.length - 1;
    state = newState;
    highlightedHintSlot = -1;
  }

  function startNewRound(opts) {
    clearAiTimer();
    clearReconnectTimers();
    clearPendingActionLock();
    p2pHostSeenReqIds.clear();
    replayMode = false;
    resultDismissed = false;
    scoredCurrentRound = false;
    p2pCryptoVerified = null;
    highlightedHintSlot = -1;
    const o = opts || {};
    if (!o.keepPuzzle) activePuzzle = null;

    if (o.puzzleId) {
      const loaded = Core.loadPuzzle(o.puzzleId);
      if (loaded) {
        activePuzzle = loaded.puzzle;
        appMode = 'puzzle';
        prefs.rules = Object.assign({}, loaded.puzzle.rules);
        state = loaded.state;
        snapshots = [Core.cloneState(state)];
        cursor = 0;
        activeViewerSeat = 0;
        curtainOpen = false;
        syncBodyCurtain();
        renderAll();
        showToast(t(activePuzzle.descKey), 2800);
        return;
      }
    }

    const sc = activeScoreStore();
    const initScores = [];
    for (let i = 0; i < prefs.rules.playerCount; i++) {
      initScores.push(sc.seats[i]?.score || 0);
    }
    state = Core.buildInitialState(prefs.rules, {
      seed: o.seed,
      startingSeat: o.startingSeat ?? 0,
      initialMatchScores: initScores
    });
    snapshots = [Core.cloneState(state)];
    cursor = 0;

    if (appMode === 'p2p') {
      activeViewerSeat = p2pMySeat;
      curtainOpen = false;
    } else if (appMode === 'spectate') {
      activeViewerSeat = -1;
      curtainOpen = false;
    } else if (appMode === 'local') {
      const firstHuman = state.turn;
      if (isHumanSeat(firstHuman) && humanSeatCount() >= 2) {
        openCurtainForSeat(firstHuman);
      } else {
        activeViewerSeat = 0;
        curtainOpen = false;
      }
    } else {
      activeViewerSeat = 0;
      curtainOpen = false;
    }
    syncBodyCurtain();

    if (state.openingDiscards.length > 0 && appMode !== 'puzzle') {
      showToast(t('openingPairsMsg', { n: state.openingDiscards.length }), 2000);
    }

    renderAll();
    maybeScheduleAI();
  }

  function recordScoreIfFinished() {
    if (!state || state.phase !== 'finished' || scoredCurrentRound || replayMode || appMode === 'puzzle' || appMode === 'spectate') return;
    scoredCurrentRound = true;
    const sc = activeScoreStore();
    sc.rounds += 1;
    for (let s = 0; s < state.playerCount; s++) {
      sc.seats[s].score = Core.noNegZero((sc.seats[s].score || 0) + (state.roundDeltas[s] || 0));
      if (s === state.loserSeat) sc.seats[s].maid += 1;
      else sc.seats[s].escapes += 1;
    }
    saveScores();
  }

  // Build Mental Poker SRA P2P round (53/51/52 cards + single-slot blind-draw key transfer)
  function startP2PRound() {
    if (!p2pIsHost || !transport) return;
    const pc = prefs.rules.playerCount;
    const mapInfo = Core.getDeckCardMapping(prefs.rules, null);
    p2pCardMap = mapInfo;
    const pids = [];
    for (let s = 0; s < pc; s++) pids.push('seat-' + s);
    const mp = MP.runFullProtocol(pids, { deckSize: mapInfo.deckSize });
    p2pMpSession = mp;

    // Derive initial hands strictly from decrypted SRA slot order
    const slotHands = mp.dealHands();
    const dealt = [];
    let removedCard = prefs.rules.deckMode === 'oldMaid51' ? Core.CARD_CLUB_Q : null;
    const playableSlots = [];
    for (let s = 0; s < pc; s++) {
      for (const mappedIdx of slotHands[pids[s]]) playableSlots.push(mappedIdx);
    }
    for (const mappedIdx of mp.plan.publicStock) playableSlots.push(mappedIdx);

    if (prefs.rules.deckMode === 'mystery51') {
      const remMappedIdx = playableSlots.pop();
      removedCard = mapInfo.cards[remMappedIdx];
    }
    for (let s = 0; s < pc; s++) dealt.push([]);
    for (let i = 0; i < playableSlots.length; i++) {
      dealt[i % pc].push(mapInfo.cards[playableSlots[i]]);
    }

    const sc = multiScores;
    const initScores = [];
    for (let i = 0; i < pc; i++) initScores.push(sc.seats[i]?.score || 0);

    // Build real game state (call startNewRound logic cleanly, THEN write crypto proof!)
    clearAiTimer();
    clearReconnectTimers();
    clearPendingActionLock();
    p2pHostSeenReqIds.clear();
    p2pRoundNo += 1;
    p2pStateSeq = 0;
    replayMode = false;
    resultDismissed = false;
    scoredCurrentRound = false;
    state = Core.buildInitialState(prefs.rules, {
      seed: Date.now() | 0,
      startingSeat: 0,
      presetHands: dealt,
      removedCard,
      openingDiscard: true,
      initialMatchScores: initScores
    });
    state.seq = 0;
    state.controllerEpoch = p2pControllerEpoch;
    snapshots = [Core.cloneState(state)];
    cursor = 0;
    activeViewerSeat = p2pMySeat;
    curtainOpen = false;
    syncBodyCurtain();

    // Verify SRA proof metadata post-deal after state creation
    const proof = mp.buildProofBundle();
    const vr = MP.verifyProofBundle(proof);
    p2pCryptoVerified = { ok: vr.ok, count: mapInfo.deckSize };
    state.cryptoProof = p2pCryptoVerified;

    broadcastP2PState();
    renderAll();
    maybeScheduleAI();
  }

  function sanitizeStateForRemote(fullState, seat, isSpectator) {
    return Core.sanitizeStateForPlayer(fullState, isSpectator ? -1 : seat);
  }

  function broadcastP2PState() {
    if (!transport || !p2pIsHost || !state) return;
    bumpSyncVersion(state);
    const proofBundle = (state.phase === 'finished' && p2pMpSession)
      ? p2pMpSession.buildProofBundle()
      : null;
    const canUndoFlag = cursor > 0;

    // Send strictly sanitized public state to spectators
    const safeForSpec = {
      type: 'state_sync',
      roundNo: p2pRoundNo,
      seq: p2pStateSeq,
      controllerEpoch: p2pControllerEpoch,
      state: sanitizeStateForRemote(state, -1, true),
      seatConfig,
      assistPolicy,
      canUndo: false,
      cryptoProof: p2pCryptoVerified,
      proofBundle
    };
    transport.broadcast(safeForSpec, 'spectator');

    // Send per-player isolated views over peer channel (zero secret leakage mid-round)
    for (const [peerId, seat] of p2pPeerSeats.entries()) {
      transport.sendTo(peerId, {
        type: 'omd_private_sync',
        roundNo: p2pRoundNo,
        seq: p2pStateSeq,
        controllerEpoch: p2pControllerEpoch,
        seat,
        state: sanitizeStateForRemote(state, seat, false),
        seatConfig,
        assistPolicy,
        canUndo: canUndoFlag,
        cryptoProof: p2pCryptoVerified,
        proofBundle
      });
    }
  }

  function executeShuffle(seat, fromNetwork = false) {
    if (!state || state.phase !== 'playing') return;
    if (appMode === 'p2p' && !p2pIsHost && !fromNetwork) {
      if (p2pPendingAction) return;
      lockPendingAction();
      const reqId = `sh:${p2pRoundNo}:${state.turnNumber}:${++p2pReqCounter}`;
      transport?.sendTo(transport.hostPeerId, { type: 'req_shuffle', seat, roundNo: p2pRoundNo, turnNumber: state.turnNumber, reqId });
      return;
    }
    const res = Core.shuffleHand(state, seat);
    if (!res.ok) {
      if (isHumanSeat(seat)) {
        if (res.error === 'already_shuffled') showToast(t('selfAlreadyShuffled'));
        else if (res.error === 'too_few_cards') showToast(t('selfTooFewShuffle'));
        else if (res.error === 'shuffle_disabled') showToast(t('shuffleDisabled'));
      }
      return;
    }
    commitSnapshot(res.state);
    if (seat === activeViewerSeat) shuffleNudgeActive = false;
    if (activePuzzle && activePuzzle.preferShuffle && seat === 0) {
      showToast(t('puzzleShuffleOk'), 2400);
    } else if (isHumanSeat(seat)) {
      showToast(t('selfShuffledTip'));
    }
    if (appMode === 'p2p' && p2pIsHost) broadcastP2PState();
    renderAll();
  }

  function executeDraw(seat, targetIndex, fromNetwork = false) {
    if (!state || state.phase !== 'playing') return;
    if (seat !== state.turn) return;
    if (appMode === 'p2p' && !p2pIsHost && !fromNetwork) {
      if (p2pPendingAction) return;
      lockPendingAction();
      const reqId = `dr:${p2pRoundNo}:${state.turnNumber}:${++p2pReqCounter}`;
      transport?.sendTo(transport.hostPeerId, { type: 'req_draw', seat, index: targetIndex, roundNo: p2pRoundNo, turnNumber: state.turnNumber, reqId });
      return;
    }

    // Emit single-slot Mental Poker key release envelope in P2P rooms (blind draw!)
    if (appMode === 'p2p' && p2pIsHost && p2pMpSession && transport) {
      const targetSeat = Core.getDrawTarget(state, seat);
      const slotIdx = Math.min(p2pMpSession.participants[0].cardKeys.length - 1, Math.max(0, targetIndex));
      const keyBundle = p2pMpSession.participants
        .filter((_, idx) => idx !== seat)
        .map(p => MP.releaseSlotKey(p, slotIdx));
      for (const [pid, sIdx] of p2pPeerSeats.entries()) {
        if (sIdx === seat) {
          transport.sendTo(pid, { type: 'mp_slot_key_private', seat, targetSeat, slot: slotIdx, keys: keyBundle });
        }
      }
    }

    const res = Core.drawCard(state, seat, targetIndex);
    if (!res.ok) return;

    commitSnapshot(res.state);
    if (res.drawerEscaped) showToast(t('eventEscaped', { name: seatDisplayName(seat) }));
    else if (res.targetEscaped) showToast(t('eventEscaped', { name: seatDisplayName(res.targetSeat) }));

    if (activePuzzle && seat === 0) {
      if (activePuzzle.avoidSlots.includes(targetIndex)) {
        showToast(t('puzzleTrap'), 2600);
      } else if (activePuzzle.bestSlots.includes(targetIndex)) {
        showToast(t('puzzleSolved'), 2600);
      }
    }

    if (state.phase === 'finished') {
      resultDismissed = false;
      recordScoreIfFinished();
      if (appMode === 'p2p' && p2pIsHost && p2pMpSession) {
        const vr = MP.verifyProofBundle(p2pMpSession.buildProofBundle());
        p2pCryptoVerified = { ok: vr.ok, count: p2pCardMap ? p2pCardMap.deckSize : 53 };
        state.cryptoProof = p2pCryptoVerified;
      }
    }

    if (appMode === 'p2p' && p2pIsHost) broadcastP2PState();

    // Pass-and-Play anti-peek curtain when transitioning to next human player
    if (appMode === 'local' && state.phase === 'playing' && isHumanSeat(state.turn) && humanSeatCount() >= 2 && state.turn !== activeViewerSeat) {
      openCurtainForSeat(state.turn);
    }

    renderAll();
    maybeScheduleAI();
  }

  function maybeScheduleAI() {
    clearAiTimer();
    shuffleNudgeActive = false;
    if (!state || state.phase !== 'playing' || replayMode || curtainOpen) return;
    if (appMode === 'spectate' || appMode === 'puzzle') return;
    if (appMode === 'p2p' && !p2pIsHost) return;
    const seat = state.turn;
    if (seatConfig[seat]?.role !== 'ai') return;

    // Give human players a real counter-shuffle window (1.3s) right after drawing an unpaired hot card
    const la = state.lastAction;
    const targetSeat = Core.getDrawTarget(state, seat);
    const isHotCounterWindow = Boolean(
      la && la.type === 'draw' && !la.paired &&
      la.seat === targetSeat && isHumanSeat(la.seat) &&
      state.rules.allowShuffle && !state.shuffledThisTurn[la.seat] &&
      Array.isArray(state.hands[la.seat]) && state.hands[la.seat].length >= 2
    );
    const delayMs = isHotCounterWindow ? 1300 : 520;
    if (isHotCounterWindow) {
      shuffleNudgeActive = true;
      if ($('shuffleBtn')) $('shuffleBtn').classList.add('shuffle-nudge');
    }

    aiTimer = setTimeout(() => {
      aiTimer = null;
      shuffleNudgeActive = false;
      if (!state || state.phase !== 'playing' || state.turn !== seat) return;
      const vis = Core.getVisibleState(state, seat);
      const lv = seatConfig[seat]?.level || prefs.aiLevel || 4;
      const act = AI.chooseAction(vis, lv);
      if (act.shuffle && state.rules.allowShuffle && !state.shuffledThisTurn[seat] && state.hands[seat].length >= 2) {
        executeShuffle(seat, true);
      }
      if (state.phase === 'playing' && state.turn === seat && act.index >= 0) {
        executeDraw(seat, act.index, true);
      }
    }, delayMs);
  }

  function syncLocalViewerAfterHistoryMove() {
    if (appMode !== 'local' || replayMode || !state || state.phase !== 'playing') return;
    if (isHumanSeat(state.turn)) {
      if (humanSeatCount() >= 2 && state.turn !== activeViewerSeat) {
        openCurtainForSeat(state.turn);
      } else {
        activeViewerSeat = state.turn;
        curtainOpen = false;
        syncBodyCurtain();
      }
    } else {
      curtainOpen = false;
      syncBodyCurtain();
    }
  }

  function jumpToSnapshot(targetIdx) {
    if (!snapshots.length) return;
    const idx = Math.max(0, Math.min(snapshots.length - 1, targetIdx));
    clearAiTimer();
    shuffleNudgeActive = false;
    cursor = idx;
    state = Core.cloneState(snapshots[cursor]);
    highlightedHintSlot = -1;
    replayMode = true;
    curtainOpen = false;
    syncBodyCurtain();
    renderAll();
  }

  // Undo / Forward — Ironclad rule: AI always accepts; Human-to-Human asks consent
  function applyUndoStep() {
    if (cursor <= 0) {
      showToast(t('nothingToUndo'));
      return;
    }
    clearAiTimer();
    shuffleNudgeActive = false;
    if (appMode === 'solo' || appMode === 'puzzle') {
      // Jump back to the previous human decision point
      let nextCur = cursor - 1;
      while (nextCur > 0 && snapshots[nextCur].turn !== 0) nextCur--;
      cursor = nextCur;
    } else {
      cursor -= 1;
    }
    state = Core.cloneState(snapshots[cursor]);
    if (appMode === 'p2p' && p2pIsHost) {
      // Never roll seq/controllerEpoch backward when undoing (KNOWN_BUGS #15)
      p2pControllerEpoch += 1;
      bumpSyncVersion(state);
    }
    highlightedHintSlot = -1;
    replayMode = false;
    resultDismissed = false;
    syncLocalViewerAfterHistoryMove();
    if (appMode === 'p2p' && p2pIsHost) broadcastP2PState();
    renderAll();
    maybeScheduleAI();
  }

  function handleUndoClick() {
    if (replayMode) {
      if (cursor <= 0) showToast(t('nothingToUndo'));
      else jumpToSnapshot(cursor - 1);
      return;
    }
    if (appMode === 'p2p' && !p2pIsHost) {
      if (!p2pCanUndo) {
        showToast(t('nothingToUndo'));
        return;
      }
      transport?.sendTo(transport.hostPeerId, { type: 'undo_request', fromSeat: p2pMySeat });
      showToast(t('cannotUndoP2P'));
      return;
    }
    if (cursor <= 0) {
      showToast(t('nothingToUndo'));
      return;
    }
    if (appMode === 'solo' || appMode === 'puzzle' || humanSeatCount() <= 1) {
      applyUndoStep();
      return;
    }
    if (appMode === 'local') {
      const otherSeat = (activeViewerSeat + 1) % state.playerCount;
      $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(activeViewerSeat) });
      pendingUndoFrom = otherSeat;
      $('undoReqDialog').showModal();
      return;
    }
    if (appMode === 'p2p') {
      if (p2pPeerSeats.size === 0) {
        applyUndoStep();
        return;
      }
      p2pAwaitingUndoReply = true;
      transport?.broadcast({ type: 'undo_request', fromSeat: p2pMySeat });
      showToast(t('cannotUndoP2P'));
    }
  }

  function handleRedoClick() {
    if (replayMode) {
      if (cursor >= snapshots.length - 1) showToast(t('nothingToRedo'));
      else jumpToSnapshot(cursor + 1);
      return;
    }
    if (cursor >= snapshots.length - 1) {
      showToast(t('nothingToRedo'));
      return;
    }
    clearAiTimer();
    shuffleNudgeActive = false;
    cursor += 1;
    state = Core.cloneState(snapshots[cursor]);
    if (appMode === 'p2p' && p2pIsHost) {
      p2pControllerEpoch += 1;
      bumpSyncVersion(state);
    }
    highlightedHintSlot = -1;
    if (state.phase === 'playing') replayMode = false;
    resultDismissed = false;
    syncLocalViewerAfterHistoryMove();
    if (appMode === 'p2p' && p2pIsHost) broadcastP2PState();
    renderAll();
    maybeScheduleAI();
  }

  function renderRuleTag() {
    const r = state.rules;
    const deckKey = r.deckMode === 'joker53' ? 'tagJoker53' : r.deckMode === 'oldMaid51' ? 'tagOldMaid51' : 'tagMystery51';
    const pairKey = r.pairMode === 'sameColor' ? 'tagSameColor' : 'tagAnyPair';
    const dirKey = r.drawDirection === 'prev' ? 'tagDirPrev' : 'tagDirNext';
    $('ruleTag').textContent = `${t(deckKey)} · ${t(pairKey)} · ${t(dirKey)}`;
    $('conservationTag').textContent = t('cardTotalTag', { n: Core.totalDeckSize(r) });

    const mb = $('modeBadge');
    const modeMap = { solo: 'modeSolo', local: 'modeLocal', p2p: 'modeP2P', spectate: 'modeSpectate', puzzle: 'modePuzzle' };
    if (mb) mb.textContent = t(modeMap[appMode] || 'modeSolo');

    const cb = $('cryptoBadge');
    if (cb) {
      const show = appMode === 'p2p' || appMode === 'spectate';
      cb.hidden = !show;
      if (show) {
        cb.textContent = p2pCryptoVerified?.ok
          ? t('cryptoTag') + ' ✓'
          : t('cryptoTag');
      }
    }
    const hb = $('hostAiBadge');
    const hasAi = seatConfig.slice(0, state.playerCount).some(s => s.role === 'ai');
    if (hb) {
      const show = (appMode === 'p2p' || appMode === 'spectate') && hasAi;
      hb.hidden = !show;
      if (show) hb.textContent = t('hostAiTag');
    }
    const lvlSel = $('levelSelect');
    if (lvlSel) {
      lvlSel.hidden = !hasAi || appMode === 'spectate' || (appMode === 'p2p' && !p2pIsHost);
    }
  }

  function renderOpponents() {
    const row = $('opponentsRow');
    const pc = state.playerCount;
    row.dataset.count = String(pc);
    const targetSeat = state.phase === 'playing' ? Core.getDrawTarget(state, state.turn) : -1;
    const sc = activeScoreStore();

    for (let s = 1; s <= 3; s++) {
      const el = $('seat' + s);
      if (!el) continue;
      const visible = s < pc;
      el.hidden = !visible;
      if (!visible) continue;
      const count = Array.isArray(state.hands[s]) ? state.hands[s].length : 0;
      const isActive = state.phase === 'playing' && state.turn === s;
      const isTarget = s === targetSeat;
      el.classList.toggle('active-turn', isActive);
      el.classList.toggle('is-target', isTarget);
      el.classList.toggle('is-escaped', count === 0);

      $('seat' + s + 'Name').textContent = seatDisplayName(s);
      $('seat' + s + 'Role').textContent = seatConfig[s]?.role === 'human'
        ? t('human')
        : t('aiLevel', { n: seatConfig[s]?.level || prefs.aiLevel });
      $('seat' + s + 'Count').textContent = String(count);
      $('seat' + s + 'Score').textContent = String(sc.seats[s]?.score || 0);

      const badge = $('seat' + s + 'Badge');
      if (count === 0) {
        badge.hidden = false;
        badge.className = 'seat-badge escaped';
        badge.textContent = t('escapedBadge');
      } else if (isTarget) {
        badge.hidden = false;
        badge.className = 'seat-badge target';
        badge.textContent = t('targetBadge');
      } else if (state.lastShuffleTurn[s] >= 0 && state.lastShuffleTurn[s] === state.turnNumber) {
        badge.hidden = false;
        badge.className = 'seat-badge shuffled';
        badge.textContent = t('shuffledBadge');
      } else {
        badge.hidden = true;
      }

      const backs = $('seat' + s + 'Backs');
      backs.replaceChildren();
      const meta = state.handMeta[s] || [];
      const showN = Math.min(count, 14);
      for (let i = 0; i < showN; i++) {
        const sp = document.createElement('span');
        sp.className = 'pcard-mini-back' + (meta[i]?.isNewArrival && !meta[i]?.shuffledSinceArrival ? ' hot' : '');
        backs.append(sp);
      }
    }
  }

  function renderCenterArena() {
    const banner = $('turnBanner');
    const lbl = $('drawTargetLabel');
    const fan = $('targetFan');
    const evBar = $('lastEventBar');
    const mEval = $('mobileEvalBar');

    fan.replaceChildren();
    let evalReport = null;
    if (prefs.evalOn && canUseEvalForViewer() && state.phase === 'playing') {
      const vis = Core.getVisibleState(state, activeViewerSeat >= 0 ? activeViewerSeat : state.turn);
      evalReport = AI.evaluateState(vis, prefs.aiLevel);
    }

    if (state.phase === 'finished') {
      banner.textContent = state.loserSeat === 0
        ? t('resultLoseTitle')
        : state.loserSeat >= 0
          ? t('resultDoneTitle', { name: seatDisplayName(state.loserSeat) })
          : t('roundOverLabel');
      lbl.textContent = t('roundOverLabel');
    } else {
      const isMyTurn = !curtainOpen && isHumanSeat(state.turn) && state.turn === activeViewerSeat;
      const targetSeat = Core.getDrawTarget(state, state.turn);
      banner.textContent = isMyTurn ? t('yourTurn') : t('seatTurn', { name: seatDisplayName(state.turn) });
      if (targetSeat >= 0) {
        const tc = state.hands[targetSeat].length;
        lbl.textContent = isMyTurn
          ? t('drawFromLabel', { name: seatDisplayName(targetSeat), n: tc })
          : t('waitDrawLabel', { name: seatDisplayName(state.turn) });

        const tMeta = state.handMeta[targetSeat] || [];
        const canClick = isMyTurn && !replayMode;
        for (let i = 0; i < tc; i++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'draw-slot-btn';
          btn.disabled = !canClick;
          btn.setAttribute('aria-label', `${seatDisplayName(targetSeat)} #${i + 1}`);
          const isHot = Boolean(tMeta[i]?.isNewArrival && !tMeta[i]?.shuffledSinceArrival);
          if (isHot) btn.classList.add('hot-slot');

          const slotStat = evalReport && evalReport.targetSeat === targetSeat
            ? evalReport.slots.find(x => x.index === i)
            : null;
          if ((evalReport && evalReport.targetSeat === targetSeat && evalReport.bestSlotIndex === i) || highlightedHintSlot === i) {
            btn.classList.add('eval-best');
          }

          btn.innerHTML = Cards.renderCardSVG(0, { faceDown: true, fourColor: prefs.fourColor });
          const idxSpan = document.createElement('span');
          idxSpan.className = 'slot-idx';
          idxSpan.textContent = String(i + 1);
          btn.append(idxSpan);

          if (isHot) {
            const hot = document.createElement('span');
            hot.className = 'slot-hot-tag';
            hot.textContent = t('hotCornerTag');
            btn.append(hot);
          }
          if (slotStat) {
            const rk = document.createElement('span');
            const pct = Math.round(slotStat.pJoker * 100);
            rk.className = 'slot-risk-tag' + (pct >= 45 ? ' high' : pct <= 12 ? ' safe' : '');
            rk.textContent = pct + '%';
            btn.append(rk);
          }
          if (canClick) {
            btn.onclick = () => executeDraw(state.turn, i);
          }
          fan.append(btn);
        }
      }
    }

    // Last action feedback bar
    evBar.replaceChildren();
    const la = state.lastAction;
    if (la) {
      if (la.type === 'shuffle') {
        evBar.textContent = t('eventShuffled', { actor: seatDisplayName(la.seat) });
      } else if (la.type === 'draw') {
        if (la.paired && la.pair) {
          const txt = document.createElement('span');
          txt.textContent = t('eventDrewPair', {
            actor: seatDisplayName(la.seat),
            target: seatDisplayName(la.target),
            pair: Core.cardLabel(la.pair[0]) + ' + ' + Core.cardLabel(la.pair[1])
          });
          evBar.append(txt);
        } else {
          evBar.textContent = t('eventDrewNoPair', {
            actor: seatDisplayName(la.seat),
            target: seatDisplayName(la.target)
          });
        }
      }
    } else if (state.openingDiscards.length > 0) {
      evBar.textContent = t('openingPairsMsg', { n: state.openingDiscards.length });
    }

    if (evalReport && evalReport.ready) {
      mEval.hidden = false;
      mEval.textContent = evalReport.recommendShuffle
        ? t('hintTextShuffle')
        : t('hintTextSlot', {
          i: evalReport.bestSlotIndex + 1,
          p: Math.round((evalReport.slots[evalReport.bestSlotIndex]?.pJoker || 0) * 100)
        });
    } else {
      mEval.hidden = true;
    }

    const pzBan = $('puzzleBanner');
    if (activePuzzle) {
      pzBan.hidden = false;
      $('puzzleTitle').textContent = t(activePuzzle.titleKey);
    } else {
      pzBan.hidden = true;
    }
  }

  function renderSelfHand() {
    const sc = activeScoreStore();
    const seat = activeViewerSeat >= 0 ? activeViewerSeat : 0;
    const isSpectator = appMode === 'spectate' || curtainOpen;
    const hand = (!isSpectator && Array.isArray(state.hands[seat])) ? state.hands[seat] : [];
    const meta = (!isSpectator && Array.isArray(state.handMeta[seat])) ? state.handMeta[seat] : [];

    $('seat0').classList.toggle('active-turn', state.phase === 'playing' && state.turn === seat && !curtainOpen);
    $('seat0Name').textContent = isSpectator ? t('modeSpectate') : seatDisplayName(seat);
    $('seat0Role').textContent = isSpectator ? '' : t('human');
    $('seat0Count').textContent = String(hand.length);
    $('seat0Score').textContent = String(sc.seats[seat]?.score || 0);

    const statusTag = $('selfStatusTag');
    if (hand.length === 0 && !isSpectator) statusTag.textContent = t('escapedBadge');
    else if (!isSpectator && state.lastShuffleTurn[seat] === state.turnNumber && state.shuffledThisTurn[seat]) statusTag.textContent = t('selfShuffledTip');
    else statusTag.textContent = '';

    const container = $('playerHand');
    container.replaceChildren();
    for (let i = 0; i < hand.length; i++) {
      const cId = hand[i];
      const wrap = document.createElement('div');
      wrap.className = 'hand-card-wrap';
      if (Core.isJokerCard(cId)) wrap.classList.add('is-joker');
      if (meta[i]?.isNewArrival && !meta[i]?.shuffledSinceArrival) wrap.classList.add('is-hot');
      wrap.innerHTML = Cards.renderCardSVG(cId, { fourColor: prefs.fourColor });
      if (meta[i]?.isNewArrival && !meta[i]?.shuffledSinceArrival) {
        const tag = document.createElement('span');
        tag.className = 'slot-hot-tag';
        tag.textContent = t('hotCornerTag');
        wrap.append(tag);
      }
      container.append(wrap);
    }
  }

  // Always update shared toolbar buttons BEFORE any early return!
  function renderActionButtons() {
    const canUndo = (appMode === 'p2p' && !p2pIsHost) ? p2pCanUndo : cursor > 0;
    const canRedo = cursor < snapshots.length - 1;
    const evalAllowed = canUseEvalForViewer();

    for (const id of ['undoBtn', 'mUndoBtn']) {
      if ($(id)) $(id).disabled = !canUndo;
    }
    if ($('redoBtn')) $('redoBtn').disabled = !canRedo;
    for (const id of ['evalToggleBtn', 'mEvalBtn']) {
      const b = $(id);
      if (b) {
        b.disabled = !evalAllowed;
        b.setAttribute('aria-pressed', prefs.evalOn && evalAllowed ? 'true' : 'false');
      }
    }
    for (const id of ['newRoundBtn', 'mNewBtn', 'modeBtn', 'mModeBtn']) {
      if ($(id)) $(id).disabled = false;
    }

    if (!state || curtainOpen || appMode === 'spectate') {
      if ($('shuffleBtn')) {
        $('shuffleBtn').disabled = true;
        $('shuffleBtn').classList.remove('shuffle-nudge');
      }
      if ($('sortBtn')) $('sortBtn').disabled = true;
      return;
    }

    const seat = activeViewerSeat;
    const isPlaying = state.phase === 'playing' && !replayMode;
    const handLen = Array.isArray(state.hands[seat]) ? state.hands[seat].length : 0;
    const canShuffle = isPlaying && state.rules.allowShuffle && handLen >= 2 && !state.shuffledThisTurn[seat];
    $('shuffleBtn').disabled = !canShuffle;
    $('shuffleBtn').classList.toggle('shuffle-nudge', Boolean(canShuffle && shuffleNudgeActive));
    $('sortBtn').disabled = !(isPlaying && handLen >= 2);
    $('sortBtn').textContent = prefs.sortMode === 'rank' ? t('sortSuit') : t('sortRank');
  }

  function renderScoreboard() {
    const sc = activeScoreStore();
    const grid = $('scoreboardGrid');
    grid.replaceChildren();
    $('roundsTag').textContent = t('roundsPlayed', { n: sc.rounds });
    $('scoreScopeNote').textContent = (appMode === 'solo' || appMode === 'puzzle') ? t('scoreSolo') : t('scoreMulti');
    for (let s = 0; s < state.playerCount; s++) {
      const info = sc.seats[s] || { score: 0, escapes: 0, maid: 0 };
      const cell = document.createElement('div');
      cell.className = 'sb-cell';
      const top = document.createElement('div');
      top.className = 'sb-top';
      const nm = document.createElement('span');
      nm.className = 'sb-name';
      nm.textContent = seatDisplayName(s);
      const val = document.createElement('span');
      val.className = 'sb-val' + (info.score > 0 ? ' pos' : info.score < 0 ? ' neg' : '');
      val.textContent = (info.score > 0 ? '+' : '') + info.score;
      top.append(nm, val);
      const sub = document.createElement('div');
      sub.className = 'sb-sub';
      const total = info.escapes + info.maid;
      const pct = total > 0 ? Math.round((info.escapes / total) * 100) : 0;
      sub.textContent = t('escapeRateShort', { p: pct, m: info.maid });
      cell.append(top, sub);
      grid.append(cell);
    }
  }

  function renderTracker() {
    const seat = curtainOpen ? -1 : activeViewerSeat;
    const vis = Core.getVisibleState(state, seat);
    const tr = Core.computeCardTracker(vis);
    $('trackerSummary').textContent = seat >= 0
      ? t('trackerStats', { p: tr.counts.played, m: tr.counts.mine, u: tr.counts.unseen })
      : t('trackerStatsPublic', { p: tr.counts.played, u: tr.counts.unseen + tr.counts.mine });

    const jk = $('jokerRowTracker');
    jk.replaceChildren();
    if (state.rules.deckMode === 'joker53') {
      const pill = document.createElement('span');
      pill.className = 'joker-pill' + (tr.status[Core.CARD_JOKER] === 'mine' ? ' mine' : '');
      pill.textContent = '♛JR · ' + (tr.status[Core.CARD_JOKER] === 'mine' ? t('trackerLegendMine') : t('trackerLegendUnseen'));
      jk.append(pill);
    }

    const mat = $('deckMatrix');
    mat.replaceChildren();
    const corner = document.createElement('div');
    mat.append(corner);
    for (const rank of Cards.FACE_LABELS) {
      const h = document.createElement('div');
      h.className = 'dm-head';
      h.textContent = rank;
      mat.append(h);
    }
    const suitOrder = [3, 2, 1, 0]; // ♠ ♥ ♦ ♣
    for (const s of suitOrder) {
      const sc = document.createElement('div');
      sc.className = 'dm-suit';
      sc.textContent = Cards.SUIT_SYMBOLS[s];
      sc.style.color = Cards.suitColor(s, prefs.fourColor);
      mat.append(sc);
      for (let f = 0; f < 13; f++) {
        const id = s * 13 + f;
        const st = tr.status[id] || 'removed';
        const gKey = state.rules.pairMode === 'sameColor'
          ? (f + ':' + (Core.isRed(id) ? 'R' : 'B'))
          : String(f);
        const isOdd = tr.oddGroupKeys.includes(gKey) && st === 'unseen';
        const cell = document.createElement('div');
        cell.className = 'dm-cell ' + st + (isOdd ? ' odd-cand' : '');
        cell.textContent = Cards.FACE_LABELS[f];
        mat.append(cell);
      }
    }

    const oddBox = $('oddParityBox');
    if (tr.oddGroupKeys.length > 0 && state.rules.deckMode !== 'joker53') {
      const labels = tr.oddGroupKeys.map(k => {
        const parts = k.split(':');
        const rk = Cards.FACE_LABELS[Number(parts[0])] || parts[0];
        return parts[1] ? (rk + (parts[1] === 'R' ? '♥♦' : '♠♣')) : rk;
      });
      oddBox.textContent = t('oddParityTitle', { list: labels.join(', ') });
    } else {
      oddBox.textContent = t('oddParityNone');
    }

    $('pairCountTag').textContent = String(state.discardedPairs.length);
    const dList = $('discardedList');
    dList.replaceChildren();
    if (state.discardedPairs.length === 0) {
      const emp = document.createElement('span');
      emp.className = 'hint-note';
      emp.textContent = t('noPairsYet');
      dList.append(emp);
    } else {
      for (const d of state.discardedPairs.slice().reverse()) {
        const chip = document.createElement('span');
        chip.className = 'pair-chip';
        chip.textContent = Core.cardLabel(d.cards[0]) + ' ' + Core.cardLabel(d.cards[1]);
        dList.append(chip);
      }
    }
  }

  function renderMoveLog() {
    const ol = $('moveLog');
    ol.replaceChildren();
    const canStepReplay = snapshots.length > 1 && (replayMode || state.phase === 'finished');
    const rBar = $('replayBar');
    if (rBar) {
      rBar.hidden = !canStepReplay;
      if (canStepReplay) {
        const lastIdx = snapshots.length - 1;
        $('replayStepTag').textContent = `${cursor} / ${lastIdx}`;
        $('replayFirstBtn').disabled = cursor <= 0;
        $('replayPrevBtn').disabled = cursor <= 0;
        $('replayNextBtn').disabled = cursor >= lastIdx;
        $('replayLastBtn').disabled = cursor >= lastIdx;
      }
    }

    const logSource = (replayMode && snapshots.length > 0)
      ? snapshots[snapshots.length - 1]
      : state;
    if (logSource.openingDiscards.length > 0) {
      const li = document.createElement('li');
      li.textContent = t('logOpening', { n: logSource.openingDiscards.length });
      if (replayMode && cursor === 0) li.classList.add('active-step');
      if (snapshots.length > 1) li.onclick = () => jumpToSnapshot(0);
      ol.append(li);
    }
    for (let idx = 0; idx < logSource.moveLog.length; idx++) {
      const m = logSource.moveLog[idx];
      const li = document.createElement('li');
      if (m.type === 'shuffle') {
        li.textContent = t(m.sort ? 'logSort' : 'logShuffle', { actor: seatDisplayName(m.seat) });
      } else if (m.paired && m.pair) {
        li.textContent = t('logDrawPair', {
          actor: seatDisplayName(m.seat),
          target: seatDisplayName(m.target),
          i: m.index + 1,
          pair: Core.cardLabel(m.pair[0]) + '+' + Core.cardLabel(m.pair[1])
        });
      } else {
        li.textContent = t('logDrawKeep', {
          actor: seatDisplayName(m.seat),
          target: seatDisplayName(m.target),
          i: m.index + 1
        });
      }
      const stepIdx = idx + 1;
      if (replayMode && cursor === stepIdx) li.classList.add('active-step');
      if (snapshots.length > stepIdx) {
        li.onclick = () => jumpToSnapshot(stepIdx);
      }
      ol.append(li);
    }
    if (!replayMode) ol.scrollTop = ol.scrollHeight;
  }

  function renderEvalPanel() {
    const pill = $('evalStatusTag');
    const body = $('evalBody');
    body.replaceChildren();
    const allowed = canUseEvalForViewer();
    if (!allowed) {
      pill.disabled = true;
      pill.setAttribute('aria-pressed', 'false');
      pill.textContent = t('evalLocked');
      pill.className = 'status-pill status-pill-btn';
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalLocked');
      body.append(p);
      return;
    }
    pill.disabled = false;
    if (!prefs.evalOn) {
      pill.setAttribute('aria-pressed', 'false');
      pill.textContent = t('evalOff');
      pill.className = 'status-pill status-pill-btn';
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalPrompt');
      body.append(p);
      return;
    }
    pill.setAttribute('aria-pressed', 'true');
    pill.textContent = t('evalOn');
    pill.className = 'status-pill status-pill-btn on';
    if (state.phase !== 'playing') {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('roundOverLabel');
      body.append(p);
      return;
    }

    const vis = Core.getVisibleState(state, activeViewerSeat >= 0 ? activeViewerSeat : state.turn);
    const ev = AI.evaluateState(vis, prefs.aiLevel);
    if (!ev.ready) return;

    const sum = document.createElement('div');
    sum.className = 'eval-summary';
    sum.innerHTML = `<span>${t('evalEscapeEst', { n: prefs.aiLevel })}</span><strong class="eval-rate">${ev.escapeRate}%</strong>`;
    body.append(sum);

    if (ev.holdingJoker) {
      const w = document.createElement('div');
      w.className = 'eval-warn';
      w.textContent = t('evalHoldingJoker');
      body.append(w);
    }
    if (ev.recommendShuffle) {
      const w = document.createElement('div');
      w.className = 'eval-warn';
      w.textContent = t('evalShuffleAdvice');
      body.append(w);
    }

    const ul = document.createElement('ul');
    ul.className = 'eval-slot-list';
    for (const s of ev.slots) {
      const li = document.createElement('li');
      const isBest = ev.recommendedIndices.includes(s.index);
      const riskPct = Math.round(s.pJoker * 100);
      const pairPct = Math.round(s.pPair * 100);
      li.className = 'eval-slot-item' + (isBest ? ' best' : riskPct >= 45 ? ' risky' : '');
      const left = document.createElement('span');
      let badge = '';
      if (s.tag === 'knownJoker') badge = ' · ' + t('evalKnownJoker');
      else if (s.tag === 'knownPair') badge = ' · ' + t('evalKnownPair');
      else if (s.tag === 'knownSafe') badge = ' · ' + t('evalKnownSafe');
      else if (s.isHot) badge = ' · ' + t('evalHotBadge');
      left.textContent = t('evalSlotRow', { i: s.index + 1 }) + badge;
      const right = document.createElement('span');
      right.textContent = `${t('evalRiskPct', { p: riskPct })} · ${t('evalPairPct', { p: pairPct })}`;
      li.append(left, right);
      li.onclick = () => {
        if (isHumanSeat(state.turn) && state.turn === activeViewerSeat) {
          highlightedHintSlot = s.index;
          switchTab('table');
          renderCenterArena();
        }
      };
      ul.append(li);
    }
    body.append(ul);
  }

  function renderResultOverlay() {
    const ov = $('roundResult');
    if (!state || state.phase !== 'finished' || replayMode || resultDismissed) {
      ov.hidden = true;
      return;
    }
    ov.hidden = false;
    $('resultHeadline').textContent = state.loserSeat === 0
      ? t('resultLoseTitle')
      : state.finishOrder.includes(0) && appMode === 'solo'
        ? t('resultWinTitle')
        : state.loserSeat >= 0
          ? t('resultDoneTitle', { name: seatDisplayName(state.loserSeat) })
          : t('roundOverLabel');
    $('resultSub').textContent = t('resultLoserSub');

    const rev = $('resultReveal');
    rev.replaceChildren();
    if (state.loserSeat >= 0 && state.hands[state.loserSeat]?.length) {
      const box = document.createElement('div');
      box.className = 'reveal-item';
      const cardDiv = document.createElement('div');
      cardDiv.className = 'reveal-card-box';
      cardDiv.innerHTML = Cards.renderCardSVG(state.hands[state.loserSeat][0], { fourColor: prefs.fourColor });
      const cap = document.createElement('span');
      cap.textContent = t('resultLoserCardLabel');
      box.append(cardDiv, cap);
      rev.append(box);
    }
    if (state.removedCard !== null) {
      const box = document.createElement('div');
      box.className = 'reveal-item';
      const cardDiv = document.createElement('div');
      cardDiv.className = 'reveal-card-box';
      cardDiv.innerHTML = Cards.renderCardSVG(state.removedCard, { fourColor: prefs.fourColor });
      const cap = document.createElement('span');
      cap.textContent = t('resultRemovedCardLabel');
      box.append(cardDiv, cap);
      rev.append(box);
    }

    const cr = $('resultCrypto');
    if (p2pCryptoVerified) {
      cr.hidden = false;
      cr.textContent = p2pCryptoVerified.ok
        ? t('resultCryptoVerified', { n: p2pCryptoVerified.count })
        : t('resultCryptoFailed');
    } else {
      cr.hidden = true;
    }

    const rs = $('resultScores');
    rs.replaceChildren();
    for (let s = 0; s < state.playerCount; s++) {
      const row = document.createElement('div');
      row.className = 'rs-row';
      const rankIdx = state.finishOrder.indexOf(s);
      const rankTxt = rankIdx >= 0 ? t('resultEscapedRank', { r: rankIdx + 1 }) : t('resultMaidRank');
      const d = state.roundDeltas[s] || 0;
      row.innerHTML = `<span>${seatDisplayName(s)} (${rankTxt})</span><span>${d > 0 ? '+' + d : d}</span>`;
      rs.append(row);
    }
  }

  function renderAll() {
    if (!state) return;
    renderRuleTag();
    renderOpponents();
    renderCenterArena();
    renderSelfHand();
    renderActionButtons();
    renderScoreboard();
    renderTracker();
    renderMoveLog();
    renderEvalPanel();
    renderResultOverlay();
  }

  // Mode dialog population
  function buildSeatConfigUI() {
    const box = $('seatConfigBox');
    box.replaceChildren();
    const pc = Number($('playerCountSelect').value) || 4;
    for (let s = 0; s < pc; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = t('seatLabel', { n: s + 1 });
      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.dataset.seatIdx = String(s);
      const hOpt = document.createElement('option');
      hOpt.value = 'human';
      hOpt.textContent = t('seatHuman');
      sel.append(hOpt);
      for (let lv = 1; lv <= 6; lv++) {
        const opt = document.createElement('option');
        opt.value = 'ai:' + lv;
        opt.textContent = t('seatAiLv', { n: lv });
        sel.append(opt);
      }
      const cur = seatConfig[s] || { role: s === 0 ? 'human' : 'ai', level: prefs.aiLevel };
      sel.value = cur.role === 'human' ? 'human' : ('ai:' + (cur.level || 4));
      row.append(lbl, sel);
      box.append(row);
    }
  }

  function syncModeDialogFromState(forceMode) {
    const targetMode = forceMode || (appMode === 'puzzle' || appMode === 'spectate' ? 'solo' : appMode);
    for (const b of document.querySelectorAll('#modeSegRow .seg-btn')) {
      b.classList.toggle('active', b.dataset.mode === targetMode);
    }
    $('playerCountSelect').value = String(prefs.rules.playerCount);
    $('rDeckMode').value = prefs.rules.deckMode;
    $('rPairMode').value = prefs.rules.pairMode;
    $('rDrawDir').value = prefs.rules.drawDirection;
    $('rAllowShuffle').checked = Boolean(prefs.rules.allowShuffle);
    $('assistPolicySelect').value = assistPolicy;
    const preset = Core.detectPreset(prefs.rules);
    for (const b of document.querySelectorAll('#presetSegRow .seg-btn')) {
      b.classList.toggle('active', b.dataset.preset === preset);
    }
    $('p2pLobbyBox').hidden = targetMode !== 'p2p';
    buildSeatConfigUI();
  }

  // P2P room lifecycle
  function closeTransport() {
    cleanup({ closeNet: true });
    $('p2pRoomInfo').hidden = true;
    $('p2pLeaveRow').hidden = true;
  }

  function updateRoomInfoUI() {
    const el = $('p2pRoomInfo');
    if (!transport) { el.hidden = true; return; }
    el.hidden = false;
    const connectedPlayers = 1 + p2pPeerSeats.size;
    el.textContent = t('roomCodeLabel', {
      code: p2pRoomCode,
      p: connectedPlayers,
      t: prefs.rules.playerCount,
      s: transport.spectatorIds.size
    });
    $('p2pLeaveRow').hidden = false;
  }

  function setupP2P(role, code) {
    closeTransport();
    const tMode = $('p2pTransportSelect').value || 'webrtc';
    const isHost = role === 'host';
    p2pIsHost = isHost;
    p2pRoomCode = isHost ? P2P.genRoomCode() : P2P.normalizeRoomCode(code);
    if (!isHost && p2pRoomCode.length !== 4) {
      showToast(t('roomInvalidCode'));
      return;
    }
    transport = new P2P.PeerTransport({
      mode: tMode,
      roomCode: p2pRoomCode,
      isHost,
      role: role === 'spectator' ? 'spectator' : 'player',
      onStatus: (st, detail) => {
        if (st === 'ready') {
          updateRoomInfoUI();
          if (isHost) {
            appMode = 'p2p';
            p2pMySeat = 0;
            seatConfig[0].role = 'human';
            startP2PRound();
            showToast(t('roomWaiting', { code: p2pRoomCode }), 2800);
          }
        } else if (st === 'rejected') {
          showToast(t('roomFull'));
          closeTransport();
        } else if (st === 'error') {
          showToast(String(detail || 'Network error'));
        }
      },
      onPeerJoin: (peerId, joinRole) => {
        if (!isHost) return;
        if (joinRole === 'spectator') {
          updateRoomInfoUI();
          broadcastP2PState();
          return;
        }
        // Assign next AI/open seat to joining human player
        let assigned = -1;
        for (let s = 1; s < prefs.rules.playerCount; s++) {
          if (![...p2pPeerSeats.values()].includes(s)) { assigned = s; break; }
        }
        if (assigned === -1) {
          transport.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
          return;
        }
        p2pPeerSeats.set(peerId, assigned);
        seatConfig[assigned].role = 'human';
        clearAiTimer();
        p2pControllerEpoch += 1;
        if (state) state.controllerEpoch = p2pControllerEpoch;
        if (p2pReconnectTimers.has(assigned)) {
          clearTimeout(p2pReconnectTimers.get(assigned));
          p2pReconnectTimers.delete(assigned);
        }
        updateRoomInfoUI();
        broadcastP2PState();
        renderAll();
        maybeScheduleAI();
      },
      onPeerLeave: (peerId, reason) => {
        if (!isHost) return;
        const seat = p2pPeerSeats.get(peerId);
        if (seat === undefined) { updateRoomInfoUI(); return; }
        p2pPeerSeats.delete(peerId);
        clearAiTimer();
        p2pControllerEpoch += 1;
        if (state) state.controllerEpoch = p2pControllerEpoch;
        if (reason === 'voluntary') {
          seatConfig[seat].role = 'ai';
          showToast(t('handoverDone'));
          updateRoomInfoUI();
          broadcastP2PState();
          maybeScheduleAI();
        } else {
          showToast(t('peerDisconnected', { name: seatDisplayName(seat) }), 3200);
          const roundSnapshotRef = state;
          const tm = setTimeout(() => {
            p2pReconnectTimers.delete(seat);
            if (!p2pIsHost || appMode !== 'p2p' || state !== roundSnapshotRef) return;
            seatConfig[seat].role = 'ai';
            p2pControllerEpoch += 1;
            if (state && state.phase === 'playing') {
              clearAiTimer();
              state.phase = 'finished';
              state.turn = -1;
              if (!state.finishOrder.includes(seat)) {
                state.loserSeat = seat;
              }
              state.roundDeltas = Core.computeRoundDeltas(state.playerCount, state.finishOrder, state.loserSeat);
              recordScoreIfFinished();
              showToast(t('peerTimeoutSettled'), 3200);
              broadcastP2PState();
              renderAll();
            }
          }, P2P.RECONNECT_WINDOW_MS);
          p2pReconnectTimers.set(seat, tm);
        }
      },
      onMessage: (msg, fromPeer) => {
        if (!msg || typeof msg !== 'object') return;
        if (isHost) {
          const senderSeat = p2pPeerSeats.get(fromPeer);
          if (!Number.isInteger(senderSeat)) return;
          if (typeof msg.roundNo === 'number' && msg.roundNo !== p2pRoundNo) return;
          if (typeof msg.reqId === 'string' && msg.reqId) {
            if (p2pHostSeenReqIds.has(msg.reqId)) return;
            p2pHostSeenReqIds.set(msg.reqId, Date.now());
            if (p2pHostSeenReqIds.size > 512) {
              const firstKey = p2pHostSeenReqIds.keys().next().value;
              p2pHostSeenReqIds.delete(firstKey);
            }
          }
          if (msg.type === 'req_draw' && senderSeat === msg.seat) {
            if (typeof msg.turnNumber === 'number' && state && msg.turnNumber !== state.turnNumber) return;
            executeDraw(msg.seat, msg.index, true);
          } else if (msg.type === 'req_shuffle' && senderSeat === msg.seat) {
            if (typeof msg.turnNumber === 'number' && state && msg.turnNumber !== state.turnNumber) return;
            executeShuffle(msg.seat, true);
          } else if (msg.type === 'req_new_round') {
            startP2PRound();
          } else if (msg.type === 'undo_request') {
            $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(senderSeat) });
            pendingUndoFrom = fromPeer;
            $('undoReqDialog').showModal();
          } else if (msg.type === 'undo_response' && (pendingUndoFrom === fromPeer || p2pAwaitingUndoReply)) {
            pendingUndoFrom = null;
            p2pAwaitingUndoReply = false;
            if (msg.accepted) applyUndoStep();
            else showToast(t('undoDeclined'));
          }
          return;
        }
        // Guest or spectator message handling
        if (msg.type === 'omd_private_sync' && msg.state) {
          const mRound = Number.isInteger(msg.roundNo) ? msg.roundNo : 0;
          const mSeq = Number.isInteger(msg.seq) ? msg.seq : 0;
          if (mRound < p2pRoundNo) return;
          if (mRound === p2pRoundNo && mSeq <= p2pSyncedSeq) return;
          p2pRoundNo = mRound;
          p2pSyncedSeq = mSeq;
          clearPendingActionLock();
          appMode = 'p2p';
          p2pMySeat = msg.seat;
          activeViewerSeat = msg.seat;
          state = msg.state;
          p2pCanUndo = Boolean(msg.canUndo);
          if (Array.isArray(msg.seatConfig)) seatConfig = msg.seatConfig;
          if (msg.assistPolicy) assistPolicy = msg.assistPolicy;
          if (msg.proofBundle && MP) {
            const vr = MP.verifyProofBundle(msg.proofBundle);
            p2pCryptoVerified = { ok: vr.ok, count: msg.cryptoProof?.count || Core.totalDeckSize(state.rules) };
          } else {
            p2pCryptoVerified = msg.cryptoProof || null;
          }
          renderAll();
        } else if (msg.type === 'state_sync' && msg.state) {
          const mRound = Number.isInteger(msg.roundNo) ? msg.roundNo : 0;
          const mSeq = Number.isInteger(msg.seq) ? msg.seq : 0;
          if (mRound < p2pRoundNo) return;
          if (mRound === p2pRoundNo && mSeq <= p2pSyncedSeq) return;
          p2pRoundNo = mRound;
          p2pSyncedSeq = mSeq;
          clearPendingActionLock();
          appMode = 'spectate';
          activeViewerSeat = -1;
          state = msg.state;
          p2pCanUndo = false;
          if (Array.isArray(msg.seatConfig)) seatConfig = msg.seatConfig;
          if (msg.assistPolicy) assistPolicy = msg.assistPolicy;
          if (msg.proofBundle && MP) {
            const vr = MP.verifyProofBundle(msg.proofBundle);
            p2pCryptoVerified = { ok: vr.ok, count: msg.cryptoProof?.count || Core.totalDeckSize(state.rules) };
          } else {
            p2pCryptoVerified = msg.cryptoProof || null;
          }
          renderAll();
          showToast(t('spectateNotice'), 2200);
        } else if (msg.type === 'undo_request') {
          $('undoReqDesc').textContent = t('undoRequestDesc', { name: seatDisplayName(msg.fromSeat) });
          pendingUndoFrom = 'host';
          $('undoReqDialog').showModal();
        }
      }
    });
    transport.start();
  }

  // Share dialog + QR SVG
  function buildShareUrl() {
    const base = location.origin + location.pathname;
    const params = new URLSearchParams();
    params.set('lang', currentLang);
    if (p2pRoomCode) {
      params.set('room', p2pRoomCode);
      return base + '?' + params.toString();
    }
    if (activePuzzle) {
      return base + '?' + params.toString() + '#puzzle=' + encodeURIComponent(activePuzzle.id);
    }
    const r = state ? state.rules : prefs.rules;
    const frag = new URLSearchParams({
      n: String(r.playerCount),
      d: r.deckMode,
      p: r.pairMode,
      dir: r.drawDirection,
      sh: r.allowShuffle ? '1' : '0'
    });
    return base + '?' + params.toString() + '#' + frag.toString();
  }

  function openShareDialog() {
    const url = buildShareUrl();
    $('shareUrlInput').value = url;
    $('shareDesc').textContent = p2pRoomCode
      ? t('shareRoomDesc')
      : activePuzzle ? t('sharePuzzleDesc') : t('shareDefaultDesc');
    const qrBox = $('shareQrBox');
    qrBox.replaceChildren();
    if (typeof window.QrEncode === 'function') {
      qrBox.innerHTML = window.QrEncode(url, 'M').toSvg({ pixelSize: 184, margin: 2 });
    }
    $('shareNativeBtn').hidden = typeof navigator.share !== 'function';
    $('shareDialog').showModal();
  }

  function copyText(txt) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt)
          .then(() => showToast(t('copied')))
          .catch(() => showToast(t('copyFailed')));
        return;
      }
    } catch {
      // fallthrough to toast
    }
    showToast(t('copyFailed'));
  }

  function buildPuzzleDialog() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of Core.PUZZLES) {
      const card = document.createElement('div');
      card.className = 'puzzle-item';
      const h = document.createElement('h3');
      h.textContent = t(pz.titleKey);
      const p = document.createElement('p');
      p.textContent = t(pz.descKey);
      const act = document.createElement('div');
      act.className = 'puzzle-item-actions';
      const playB = document.createElement('button');
      playB.type = 'button';
      playB.className = 'mini-btn';
      playB.textContent = t('applyStart');
      playB.onclick = () => {
        $('puzzleDialog').close();
        startNewRound({ puzzleId: pz.id, keepPuzzle: true });
      };
      const shareB = document.createElement('button');
      shareB.type = 'button';
      shareB.className = 'mini-btn';
      shareB.textContent = t('share');
      shareB.onclick = () => {
        $('puzzleDialog').close();
        startNewRound({ puzzleId: pz.id, keepPuzzle: true });
        openShareDialog();
      };
      act.append(playB, shareB);
      card.append(h, p, act);
      list.append(card);
    }
  }

  function bindEvents() {
    // Language & AI Level
    $('language').onchange = ev => {
      prefs.langMode = ev.target.value;
      saveJson(STORAGE_PREFS, prefs);
      applyLanguage();
    };
    $('levelSelect').onchange = ev => {
      const lv = Number(ev.target.value) || 4;
      prefs.aiLevel = lv;
      for (let s = 1; s < 4; s++) {
        if (seatConfig[s]?.role === 'ai') seatConfig[s].level = lv;
      }
      saveJson(STORAGE_PREFS, prefs);
      renderAll();
    };

    // Share & Help
    $('shareBtn').onclick = openShareDialog;
    $('resultShareBtn').onclick = openShareDialog;
    $('shareCopyLinkBtn').onclick = () => copyText($('shareUrlInput').value);
    $('shareCopyRecordBtn').onclick = () => {
      if ((appMode === 'p2p' && !p2pIsHost || appMode === 'spectate') && state.phase !== 'finished') {
        showToast(t('p2pNoMidExport'));
        return;
      }
      copyText(Core.serializeRecord(state, [0, 1, 2, 3].slice(0, state.playerCount).map(seatDisplayName)));
    };
    $('shareNativeBtn').onclick = async () => {
      if (typeof navigator.share !== 'function') return;
      try {
        await navigator.share({ title: t('appTitle'), url: $('shareUrlInput').value });
      } catch { /* user cancelled */ }
    };

    $('help').onclick = () => $('helpDialog').showModal();
    for (const btn of document.querySelectorAll('.dialog-close, [data-close]')) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.close;
        if (id && $(id)?.open) $(id).close();
      });
    }

    // Appearance prefs sync (unified in Help dialog)
    $('helpFeltSelect').onchange = ev => {
      prefs.felt = ev.target.value;
      saveJson(STORAGE_PREFS, prefs);
      applyThemeAndPrefs();
    };
    $('helpFourColor').onchange = ev => {
      prefs.fourColor = Boolean(ev.target.checked);
      saveJson(STORAGE_PREFS, prefs);
      applyThemeAndPrefs();
      renderAll();
    };

    // Tabs (desktop side & mobile bottom)
    for (const btn of document.querySelectorAll('.mobile-tabs .tab-btn')) {
      btn.onclick = () => switchTab(btn.dataset.tabTarget);
    }
    for (const btn of document.querySelectorAll('.side-tabs .side-tab-btn')) {
      btn.onclick = () => switchSideTab(btn.dataset.sideTarget);
    }

    // Hand actions
    $('shuffleBtn').onclick = () => executeShuffle(activeViewerSeat);
    $('sortBtn').onclick = () => {
      if (!state || state.phase !== 'playing') return;
      const seat = activeViewerSeat;
      prefs.sortMode = prefs.sortMode === 'rank' ? 'suit' : 'rank';
      saveJson(STORAGE_PREFS, prefs);
      const sorted = prefs.sortMode === 'rank'
        ? Core.sortHandByRank(state.hands[seat])
        : Core.sortHandBySuit(state.hands[seat]);
      const res = Core.reorderHand(state, seat, sorted);
      if (res.ok) {
        commitSnapshot(res.state);
        renderAll();
      }
    };
    $('puzzleHintBtn').onclick = () => {
      if (activePuzzle) showToast(t(activePuzzle.descKey), 3000);
    };

    // Replay step controls
    $('replayFirstBtn').onclick = () => jumpToSnapshot(0);
    $('replayPrevBtn').onclick = () => jumpToSnapshot(cursor - 1);
    $('replayNextBtn').onclick = () => jumpToSnapshot(cursor + 1);
    $('replayLastBtn').onclick = () => jumpToSnapshot(snapshots.length - 1);

    // Toolbar & Mobile actions
    function requestNewRound(skipConfirm) {
      if (appMode === 'p2p' && !p2pIsHost) {
        transport?.sendTo(transport.hostPeerId, { type: 'req_new_round', seat: p2pMySeat });
        showToast(t('reqNewRoundSent'));
        return;
      }
      if (!skipConfirm && state && state.phase === 'playing' && state.moveLog.length > 0 && appMode !== 'puzzle') {
        $('confirmNewDialog').showModal();
        return;
      }
      if (appMode === 'p2p' && p2pIsHost) startP2PRound();
      else startNewRound();
    }

    for (const id of ['undoBtn', 'mUndoBtn']) $(id).onclick = handleUndoClick;
    $('redoBtn').onclick = handleRedoClick;
    function toggleEval(keepView) {
      if (!canUseEvalForViewer()) {
        showToast(t('evalLocked'));
        return;
      }
      prefs.evalOn = !prefs.evalOn;
      saveJson(STORAGE_PREFS, prefs);
      if (prefs.evalOn && !keepView) {
        switchSideTab('eval');
        if (window.innerWidth <= 959) switchTab('eval');
      }
      renderAll();
    }
    for (const id of ['evalToggleBtn', 'mEvalBtn']) {
      $(id).onclick = () => toggleEval(false);
    }
    $('evalStatusTag').onclick = () => toggleEval(true);
    $('resultCloseBtn').onclick = () => {
      resultDismissed = true;
      renderResultOverlay();
    };
    for (const id of ['newRoundBtn', 'mNewBtn']) {
      $(id).onclick = () => requestNewRound(false);
    }
    $('confirmNewOkBtn').onclick = () => {
      $('confirmNewDialog').close();
      requestNewRound(true);
    };
    $('resultNextBtn').onclick = () => requestNewRound(true);
    $('resultReplayBtn').onclick = () => {
      replayMode = true;
      $('roundResult').hidden = true;
      switchSideTab('record');
      if (window.innerWidth <= 959) switchTab('record');
      renderAll();
    };
    for (const id of ['modeBtn', 'mModeBtn']) {
      $(id).onclick = () => {
        syncModeDialogFromState();
        $('modeDialog').showModal();
      };
    }

    // Score reset
    $('resetScoreBtn').onclick = () => {
      if (appMode === 'solo' || appMode === 'puzzle') soloScores = emptyScores();
      else multiScores = emptyScores();
      saveScores();
      renderAll();
      showToast(t('scoresReset'));
    };

    // Curtain reveal
    $('curtainRevealBtn').onclick = () => {
      curtainOpen = false;
      syncBodyCurtain();
      renderAll();
    };

    // Undo consent modal
    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (appMode === 'p2p' && pendingUndoFrom) {
        if (pendingUndoFrom === 'host') transport?.sendTo(transport.hostPeerId, { type: 'undo_response', accepted: true });
        else transport?.sendTo(pendingUndoFrom, { type: 'undo_response', accepted: true });
      }
      applyUndoStep();
    };
    $('undoDeclineBtn').onclick = () => {
      $('undoReqDialog').close();
      if (appMode === 'p2p' && pendingUndoFrom) {
        if (pendingUndoFrom === 'host') transport?.sendTo(transport.hostPeerId, { type: 'undo_response', accepted: false });
        else transport?.sendTo(pendingUndoFrom, { type: 'undo_response', accepted: false });
      }
      showToast(t('undoDeclined'));
    };

    // Mode dialog interactions
    for (const btn of document.querySelectorAll('#modeSegRow .seg-btn')) {
      btn.onclick = () => {
        for (const x of document.querySelectorAll('#modeSegRow .seg-btn')) x.classList.remove('active');
        btn.classList.add('active');
        $('p2pLobbyBox').hidden = btn.dataset.mode !== 'p2p';
        if (btn.dataset.mode === 'local') {
          const pc = Number($('playerCountSelect').value) || 4;
          const hCount = seatConfig.slice(0, pc).filter(s => s?.role === 'human').length;
          if (hCount < 2 && pc >= 2) {
            seatConfig[0] = { role: 'human', level: prefs.aiLevel };
            seatConfig[1] = { role: 'human', level: prefs.aiLevel };
            buildSeatConfigUI();
          }
        }
      };
    }
    $('playerCountSelect').onchange = buildSeatConfigUI;
    for (const btn of document.querySelectorAll('#presetSegRow .seg-btn')) {
      btn.onclick = () => {
        const p = Core.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        $('rDeckMode').value = p.deckMode;
        $('rPairMode').value = p.pairMode;
        $('rDrawDir').value = p.drawDirection;
        $('rAllowShuffle').checked = p.allowShuffle;
        for (const x of document.querySelectorAll('#presetSegRow .seg-btn')) x.classList.remove('active');
        btn.classList.add('active');
      };
    }
    $('applyModeBtn').onclick = () => {
      const selectedMode = document.querySelector('#modeSegRow .seg-btn.active')?.dataset.mode || 'solo';
      const pc = Number($('playerCountSelect').value) || 4;
      prefs.rules = Core.normalizeRules({
        playerCount: pc,
        deckMode: $('rDeckMode').value,
        pairMode: $('rPairMode').value,
        drawDirection: $('rDrawDir').value,
        allowShuffle: $('rAllowShuffle').checked
      });
      assistPolicy = $('assistPolicySelect').value || 'off';
      for (const sel of document.querySelectorAll('#seatConfigBox select')) {
        const idx = Number(sel.dataset.seatIdx);
        const val = sel.value;
        if (val === 'human') seatConfig[idx] = { role: 'human', level: prefs.aiLevel };
        else seatConfig[idx] = { role: 'ai', level: Number(val.split(':')[1]) || 4 };
      }
      saveJson(STORAGE_PREFS, prefs);
      $('modeDialog').close();
      if (selectedMode === 'p2p') {
        if (!transport) setupP2P('host');
        else startP2PRound();
        return;
      }
      closeTransport();
      appMode = selectedMode;
      startNewRound();
    };

    $('createRoomBtn').onclick = () => {
      prefs.rules = Core.normalizeRules({
        playerCount: Number($('playerCountSelect').value) || 4,
        deckMode: $('rDeckMode').value,
        pairMode: $('rPairMode').value,
        drawDirection: $('rDrawDir').value,
        allowShuffle: $('rAllowShuffle').checked
      });
      setupP2P('host');
    };
    $('joinRoomBtn').onclick = () => setupP2P('guest', $('joinRoomInput').value);
    $('spectateBtn').onclick = () => setupP2P('spectator', $('joinRoomInput').value);
    $('leaveToAiBtn').onclick = () => {
      if (transport) { transport.leaveVoluntarily(); closeTransport(); }
      resetRemoteSeatsToAi();
      appMode = 'solo';
      startNewRound();
    };
    $('disconnectBtn').onclick = () => {
      closeTransport();
      resetRemoteSeatsToAi();
      appMode = 'solo';
      startNewRound();
    };

    // Record I/O dialog
    $('ioBtn').onclick = () => {
      if ((appMode === 'p2p' && !p2pIsHost || appMode === 'spectate') && state.phase !== 'finished') {
        showToast(t('p2pNoMidExport'));
        return;
      }
      const names = [];
      for (let s = 0; s < state.playerCount; s++) names.push(seatDisplayName(s));
      $('ioTextarea').value = Core.serializeRecord(state, names);
      $('ioStatus').textContent = '';
      $('ioDialog').showModal();
    };
    $('ioCopyBtn').onclick = () => copyText($('ioTextarea').value);
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', u);
      a.download = 'old-maid-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1000);
    };
    $('ioImportBtn').onclick = () => {
      const parsed = Core.parseRecord($('ioTextarea').value);
      if (!parsed.ok) {
        $('ioStatus').textContent = t('recordError', { err: parsed.error });
        return;
      }
      clearAiTimer();
      clearReconnectTimers();
      clearPendingActionLock();
      activePuzzle = null;
      curtainOpen = false;
      syncBodyCurtain();
      state = parsed.state;
      snapshots = parsed.snapshots;
      cursor = snapshots.length - 1;
      prefs.rules = Object.assign({}, state.rules);
      activeViewerSeat = 0;
      scoredCurrentRound = state.phase === 'finished';
      replayMode = state.phase === 'finished';
      resultDismissed = false;
      $('ioStatus').textContent = t('recordLoaded');
      $('ioDialog').close();
      renderAll();
      showToast(t('recordLoaded'));
    };

    // Puzzle dialog
    $('puzzleBtn').onclick = () => {
      buildPuzzleDialog();
      $('puzzleDialog').showModal();
    };

    // Fatal escape buttons (never use forbidden reload token)
    $('fatalResetBtn').onclick = () => {
      storageRemove(STORAGE_PREFS);
      storageRemove(STORAGE_SCORES_SOLO);
      storageRemove(STORAGE_SCORES_MULTI);
      location.replace(location.href);
    };
    $('fatalReloadBtn').onclick = () => location.replace(location.href);

    // Keyboard shortcut '?' opens Help, Esc closes dialogs
    document.addEventListener('keydown', ev => {
      if (ev.key === '?' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        if (!$('helpDialog').open) $('helpDialog').showModal();
      }
    });
  }

  function applyUrlParams() {
    const hash = location.hash ? location.hash.slice(1) : '';
    const sp = new URLSearchParams(hash);
    if (sp.has('puzzle')) {
      startNewRound({ puzzleId: sp.get('puzzle'), keepPuzzle: true });
      return true;
    }
    if (sp.has('d') || sp.has('p') || sp.has('n')) {
      prefs.rules = Core.normalizeRules({
        playerCount: sp.get('n') || prefs.rules.playerCount,
        deckMode: sp.get('d') || prefs.rules.deckMode,
        pairMode: sp.get('p') || prefs.rules.pairMode,
        drawDirection: sp.get('dir') || prefs.rules.drawDirection,
        allowShuffle: sp.get('sh') !== '0'
      });
    }
    const qs = new URLSearchParams(location.search);
    if (qs.has('room')) {
      $('joinRoomInput').value = P2P.normalizeRoomCode(qs.get('room'));
      setTimeout(() => {
        syncModeDialogFromState('p2p');
        $('modeDialog').showModal();
        $('joinRoomBtn')?.focus();
      }, 250);
    }
    return false;
  }

  function init() {
    buildLanguageSelect();
    applyThemeAndPrefs();
    bindEvents();
    applyLanguage();
    if (!applyUrlParams()) {
      startNewRound();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
