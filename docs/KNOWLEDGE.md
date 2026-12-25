# 抽鬼牌 (`old-maid`)｜專案知識庫

> 撲克牌類家族第 20 款作品｜搭配家族共享 [KNOWLEDGE-POKER.md](../../webapp-kit/docs/KNOWLEDGE-POKER.md) 與 [POKER-GAME-SPEC.md](../../webapp-kit/docs/POKER-GAME-SPEC.md) 使用。

## 🎯 第一層：願景、憲法與真人原話（神聖不可動區）

- **家族憲法（繼承自撲克家族）**：
  1. 以 `big-two` 為首款完整功能母版，嚴禁自行省略共通功能。
  2. 2～4 人動態座位，真人不夠一律可由 AI 補滿（Lv.1–Lv.6）。
  3. 悔棋鐵律：打電腦隨時無條件同意；真人之間（同機／P2P）採請求→接受／拒絕，統一用語 `↶ 悔棋 │ ↷ 前進`（禁用「重做」）。
  4. 線上多人直接採用 Mental Poker 可交換加密（SRA），零信任發牌與盲抽，局後公開金鑰驗牌。
  5. 人類天花板貝氏 AI＋即時「◎ 評估」（嚴禁偷窺暗牌，禁用「讓子」）。
  6. 變體規則選項化＋全鏈路同步（牌譜／分享連結／題庫／P2P 開房／AI）。
  7. 桌機單頁雙欄＋手機滿版 4 輕分頁＋同機防偷窺遮罩（同步隱藏記牌矩陣）。
  8. 純休閒免費娛樂、零賭博邊界。

## 💡 第二層：給人看的技術真相與決策依據

1. **Mental Poker 盲抽單張轉移金鑰的真實語義**：
   - 支援 3 種牌庫尺寸：`joker53`（53 張含大鬼 `id=53`）、`oldMaid51`（51 張移走 `♣Q`）、`mystery51`（加密全部 52 張，第 52 槽位保持隱藏直到終局驗牌才公開）。
   - 當抽牌方盲抽被抽方某槽位時，被抽方與其餘玩家僅釋出**該槽位單張解密金鑰** `mp_slot_key_private` 給抽牌方（不外洩其他牌槽位）。與真實世界一樣，被抽方原本就知道自己被抽走了哪張牌，第三方與觀戰者完全看不到暗牌內容；局後全場公開金鑰驗證零竄改。
2. **「洗牌反制」與抽鬼牌位置博弈的真實強度**：
   - 若僅靠「記住自己剛送出去的鬼牌位置」而不能洗牌，對手可以 100% 避開你的鬼牌。引入 `allowShuffle` 後，每張剛抽入未配對的牌都會標示「新」熱牌；L4–L6 AI 會主動洗牌抹除對手位置記憶，且 L6 採用**混雜策略（非鬼牌新牌也高機率洗牌）**防止對手從「洗不洗牌」反推出抽到了鬼牌。
3. **同桌 2 Hi + 2 Lo Duplicate 校準**：
   - 抽鬼牌屬於非零和多人存活局，且運氣波動大。採用同副牌互換座位（`[hi, lo, hi, lo]` 與 `[lo, hi, lo, hi]`）搭配大樣本 Duplicate 才能消除發牌運氣與座位先後雜訊，客觀檢驗 L1–L6 的真實能力階梯。
4. **GitHub 連續建倉冷卻策略**：
   - 本輪僅完成完整 6 道驗收＋本機 Git 初始提交（`main`），暫不執行 `gh repo create`，一鍵補發布指令保留於 `docs/HANDOFF.md`。

## ⭐ 第三層：核心決策與踩坑解法

- **牌譜 `OLDMAID-RECORD v1` 必保留 `sort` 標記 (`so: 1`)**：
  - 踩坑：E2E 實測先按 `sortBtn` 再按 `shuffleBtn` 後還原牌譜時，若 `parseRecord` 把 `sort` 當普通 `shuffleHand` 執行，會錯誤觸發 `shuffledThisTurn` 攔截下一筆真正的洗牌！解法：序列化保留 `so: 1`，回放呼叫 `reorderHand`。
- **開局棄對順序一致性**：
  - 踩坑：正常發牌呼叫 `stripPairs(sortHandByRank(dealt[s]))`，但 `parseRecord` 傳入 `presetHands` 時原本沒先 `sortHandByRank`，導致 3 張同點數時棄對不同步。解法：`presetHands` 分支統一先排序再 `stripPairs`。
- **AI `getDrawTarget` 兼容 `visibleState`**：
  - `visibleState` 嚴格不帶 `hands` 陣列，只帶 `handCounts`；`Core.getDrawTarget` 同時讀 `handCounts` 或 `hands.length`，避免 AI 端取不到目標或破除視野隔離。
- **Reverse-Tell 破綻偵測（L6 vs L5 +10.7pp 的關鍵真相）**：
  - 踩坑 1：`computeUnseenModel` 若僅遍歷 `status === 'unseen'`，會漏掉自己手牌中已持有的大鬼（`status === 'mine'`），導致 AI 不知道自己手握鬼牌而錯過洗牌反制！補入 `'mine'` 後 L5/L6 洗牌立即準確觸發。
  - 踩坑 2（博弈論經典）：當對手採取「只有拿到鬼牌才洗牌」策略（如 L5）時，未洗牌的 `isNewArrival` 反而是**高機率安全牌**；L6 偵測對手有洗牌紀錄（`lastShuffleTurn >= 0`）後反轉權重（Reverse-Tell Read），並搭配低破綻混雜洗牌與 CRN 前瞻，實測 `L6 vs L5` 達成 **80.3% vs 69.7% (Δ=+10.7pp)**，L1–L6 嚴格單調遞增且 P95 僅 **0.04ms**！
- **靜態檢查與 R042／意見許願箱**：
  - 首版內建 R042 `moreAppsLink`（`https://peterkuo.github.io/webApps/`）與全站統一意見許願箱連結（`https://peterkuo.github.io/webApps/feedback/?app=old-maid&v=v001&lang=<lang>`），並於 `offline.html` 保留、在 `tools/verify.mjs` 與 `tools/history.mjs` 採精確前綴白名單放行。

## 📥 第四層：近期收件區

- 2026-12-25：完成 `old-maid` v001 首版實作與全套 6 道驗收（待冷卻期結束由總控窗口補建倉推送與同步 `webApps`）。
