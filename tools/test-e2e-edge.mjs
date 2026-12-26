// Gate 6: Real Headless Microsoft Edge CDP Dual-Viewport, Button Liveness Audit, Offline HTML, RTL/DE & Dual-Tab P2P E2E
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { isAllowedPreviewFile } from './preview.mjs';

const require = createRequire(import.meta.url);
const Core = require('../old-maid-core.js');

function buildOneDrawLeftRecord() {
  for (let seed = 1; seed < 200; seed++) {
    let st = Core.buildInitialState(
      { playerCount: 2, deckMode: 'joker53', pairMode: 'any', drawDirection: 'prev', allowShuffle: true },
      { seed, startingSeat: 0 }
    );
    let prev = null;
    for (let step = 0; step < 200 && st.phase === 'playing'; step++) {
      prev = st;
      const res = Core.drawCard(st, st.turn, 0);
      if (!res.ok) break;
      st = res.state;
    }
    if (st.phase === 'finished' && prev && prev.phase === 'playing' && prev.turn === 0) {
      return Core.serializeRecord(prev, ['South (You)', 'North']);
    }
  }
  throw new Error('Could not find a 1-draw-left record with seat 0 to move');
}

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge binary found for E2E.');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(join(rootDir, file));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(data);
        return;
      } catch { /* fallthrough */ }
    }
    res.writeHead(404).end();
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params?.exceptionDetails?.text || 'exception');
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.consoleErrors.push(JSON.stringify(msg.params.args));
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
const rootDir = resolve('.');
const { server, url } = await startStaticServer(rootDir);
const userData = mkdtempSync(join(tmpdir(), 'omd-edge-'));
const debugPort = 9420 + Math.floor(Math.random() * 350);
const proc = spawn(BROWSER, [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userData}`,
  'about:blank'
], { stdio: 'ignore' });

const openClients = [];

async function getJSON(u) {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch { /* retry */ }
    await wait(150);
  }
  throw new Error('CDP endpoint timeout: ' + u);
}

async function openTab(targetUrl) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' });
  const info = await res.json();
  const c = new CDPClient(info.webSocketDebuggerUrl);
  await c.ready;
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  openClients.push(c);
  await wait(450);
  return c;
}

try {
  await getJSON(`http://127.0.0.1:${debugPort}/json/version`);

  // 1. Desktop 1280x800 dual-pane + Button Liveness + Gameplay + Share QR + I/O + Puzzle
  const desk = await openTab(url);
  await desk.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait(300);
  await desk.eval(`document.getElementById('language').value = 'en'; document.getElementById('language').dispatchEvent(new Event('change'));`);
  await wait(120);

  const deskOverflow = await desk.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  assert.ok(deskOverflow <= 1, `Desktop horizontal overflow: ${deskOverflow}px`);

  // Desktop >= 960px full-height left table layout check (topbar tucked into right sidebar)
  const layoutCheck = await desk.eval(`(() => {
    const pt = document.querySelector('.pane-table').getBoundingClientRect();
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    const ps = document.getElementById('paneSide').getBoundingClientRect();
    const tf = document.querySelector('.table-felt');
    const ds = document.querySelector('#targetFan .draw-slot-btn')?.getBoundingClientRect();
    const hc = document.querySelector('#playerHand .hand-card-wrap')?.getBoundingClientRect();
    return {
      ptTop: pt.top, ptBottom: pt.bottom, ptHeight: pt.height, ptRight: pt.right, ptWidth: pt.width,
      tbTop: tb.top, tbLeft: tb.left, tbWidth: tb.width,
      psTop: ps.top, psLeft: ps.left,
      feltClip: tf.scrollHeight - tf.clientHeight,
      drawW: ds?.width || 0,
      handW: hc?.width || 0
    };
  })()`);
  assert.ok(Math.abs(layoutCheck.ptTop - layoutCheck.tbTop) <= 2, `Desktop left table top (${layoutCheck.ptTop}) must align with topbar (${layoutCheck.tbTop})`);
  assert.ok(layoutCheck.ptTop <= 24, `Desktop left table should start near viewport top, got ${layoutCheck.ptTop}`);
  assert.ok(layoutCheck.ptHeight >= 750, `Desktop left table should fill full viewport height, got ${layoutCheck.ptHeight}`);
  assert.ok(layoutCheck.ptRight <= layoutCheck.tbLeft + 1, `Desktop left table must not overlap right topbar (${layoutCheck.ptRight} vs ${layoutCheck.tbLeft})`);
  assert.ok(layoutCheck.tbWidth >= 300 && layoutCheck.tbWidth <= 350, `Desktop right sidebar width out of range: ${layoutCheck.tbWidth}`);
  assert.ok(layoutCheck.feltClip <= 2, `Desktop table-felt clips vertically by ${layoutCheck.feltClip}px`);
  assert.ok(layoutCheck.drawW >= 68, `Desktop draw slot card should scale up (>=68px), got ${layoutCheck.drawW}`);
  assert.ok(layoutCheck.handW >= 74, `Desktop hand card should scale up (>=74px), got ${layoutCheck.handW}`);

  // Confirm initial target fan cards rendered, compass labels, hit-testing & hand cards rendered
  const initCheck = await desk.eval(`(() => {
    const firstSlot = document.querySelector('#targetFan .draw-slot-btn:not(:disabled)');
    const r = firstSlot?.getBoundingClientRect();
    const hitMid = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.5) : null;
    const hitLow = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height * 0.82) : null;
    return {
      title: document.getElementById('appTitle')?.textContent,
      targetCount: document.querySelectorAll('#targetFan .draw-slot-btn').length,
      handCount: document.querySelectorAll('#playerHand .hand-card-wrap').length,
      seat0Name: document.getElementById('seat0Name')?.textContent,
      scoreboardText: document.getElementById('scoreboardGrid')?.textContent || '',
      hitMidOk: hitMid === firstSlot,
      hitLowOk: hitLow === firstSlot,
      ver: document.getElementById('version')?.textContent,
      feedbackHref: document.getElementById('feedbackLink')?.getAttribute('href'),
      moreAppsHref: document.getElementById('moreAppsLink')?.getAttribute('href')
    };
  })()`);
  assert.ok(initCheck.targetCount >= 1, 'Target fan must have drawable face-down cards');
  assert.ok(initCheck.handCount >= 1, 'Player hand must have SVG cards');
  assert.equal(initCheck.seat0Name, 'South (You)', 'EN seat 0 must clearly label compass + (You)');
  assert.ok(initCheck.scoreboardText.includes('South (You)'), 'EN scoreboard must show South (You)');
  assert.ok(initCheck.scoreboardText.includes('West') && initCheck.scoreboardText.includes('North') && initCheck.scoreboardText.includes('East'), 'EN scoreboard must show compass labels');
  assert.equal(initCheck.hitMidOk, true, 'elementFromPoint mid of draw-slot-btn must hit button itself');
  assert.equal(initCheck.hitLowOk, true, 'elementFromPoint lower half of draw-slot-btn must hit button itself');
  assert.ok(initCheck.ver.includes('by TaiOne'), 'R042署名必顯示');
  assert.ok(initCheck.feedbackHref?.startsWith('https://peterkuo.github.io/webApps/feedback/?app=old-maid'), 'Feedback link missing');
  assert.equal(initCheck.moreAppsHref, 'https://peterkuo.github.io/webApps/');

  // Button Liveness: click evalToggleBtn -> switches to eval tab & populates risk rows
  await desk.eval(`document.getElementById('evalToggleBtn').click()`);
  await wait(120);
  const evalCheck = await desk.eval(`({
    sideTab: document.getElementById('paneSide').dataset.sideTab,
    slotRows: document.querySelectorAll('#evalBody .eval-slot-item').length,
    riskBadges: document.querySelectorAll('#targetFan .slot-risk-tag').length,
    pillTag: document.getElementById('evalStatusTag').tagName,
    pillPressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    pillText: document.getElementById('evalStatusTag').textContent
  })`);
  assert.equal(evalCheck.sideTab, 'eval', 'Eval toggle should switch desktop side tab to eval');
  assert.equal(evalCheck.slotRows, initCheck.targetCount, 'Eval panel must show every target slot');
  assert.equal(evalCheck.riskBadges, initCheck.targetCount, 'Target fan must render risk badges when Eval is on');
  assert.equal(evalCheck.pillTag, 'BUTTON', '#evalStatusTag must be a real clickable <button>');
  assert.equal(evalCheck.pillPressed, 'true', '#evalStatusTag aria-pressed should be true when Eval is on');
  assert.equal(evalCheck.pillText, 'On', '#evalStatusTag should read On');

  // Click #evalStatusTag directly to toggle OFF, then back ON
  await desk.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(80);
  const evalOffCheck = await desk.eval(`({
    pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'),
    btnPressed: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'),
    text: document.getElementById('evalStatusTag').textContent,
    slotRows: document.querySelectorAll('#evalBody .eval-slot-item').length
  })`);
  assert.equal(evalOffCheck.pressed, 'false', 'Clicking #evalStatusTag must turn Eval off');
  assert.equal(evalOffCheck.btnPressed, 'false', 'Main eval button must sync off');
  assert.equal(evalOffCheck.text, 'Off');
  assert.equal(evalOffCheck.slotRows, 0);
  await desk.eval(`document.getElementById('evalStatusTag').click()`);
  await wait(80);
  assert.equal(await desk.eval(`document.getElementById('evalStatusTag').getAttribute('aria-pressed')`), 'true', 'Clicking #evalStatusTag again must turn Eval back on');

  // Button Liveness: shuffleBtn, sortBtn (hintBtn & discardInfoBtn pruned in v002)
  await desk.eval(`document.getElementById('sortBtn').click()`);
  if (await desk.eval(`!document.getElementById('shuffleBtn').disabled`)) {
    await desk.eval(`document.getElementById('shuffleBtn').click()`);
    await wait(80);
    assert.equal(await desk.eval(`document.getElementById('shuffleBtn').disabled`), true, 'Shuffle should disable after 1 shuffle this turn');
  }
  await desk.eval(`document.getElementById('sideTabTracker').click()`);
  assert.equal(await desk.eval(`document.getElementById('paneSide').dataset.sideTab`), 'tracker');

  // Perform a real blind draw + verify undo & forward buttons activate
  await desk.eval(`document.querySelector('#targetFan .draw-slot-btn:not(:disabled)')?.click()`);
  await wait(120);
  assert.equal(await desk.eval(`!document.getElementById('undoBtn').disabled`), true, 'Undo must enable after draw');
  await desk.eval(`document.getElementById('undoBtn').click()`);
  await wait(100);
  assert.equal(await desk.eval(`!document.getElementById('redoBtn').disabled`), true, 'Forward must enable after undo');
  await desk.eval(`document.getElementById('redoBtn').click()`);
  await wait(100);

  // Share QR <svg> actually renders visibly
  await desk.eval(`document.getElementById('shareBtn').click()`);
  await wait(150);
  const qrCheck = await desk.eval(`({
    open: document.getElementById('shareDialog').open,
    svgCount: document.querySelectorAll('#shareQrBox svg').length,
    svgW: document.querySelector('#shareQrBox svg')?.getBoundingClientRect().width || 0
  })`);
  assert.equal(qrCheck.open, true);
  assert.equal(qrCheck.svgCount, 1);
  assert.ok(qrCheck.svgW >= 120, 'QR <svg> must be visibly rendered');
  await desk.eval(`document.getElementById('shareDialog').close()`);

  // Record I/O modal export & manual paste restore
  await desk.eval(`document.getElementById('ioBtn').click()`);
  await wait(120);
  const recText = await desk.eval(`document.getElementById('ioTextarea').value`);
  assert.ok(recText.startsWith('OLDMAID-RECORD v1'), 'Record export must use OLDMAID-RECORD v1');
  await desk.eval(`document.getElementById('ioImportBtn').click()`);
  await wait(120);
  assert.equal(await desk.eval(`document.getElementById('ioDialog').open`), false, 'Valid pasted record should restore and close');

  // Extreme language tests: de (longest strings) & ar (RTL)
  await desk.eval(`document.getElementById('language').value = 'de'; document.getElementById('language').dispatchEvent(new Event('change'));`);
  await wait(120);
  assert.ok(await desk.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1`), 'German desktop overflow');
  await desk.eval(`document.getElementById('language').value = 'ar'; document.getElementById('language').dispatchEvent(new Event('change'));`);
  await wait(120);
  assert.equal(await desk.eval(`document.documentElement.dir`), 'rtl', 'Arabic must switch dir=rtl');
  const arCheck = await desk.eval(`(() => {
    const pt = document.querySelector('.pane-table').getBoundingClientRect();
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    return {
      ov: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      topAligned: Math.abs(pt.top - tb.top) <= 2,
      noOverlap: tb.right <= pt.left + 1
    };
  })()`);
  assert.ok(arCheck.ov <= 1, 'Arabic RTL desktop overflow');
  assert.equal(arCheck.topAligned, true, 'Arabic RTL left table/topbar must stay top-aligned');
  assert.equal(arCheck.noOverlap, true, 'Arabic RTL topbar must stay separated from table');
  await desk.eval(`document.getElementById('language').value = 'zh-TW'; document.getElementById('language').dispatchEvent(new Event('change'));`);
  await wait(120);
  assert.equal(await desk.eval(`document.getElementById('appTitle').textContent`), '抽鬼牌');
  assert.equal(await desk.eval(`document.getElementById('seat0Name').textContent`), '南家（你）', 'zh-TW seat 0 must label 南家（你）');
  const zhSb = await desk.eval(`document.getElementById('scoreboardGrid').textContent`);
  assert.ok(zhSb.includes('南家（你）') && zhSb.includes('西家') && zhSb.includes('北家') && zhSb.includes('東家'), 'zh-TW scoreboard must consistently show all 4 compass labels');

  // Result overlay × close button verification (import 1-draw-left valid record -> draw final card -> close overlay)
  const oneLeftRec = buildOneDrawLeftRecord();
  await desk.eval(`
    document.getElementById('ioBtn').click();
    document.getElementById('ioTextarea').value = ${JSON.stringify(oneLeftRec)};
    document.getElementById('ioImportBtn').click();
  `);
  await wait(150);
  await desk.eval(`document.querySelector('#targetFan .draw-slot-btn:not(:disabled)')?.click()`);
  await wait(150);
  const resOpen = await desk.eval(`({
    hidden: document.getElementById('roundResult').hidden,
    hasClose: !!document.getElementById('resultCloseBtn'),
    closeAria: document.getElementById('resultCloseBtn')?.getAttribute('aria-label')
  })`);
  assert.equal(resOpen.hidden, false, 'Final draw must open #roundResult overlay');
  assert.equal(resOpen.hasClose, true, '#roundResult must have × close button');
  await desk.eval(`document.getElementById('resultCloseBtn').click()`);
  await wait(80);
  const resClosed = await desk.eval(`({
    hidden: document.getElementById('roundResult').hidden,
    undoEnabled: !document.getElementById('undoBtn').disabled,
    replayVisible: !document.getElementById('replayBar').hidden
  })`);
  assert.equal(resClosed.hidden, true, 'Clicking × must dismiss #roundResult overlay');
  assert.equal(resClosed.undoEnabled, true, 'Undo should remain accessible after dismissing overlay');
  assert.equal(resClosed.replayVisible, true, 'Replay bar should remain accessible after dismissing overlay');

  // 2. Mobile 390x844 full-viewport + 4 bottom tabs + 0px horizontal overflow
  const mob = await openTab(url + '?lang=zh-TW');
  await mob.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await wait(300);
  const mobOverflow = await mob.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  assert.ok(mobOverflow <= 1, `Mobile 390x844 overflow: ${mobOverflow}px`);
  const mobSeat0 = await mob.eval(`({
    text: document.getElementById('seat0Name').textContent,
    clip: document.getElementById('seat0Name').scrollWidth - document.getElementById('seat0Name').clientWidth
  })`);
  assert.equal(mobSeat0.text, '南家（你）', 'Mobile seat 0 must label 南家（你）');
  assert.ok(mobSeat0.clip <= 1, 'Mobile seat 0 label must not truncate');
  for (const tabId of ['tabTracker', 'tabRecord', 'tabEval', 'tabTable']) {
    await mob.eval(`document.getElementById('${tabId}').click()`);
    await wait(80);
    const ov = await mob.eval('document.documentElement.scrollWidth - document.documentElement.clientWidth');
    assert.ok(ov <= 1, `Mobile overflow on ${tabId}: ${ov}px`);
  }

  // Pass-and-Play anti-peek curtain hides tracker cards & Undo does NOT deadlock
  await mob.eval(`document.getElementById('mModeBtn').click()`);
  await wait(80);
  await mob.eval(`document.querySelector('#modeSegRow .seg-btn[data-mode="local"]').click()`);
  await mob.eval(`document.getElementById('applyModeBtn').click()`);
  await wait(150);
  assert.equal(await mob.eval(`document.body.classList.contains('curtain-active')`), true, 'Pass-and-Play must activate anti-peek curtain');
  await mob.eval(`document.getElementById('curtainRevealBtn').click()`);
  await wait(80);
  assert.equal(await mob.eval(`document.body.classList.contains('curtain-active')`), false);
  // Seat 0 draws -> transitions to Seat 1 curtain -> reveal -> Undo -> accept -> must sync viewer & allow draw (no deadlock!)
  await mob.eval(`document.querySelector('#targetFan .draw-slot-btn:not(:disabled)')?.click()`);
  await wait(120);
  if (await mob.eval(`document.body.classList.contains('curtain-active')`)) {
    await mob.eval(`document.getElementById('curtainRevealBtn').click()`);
    await wait(80);
  }
  await mob.eval(`document.getElementById('mUndoBtn').click()`);
  await wait(80);
  if (await mob.eval(`document.getElementById('undoReqDialog').open`)) {
    await mob.eval(`document.getElementById('undoAcceptBtn').click()`);
    await wait(100);
  }
  if (await mob.eval(`document.body.classList.contains('curtain-active')`)) {
    await mob.eval(`document.getElementById('curtainRevealBtn').click()`);
    await wait(80);
  }
  assert.ok(await mob.eval(`document.querySelectorAll('#targetFan .draw-slot-btn:not(:disabled)').length >= 1`), 'Pass-and-Play undo must not deadlock target fan');

  // 2b. ?room=ABCD invite link must open Mode dialog directly on P2P tab with lobby visible
  const inviteTab = await openTab(url + '?lang=zh-TW&room=ABCD');
  await wait(450);
  const inviteCheck = await inviteTab.eval(`({
    dialogOpen: document.getElementById('modeDialog').open,
    p2pActive: document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').classList.contains('active'),
    lobbyVisible: !document.getElementById('p2pLobbyBox').hidden,
    codeVal: document.getElementById('joinRoomInput').value
  })`);
  assert.equal(inviteCheck.dialogOpen, true, '?room= must open mode dialog');
  assert.equal(inviteCheck.p2pActive, true, '?room= must switch to p2p tab');
  assert.equal(inviteCheck.lobbyVisible, true, '?room= must show #p2pLobbyBox');
  assert.equal(inviteCheck.codeVal, 'ABCD', '?room= must prefill room code');

  // 3. Corrupted storage resilience test
  const corrupt = await openTab(url);
  await corrupt.eval(`window['local' + 'Storage'].setItem('old-maid:prefs:v1', '{CORRUPT_JSON');`);
  await corrupt.eval(`location.replace(location.href)`);
  await wait(450);
  assert.ok(await corrupt.eval(`document.querySelectorAll('#playerHand .hand-card-wrap').length >= 1`), 'App must recover gracefully from corrupted storage');

  // 4. Offline single-file HTML via file:// protocol
  const offUrl = pathToFileURL(join(rootDir, 'offline.html')).href;
  const off = await openTab(offUrl);
  await wait(300);
  assert.ok(await off.eval(`document.querySelectorAll('#targetFan .draw-slot-btn').length >= 1`), 'offline.html must run interactively on file://');
  assert.ok(await off.eval(`document.getElementById('feedbackLink')?.getAttribute('href')?.startsWith('https://peterkuo.github.io/webApps/feedback/')`), 'offline.html must preserve feedback link');

  // 5. Dual-Tab Same-Browser P2P (BroadcastChannel + SRA Encrypted Deal)
  const p2pHost = await openTab(url + '?lang=zh-TW');
  const p2pGuest = await openTab(url + '?lang=zh-TW');
  await p2pHost.eval(`
    document.getElementById('modeBtn').click();
    document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click();
    document.getElementById('p2pTransportSelect').value = 'local';
    document.getElementById('createRoomBtn').click();
  `);
  await wait(500);
  const roomTxt = await p2pHost.eval(`document.getElementById('p2pRoomInfo').textContent`);
  const codeMatch = roomTxt.match(/([A-Z2-9]{4})/);
  assert.ok(codeMatch, 'Host room code must appear: ' + roomTxt);
  const roomCode = codeMatch[1];
  const hostCryptoBadge = await p2pHost.eval(`document.getElementById('cryptoBadge').textContent`);
  assert.ok(hostCryptoBadge.includes('SRA'), 'SRA crypto badge must display on P2P host');

  await p2pGuest.eval(`
    document.getElementById('modeBtn').click();
    document.querySelector('#modeSegRow .seg-btn[data-mode="p2p"]').click();
    document.getElementById('p2pTransportSelect').value = 'local';
    document.getElementById('joinRoomInput').value = '${roomCode}';
    document.getElementById('joinRoomBtn').click();
  `);
  await wait(500);
  const guestMode = await p2pGuest.eval(`document.getElementById('modeBadge').textContent`);
  assert.ok(guestMode.includes('線上對戰'), 'Guest should sync into P2P game, got: ' + guestMode);
  const guestCrypto = await p2pGuest.eval(`document.getElementById('cryptoBadge').textContent`);
  assert.ok(guestCrypto.includes('SRA'), 'Guest should display SRA verified badge');

  // Assert zero console/page errors across every tab
  for (const [idx, c] of openClients.entries()) {
    assert.equal(c.pageErrors.length, 0, `Tab ${idx} page errors: ${c.pageErrors.join('; ')}`);
    assert.equal(c.consoleErrors.length, 0, `Tab ${idx} console errors: ${c.consoleErrors.join('; ')}`);
  }

  console.log(`PASS e2e-edge: desktop 1280x800, mobile 390x844 (4 tabs, 0px overflow), curtain, QR SVG, record I/O, de/ar RTL, corrupt storage, file:// offline, dual-tab P2P room ${roomCode} (SRA verified), 0 console/page errors.`);
} catch (err) {
  console.error('FAIL e2e-edge:', err);
  process.exitCode = 1;
} finally {
  for (const c of openClients) c.close();
  try { proc.kill(); } catch { /* ignore */ }
  try { server.closeAllConnections?.(); server.close(); } catch { /* ignore */ }
  await wait(150);
  try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
}
