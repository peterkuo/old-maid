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
