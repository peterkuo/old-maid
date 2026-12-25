# Old Maid Classic (`old-maid`) — 品質驗收報告 (`AUDIT_REPORT.md`)

- **版本**：`v001`（純靜態 Web App，MIT License © 2026 TaiOne）
- **家族定位**：撲克牌類家族第 20 款作品（對齊 `POKER-GAME-SPEC.md` 10 項憲法核對清單）
- **驗收日期**：2026-12-25
- **總體狀態**：**全部 6 道品質驗收 100% PASS**

## 一、6 道強制品質驗收結果

| 關卡 | 測試腳本 | 結果 | 關鍵量化指標 |
| --- | --- | --- | --- |
| 1. 獨立 Reference Model 差分測試 | `node tools/test-differential.mjs` | **PASS** | 360 局（36 種規則組合：`2/3/4` 人 × `joker53`/`oldMaid51`/`mystery51` × `any`/`sameColor` × `prev`/`next`），10,218 步與獨立實作 100% 一致；嚴格零和無 `-0` |
| 2. Property-Based 不變量與視野隔離 | `node tools/test-properties.mjs` | **PASS** | 10/10 題庫無重複牌且總數守恆；150 局驗證牌堆守恆、Undo/Redo 對稱、終局鎖定、洗牌抹除位置記憶、AI/觀戰視野零暗牌與神秘暗移牌外洩、`OLDMAID-RECORD v1` 序列化往返與壞檔拒絕 |
| 3. AI 強度、戰術與 L1–L6 分級校準 | `node tools/calibrate-levels.mjs` | **PASS** | 戰術題 `pz1`/`pz5`/`pz6` 100% 過關；同桌 2 Hi + 2 Lo Duplicate（800 對／3,200 局次每組）嚴格單調遞增：**L2>L1 +6.8pp、L3>L2 +4.2pp、L4>L3 +0.4pp、L5>L4 +7.6pp、L6>L5 +10.7pp**；L6 vs L1 **+16.1pp**；Max P95 **0.04ms** |
| 4. 隔離環境定向 Mutation Testing | `node tools/test-mutation.mjs` | **PASS** | **12/12 mutants KILLED (100%)** |
| 5. P2P 與 Mental Poker SRA 對抗測試 | `node tools/test-crypto-p2p.mjs` | **PASS** | 257-bit $Q_p$ SRA 支援 53 / 51 / 52 張加解密往返、單張盲抽金鑰隔離、金鑰/洗牌竄改偵測、主動離開交棒、觀戰封包過濾零洩漏、90s 重連視窗、`taione-omd-` 前綴 |
| 6. `webapp-kit` 靜態 + 實機 Edge CDP E2E | `verify.mjs` / `stability-lint` / `test-e2e-edge.mjs` | **PASS** | `verify.mjs` **16/16 PASS**；`stability-lint` **0 error, 0 warn**；實機 Edge CDP 桌機 `1280×800` 與手機 `390×844`（4 輕分頁 0px 水平溢出、按鈕實點互動、防偷窺遮罩隱藏記牌、QR `<svg>` 渲染、牌譜貼上還原、`de`/`ar` RTL 不爆版、損毀儲存容錯、`file://` `offline.html`、雙分頁 P2P SRA 驗牌、**0 Console/Page Error**） |

## 二、撲克家族憲法 10 項核對清單

1. ✅ **2～4 人動態座位＋真人不夠 AI 補**：支援單機、同機傳玩、線上 P2P 混搭，AI 可設 Lv.1–Lv.6。
2. ✅ **悔棋鐵律**：打電腦無條件立即同意；真人之間採請求→接受／拒絕；統一用語 `↶ 悔棋 │ ↷ 前進`。
3. ✅ **Mental Poker SRA 可交換加密**：257-bit $Q_p$ 支援 53/51/52 張發牌與單張盲抽槽位金鑰轉移，局後公開驗牌。
4. ✅ **人類天花板貝氏 AI＋零暗牌外洩**：L1–L6 嚴格只讀 `visibleState`，具備私密記憶、公開熱牌貝氏推論、主動防守洗牌與 L6 Reverse-Tell 破綻偵測＋零配置 CRN 前瞻。
5. ✅ **即時評估（「◎ 評估」）**：各抽位貝氏鬼牌風險 %、配對率、洗牌建議、對手等級校準脫身估計；多人支援關閉／全員／僅座位 1。
6. ✅ **變體規則選項化＋全鏈路同步**：53 張大鬼／51 張去 `♣Q`／51 張神秘鬼牌、任意同點／同色配對、抽上家／抽下家、洗牌反制開關，同步至牌譜、分享連結、題庫、P2P 與 AI。
7. ✅ **完整牌譜、復盤與 10 題推理題庫**：`OLDMAID-RECORD v1` 匯出下載／手動貼上還原、10 題無重複牌推理題庫與分享 QR。
8. ✅ **桌機雙欄＋手機 4 輕分頁＋同機防偷窺遮罩**：桌機 `1280×800` 雙欄；手機 `390×844` 滿版牌桌搭底部 4 輕分頁（`牌桌 / 記牌 / 紀錄 / 評估`），遮罩同步隱藏記牌矩陣。
9. ✅ **純 SVG 牌面＋四色花色＋護眼桌布＋多局累計戰績**：內嵌 SVG（含大鬼 `JR` 徽章）、4 種桌布、單／多人分離累計（總分／脫身勝率／當鬼數）。
10. ✅ **純休閒零賭博＋R042＋意見許願箱**：虛擬計分零真錢，頂列純文字 `v001 by TaiOne`，「？」底部含 R042 清單連結與 `https://peterkuo.github.io/webApps/feedback/?app=old-maid&v=v001&lang=<lang>`（離線單檔保留並列入精確白名單）。

## 三、已知限制與實機待測項目

- 實機 iOS Safari / Android Chrome 之「加入主畫面」獨立視窗、觸控扇形盲抽手感、原生分享面板與跨網路 WebRTC PeerJS Cloud NAT 穿透待後續實機驗證（本機已完成同瀏覽器 BroadcastChannel 雙分頁 P2P E2E）。
- GitHub 建倉與 Pages 部署依冷卻策略暫緩，見 `docs/HANDOFF.md` 一鍵補發布指令。
