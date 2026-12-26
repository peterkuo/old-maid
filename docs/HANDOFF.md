# 專案交接 (`old-maid` — 抽鬼牌)

## 目標與使用情境
- 撲克牌類家族第 20 款獨立靜態 Web App「抽鬼牌 (`old-maid`)」：2～4 人配對盲抽撲克，支援亞洲主流 53 張含大鬼 `JR`（預設）、歐美經典 51 張去 `♣Q`、51 張神秘鬼牌（暗移 1 張），以及任意同點／同色配對、抽上家／下家與主動洗牌反制。
- 全裝置支援（桌機 `1280×800` 雙欄一頁看盡；手機 `390×844` 滿版牌桌搭底部 4 輕分頁），純休閒零賭博、18 語系、100% 離線單檔 HTML。

## 使用者已確認的偏好、專案例外及原因
- 依使用者本輪授權直接完成獨立專案實作、全套 6 道品質驗收與**本機 Git 初始提交（`main`）**。
- **GitHub 建倉冷卻策略**：為避免觸發／延長 GitHub secondary rate limit，本輪**未執行 `gh repo create`**；待冷卻期結束後由總控窗口依下方一鍵指令補建倉推送並同步 `webApps`。
- 無任何憲法省略項目；10/10 撲克家族憲法核對項目全數完整交付。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`poker-cards.js`（52 張 + `53=JR`）、`mental-poker.js`（257-bit SRA 支援 53/51/52 張）、`p2p-net.js`（零 CDN 原生 WebRTC/BroadcastChannel，前綴 `taione-omd-`，離線單檔排除）、`qr.js`（直接呼叫 `QrEncode`）。
- 遊戲核心與 AI：`old-maid-core.js`（規則／守恆／`visibleState` 隔離／`OLDMAID-RECORD v1`／10 題推理題庫）、`old-maid-ai.js`（L1–L6 貝氏位置追蹤、主動洗牌、L6 Reverse-Tell 破綻偵測、零配置 CRN 前瞻）。
- 前端介面：`index.html`、`style.css`、`app.js`、`locales.js`（18 語系 × 254 keys）、`site.js`、`download.js`、`versions.js`、`sw.js`、`manifest.webmanifest`、`version.js`（`v001`）。
- 本機儲存（Safe browser storage wrapper，帶 `schemaVersion: 1` 損毀 JSON 容錯）：`old-maid:prefs:v1`、`old-maid:scores:solo:v1`、`old-maid:scores:multi:v1`。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 產生 `offline.html`（內嵌 CSS/JS、排除 `site.js`/`download.js`/`versions.js`/`p2p-net.js`、嵌入完整 MIT `LICENSE`）。
- 外部連結精確白名單（`tools/verify.mjs` 與 `tools/history.mjs`）：僅放行 R042 `https://peterkuo.github.io/webApps/` 與意見回饋 `https://peterkuo.github.io/webApps/feedback/?app=old-maid&v=...`。
- 圖示：`tools/gen-icons.mjs` 原創程式生成 `icons/app-{180,192,512}.png`，零外部素材。

## 本次更新的通用偏好與範本同步狀態
- 首版即採用 R042 純文字 `v001 by TaiOne`、「？」底部公開清單連結與全站統一意見許願箱連結。
- 靜態檢查 `webapp-kit/tools/stability-lint.mjs old-maid` 為 `0 error(s), 0 warn(s)`。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- Local `webApps.html`：待總控窗口統一補登（或執行 `node C:\projects\webApp\webapp-kit\tools\catalog.mjs --add old-maid "抽鬼牌"`）。
- GitHub 公開目錄 `webApps`：待冷卻期結束補建倉部署後透過 `publish-app.mjs` 同步（18 語系名稱已備於 `tools/directory-names.json`）。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\old-maid
node tools/offline.mjs
node --test tools/verify.mjs
node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs old-maid
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
node tools/preview.mjs 4173
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- **目前狀態**：僅本機 Git 初始提交（分支 `main`，工作區乾淨，無 remote）。
- **冷卻期結束後一鍵補發布指令**（總控窗口執行）：
```powershell
Set-Location C:\projects\webApp\old-maid
gh repo create peterkuo/old-maid --public --source=. --remote=origin --push --description "Old Maid Classic — 2-4 player pairing & blind-draw card game with Bayesian Lv.1-6 AI, counter-shuffle, Mental Poker P2P, and offline HTML."
gh api -X POST repos/peterkuo/old-maid/pages -f build_type=legacy -f source[branch]=main -f source[path]=/
gh api -X PATCH repos/peterkuo/old-maid -f homepage=https://peterkuo.github.io/old-maid/
# 待 Pages 部署完成後再同步兩份清單：
node C:\projects\webApp\webapp-kit\tools\publish-app.mjs old-maid --sync --queue
```
- **預計正式網址**：`https://peterkuo.github.io/old-maid/`

## 如何查核線上版本與本機待發布內容
- `git status --short --branch`、`git log -3 --oneline` 確認本機 `main` 乾淨且已提交 `v001`。
- 補發布後比對 `git rev-parse HEAD` 與 `git ls-remote origin refs/heads/main`，並檢查 `https://peterkuo.github.io/old-maid/version.js`。

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 GoatCounter 公開站單次瀏覽統計（路徑 `/old-maid/`、標題 `old-maid`，排除本機／離線／iframe／私人參數）。
- 尚未發布故未連線驗證後台入帳與搜尋索引。

## 已測項目與結果、實機待測項目
- 已測全綠：詳見 `AUDIT_REPORT.md`（6 道品質驗收 100% PASS：`verify.mjs` 16/16、`stability-lint` 0 error/0 warn、`differential` 360 局 10,218 步、`properties` 10 題庫＋150 局、`calibrate-levels` L1–L6 嚴格單調遞增 Max P95 0.04ms、`mutation` 12/12 KILLED、`crypto-p2p` SRA 53/51/52、`e2e-edge` 雙視窗＋雙分頁 P2P 0 error）。
- 實機待測：iOS Safari / Android Chrome 主畫面安裝、觸控扇形盲抽手感、跨網 WebRTC NAT 穿透與原生分享面板。

## 已知限制與下一步
- 線上 P2P 依賴 PeerJS Cloud 免費信令伺服器建立 WebRTC DataChannel；斷網環境請使用離線 HTML 單機／同機傳玩模式。
- 下一步：冷卻期解除後由總控窗口執行上方一鍵補發布指令，並於後續實機驗收後評估轉正（移除若有的試作標記）。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/old-maid](https://github.com/peterkuo/old-maid)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/old-maid/](https://peterkuo.github.io/old-maid/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `059720f9e0e1ff851cbdc858b030f9e26fa16f1b`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## Wave4A-PokerRed 修繕紀錄（`v002`，2026-12-26）
- **修繕依據**：依 `docs/REVIEW.md` 紅燈審查意見完成全部關鍵 Bug 與 Top 3 升級：
  1. **P2P 進房引導、暗牌隔離與客端同步**：`?room=ABCD` 自動切換 `#modeDialog` 至 P2P 分頁並展開 `#p2pLobbyBox`；`broadcastP2PState()` 與 `p2p-net.js` 對局中嚴格遮罩 `openingHands`、`seed`、`rngState` 與他人非配對 `moveLog.card`，並禁止客端／觀戰者對局中匯出暗牌紀錄；客端按「新局／下一局」改發 `req_new_round` 給房主，房主同意悔棋後即時廣播同步，終局由客端獨立執行 `MP.verifyProofBundle()` 驗牌。
  2. **同機傳玩悔棋死鎖與理牌漏洞修復**：`local` 模式悔棋／前進同步更新 `activeViewerSeat = state.turn` 並觸發防偷窺遮罩；`old-maid-core.js` `reorderHand()` 改為依排列重新映射對手 `knownSlots`，不再清除記憶或繞過 `allowShuffle=false`。
  3. **手機牌桌 3 排減為 2 排與 ≥44px 觸控熱區**：移除冗餘 `#hintBtn`、`#discardInfoBtn`、`.mobile-quick-bar` 與 `#modeDialog` 重複外觀設定（統一留在「？」）；手牌下方整合為單一 44px 行動列並拉出 `#shuffleBtn` 主強調色；「新局」加入對局中確認彈窗防誤觸；頂列 `#levelSelect` 依有無 AI 座位智慧顯隱。
  4. **終局復盤步進控制與熱牌 1.3s 反制窗**：`.panel-record` 新增 `#replayBar`（`|< < X/Y > >|`）與點擊紀錄行跳步；真人剛抽入未配對熱牌且下家 AI 即將抽牌時，AI 延遲放寬至 `1300ms` 並高亮提示「洗牌」；18 語系同步補齊新鍵並潤飾去工程師腔文案。
- **測試與驗收（全綠）**：
  - `node tools/offline.mjs` 重建 `offline.html`（`v002`）
  - `node --test tools/verify.mjs`：16/16 PASS
  - `stability-lint old-maid`：0 error(s), 0 warn(s)
  - `test-properties.mjs`：10/10 題庫 + 150 局 + Sort 記憶重映射 PASS
  - `test-crypto-p2p.mjs`：PASS
  - `test-e2e-edge.mjs`：桌機 1280×800 / 手機 390×844 / `?room=` 進房 / 同機悔棋不死鎖 / 雙分頁 P2P / `file://` offline 全過，0 console/page errors
  - `test-mutation.mjs`：12/12 KILLED (100%)
  - `stability-smoke old-maid`：5/5 gates PASS

## 七點式靜態審查與千局無頭壓測紀錄（2026-12-26）
- **新增工具**：`tools/state-test.mjs`（匯入 `webapp-kit/tools/shared-invariants.mjs`，涵蓋 10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% `controllerEpoch` 切換、每 5 步 JSON 序列化往返與資訊隔離、單一真相無突變、牌張與零和計分守恆、每 100 局記憶體穩定及獨立邊界斷言）。
- **最小局部 Diff 修復（6 組）**：
  1. 資訊隔離側通道：`old-maid-core.js` 新增統一 `sanitizeStateForPlayer(state, viewerSeat)`（局中遮罩他家與觀戰端之 `moveLog` `shuffle`/`sort` `perm` 與暗抽 `card`、強制歸零 `seed`/`rngState`、清除 `processedReqIds` 與他家 `knownSlots`/`knownHeld`）；`p2p-net.js` `filterForSpectator` 內建不依賴 `root.MentalPoker` 之黑名單並同步清除 `knownSlots`/`knownHeld`/`processedReqIds`/`undoStack`/`redoStack`/`proofBundle`/`lastAction.card`。
  2. 冪等／亂序／控制權版本：`old-maid-core.js` 補齊 `seq`、`controllerEpoch`、`processedReqIds`（上限 128 筆）、`bumpControllerEpoch()` 與 `applyAction()`（於 `phase !== 'playing'` 之前檢查 `reqId`、`seq`、`controllerEpoch`）；`buildInitialState` 終局統一設 `turn = -1`。
  3. 數值與型別穿透防呆：`shuffleHand`、`reorderHand`、`getVisibleState`、`initialMatchScores` 與 `parseRecord` 全面防範 `NaN`/`Infinity`/`boolean`/`null`/`''`。
  4. P2P 權限與單調同步：`app.js` 房主 `onMessage` 必先驗證 `Number.isInteger(senderSeat)`（堵死 `undefined === undefined` 穿透）、核對 `roundNo`/`turnNumber`/`reqId` 與 `pendingUndoFrom`/`p2pAwaitingUndoReply`；客端核對 `(roundNo, seq)` 並加送出 pending 鎖；房主 Undo/Redo 保持 `seq`/`controllerEpoch` 單調遞增。
  5. 集中式清理與逾時保護：`app.js` 集中 `cleanup()`／`clearReconnectTimers()`／`resetRemoteSeatsToAi()`；新局與 `ioImportBtn` 清除舊 AI 與重連計時器並同步 `scoredCurrentRound` 與遮罩；`onPeerLeave` 逾時回呼核對 `state === roundSnapshotRef` 且保護已脫逃座位；`onPeerJoin` 清除舊 AI 計時器並遞增 `controllerEpoch`；`p2p-net.js` `close()` 清理 `heartbeatTimer` 與 `seenMsgIds`。
  6. 同時脫逃結算顯示：`renderCenterArena`／`renderResultOverlay` 保護 `loserSeat < 0` 不顯示 `Seat 0`。
- **驗收結果（全部 0 error）**：
  - `node tools/offline.mjs`：已重建 `offline.html`
  - `node tools/state-test.mjs`：`PASS: [old-maid] 1000 games, 0 errors`
  - `node --test tools/verify.mjs`：16/16 PASS
  - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\old-maid`：`0 error(s), 0 warn(s)`
  - `test-differential.mjs`：360 games / 10,218 steps PASS；`test-properties.mjs`：10/10 puzzles + 150 games PASS；`test-crypto-p2p.mjs`：PASS；`test-mutation.mjs`：12/12 KILLED
- **跨專案候選規則**：
  - `[KNOWN_BUGS_CANDIDATE]` [資訊隔離與 P2P 權限側通道] 脫敏函式若漏濾 `moveLog` 中 `shuffle`/`sort` 的置換陣列 `perm` 會令對手還原暗牌位置；且房主若寫 `senderSeat === msg.seat` 未先驗 `Number.isInteger(senderSeat)`，觀戰者省略 `seat` 會以 `undefined === undefined` 穿透權限 -> 局中須對非本人遮罩 `shuffle`/`sort` 的 `perm`，且房主所有請求入口必先驗 `Number.isInteger(senderSeat)`。

## UI / Layout 規範對齊紀錄（`POKER-GAME-SPEC.md`，2026-12-27）
- **版號維持 `v002`**（對齊前次 `e190453` 修繕慣例，不另增歷史封存檔），已重建 `offline.html`。
- **5 項新規範逐項落實**：
  1. **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**：`style.css` 新增 `@media (min-width: 960px)` CSS Grid ＋ `.workspace { display: contents }`，將 `.topbar` 收進右側欄（`308px–344px`）最上方，左側牌桌從頂到底 100% 滿屏，並將桌面牌面自適應放大（抽牌槽 `clamp(68px, 6vw, 90px)`、手牌 `clamp(74px, 6.2vw, 96px)`、`.seat-backs` 放大至 `28px`）；手機 `<= 959px` 維持精簡頂列＋4 輕分頁＋0px 水平溢出。
  2. **18 語系一致標示玩家方位／家別**：`locales.js` 補齊 `southYou`（`南家（你）` / `South (You)` 等）與 `seatYou`（`座位 {n}（你）` / `Seat {n} (You)` 等），並完整本地化 `westSeat`/`northSeat`/`eastSeat`/`seatLabel`；`app.js` `seatDisplayName()` 同步套用至牌桌座位、計分板、對局紀錄與結算明細，`.self-chip .seat-name` 取消截字上限避免手機截斷。
  3. **指標事件隔離（Pointer-Events Isolation）與座標 Hit-Test**：`.pcard-svg`、`.slot-hot-tag`、`.slot-risk-tag` 加上 `pointer-events: none`（本店無疊牌空槽）；`tools/test-e2e-edge.mjs` 加入 `document.elementFromPoint` 命中檢查（抽牌按鈕中段與下半部）。
  4. **消滅偽按鈕與結算彈窗 × 關閉鍵**：評估面板右上角 `#evalStatusTag` 由 `<span>` 改為真正可點擊切換的 `<button>`（共用 `toggleEval()`、同步 `aria-pressed` 與鎖定停用狀態）；`#roundResult` 新增低調 `#resultCloseBtn`（`×`，支援 RTL `inset-inline-end` 與 18 語系 `aria-label`），關閉後保留終局盤面供檢視、悔棋或復盤。
  5. **驗證全綠**：
     - `node tools/offline.mjs`：已重建 `offline.html`
     - `node --test tools/verify.mjs`：16/16 PASS
     - `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs C:\projects\webApp\old-maid`：`0 error(s), 0 warn(s)`
     - `node tools/test-e2e-edge.mjs`：PASS（桌機 `1280×800` 左側頂部對齊且 0px 溢出／牌面放大、手機 `390×844` 4 分頁 0px 溢出、18 語系方位標籤與 `de`/`ar` RTL、抽牌 `elementFromPoint`、`#evalStatusTag` 點擊切換、`#resultCloseBtn` × 關閉、`file://` offline、雙分頁 P2P SRA、0 console/page error）
