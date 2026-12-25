# Old Maid Classic

A minimalist, zero-dependency static Web App implementation of **Old Maid** (`抽鬼牌` / `ババ抜き` / `Schwarzer Peter` / `Le Pouilleux`), built with pure SVG playing cards, Bayesian position-tracking AI (Lv.1–Lv.6), active hand-shuffle counter-play, and zero-trust Mental Poker (SRA) peer-to-peer multiplayer.

- **Play online:** *(pending first GitHub Pages publish)*
- **Public directory:** https://peterkuo.github.io/webApps/

## Features

- **Dynamic 2–4 player table** (default 4 players) with flexible Human + AI mix in **Solo vs AI**, **Pass & Play** (with fullscreen anti-peek handoff curtain that also masks the Card Tracker), and **Online P2P** (4-char room code, QR `<svg>`, up to 8 read-only spectators).
- **Classic deck & pairing variants** (all synced across `OLDMAID-RECORD v1`, share URLs, puzzles, P2P rooms, and AI):
  - **53-card Red Joker (`JR`)** — Asian/Taiwan classic (default)
  - **51-card Old Maid** — Western classic with `♣Q` removed
  - **51-card Mystery Joker** — 1 random card hidden until the end (check odd-parity candidates in Tracker!)
  - **Any-Suit vs Same-Color Pairing** (Red+Red / Black+Black)
  - **Upstream vs Downstream draw direction**
  - **Active Hand Shuffle counter-play** toggle
- **Human-Ceiling Bayesian AI (Lv.1–Lv.6)**:
  - Strictly isolated to `visibleState` (never peeks at hidden opponent hands or the hidden Mystery card).
  - Separates real strategic skills across levels: private slot memory (avoiding a Joker you just gave away / grabbing a known pair), public hot-arrival Bayesian posterior updating, reactive & mixed counter-shuffling, and zero-allocation CRN endgame lookahead.
- **Card Tracker & Real-Time Evaluation (`◎ Eval`)**:
  - 4×13 (+ `JR`) matrix showing Paired / In Hand / In Play / Removed cards, plus odd-parity Mystery clues.
  - Per-slot Bayesian Joker risk %, pairing probability, and shuffle advice.
- **10 curated deduction puzzles** (`#puzzle=omd-01`..`omd-10`), shareable links & QR `<svg>`, and **OLDMAID-RECORD v1** export/download/manual paste restore.
- **Ironclad undo rule**: AI always accepts undo immediately; human-to-human play uses a consent prompt (`↶ Undo │ ↷ Forward`).
- **Pure casual entertainment**: virtual scores only, zero real-money gambling or deposits.
- **18 languages** with automatic browser-language detection, RTL layout for Arabic, 4 felt themes, 4-color suit option, and a **100% offline single-file HTML download** (`Ctrl+S` / `⌘S`).

## Online P2P & Mental Poker (SRA)

Online rooms use zero-CDN native WebRTC DataChannels (with PeerJS Cloud signaling) or same-browser `BroadcastChannel` for local multi-tab play. Card dealing uses 257-bit safe-prime $Q_p$ SRA commutative encryption (`mental-poker.js`), supporting single-slot key release during blind draws and full post-round zero-trust proof verification. AI seats run transparently on the host device. Includes a 90s reconnect window and voluntary leave-to-AI key handover.

## Add to Home Screen

- **iPhone / iPad (Safari):** Tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome):** Open the **⋮** menu → **Install** or **Add to Home screen**.

## Offline Use & Privacy

- All preferences and solo/multiplayer cumulative stats stay locally in browser storage.
- No account, no external CDN, zero telemetry in local, `file://`, or downloaded offline HTML files.

## Development & Verification

```bash
node tools/offline.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## Author & License

I write under the pen name **TaiOne**, which sounds like Taiwan. Released under the [MIT License](LICENSE) © 2026 TaiOne.
