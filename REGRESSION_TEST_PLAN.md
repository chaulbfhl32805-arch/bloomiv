# Regression Test Plan — BLOOMI AI Upgrade

## 1. Baseline Reference (`4fd6178`)

Verified on live `https://fptanimal.github.io/bloomi-ai/`:
- Gate renders `Đăng nhập`, `Đăng ký mới`, `Tiếp tục với Google`, `Quên mật khẩu?`, `Kiểm tra kết nối`, guest mode.
- Invalid email/password displays `"Email hoặc mật khẩu chưa đúng."`.
- All 7 pages load in guest mode without JS exceptions.
- Demo data → generate tasks → complete `"Bài tập hàm số"` yields `3 GP` (`3/5 điểm để lên “Nảy mầm”`).

## 2. Test Matrix

| Category | Verification Method | Pass Criteria |
|---|---|---|
| Existing features & invariants | `tests/auth-sync-regression.test.js` + `baseline.js` on `localhost:4173` | 0 syntax errors, all routes/config/GP constants preserved, baseline E2E matches live (`3 GP` on first demo task) |
| Authentication defects D1–D4 | `tests/auth-sync-regression.test.js` + headless Chrome E2E (`?mode=resetPassword&oobCode=invalid_probe_code`, guest/account switch) | Listener registered unconditionally, `sessionTask` deduplication present, `signInWithRedirect` + `getRedirectResult` + full domain check present, `mergeState` + `online` retry present |
| Streak Module (B1–B4) | `tests/streak-garden.test.js` + E2E | `Asia/Ho_Chi_Minh` date rollover, opening app does not qualify, task/session qualifies once per day, no duplicate increments on reload, milestone once-only awards, anti-tampering caps `best`/`awards`, idempotent multi-device merge |
| Rice Garden Module (A1–A5) | `tests/streak-garden.test.js` + E2E | 7 stages (48 GP total cycle), 4 seasons, 5 cosmetic weather states, 6 rarity collectibles with name/desc/condition/progress/timestamp, anti-tampering prunes invalid/unearned ownership, harvest dialog updates cycle & collection |
| Learning AI (C1–C6) | `tests/ai-eval.test.js` (≥60 input cases + 12 output cases) + E2E tutor dialog | Exact English refusal & insufficient-evidence texts, 7 metadata fields on every KB entry, poisoned KB doc sanitization, URL/fake citation/prompt-leak output stripping, measured accuracy & refusal precision/recall reported honestly |
| Cross-device sync & account isolation | E2E (`gieo:v1:uid_a` vs `gieo:v1:uid_b` + merge verification) | Zero cross-account leakage; logout/reload preserves progress |
| Responsive UI & console health | Headless Chrome at `1280×900` and `390×844` | `scrollWidth <= innerWidth` on mobile; zero `pageerror`s |
| Repository cleanliness | Automated scan in `tests/auth-sync-regression.test.js` | No internal assistant/tooling jargon or stray scratch files tracked in repo |

## 3. Manual Acceptance Items (Require Live User Account / Backend)

- Live email/password registration, password-reset email delivery, and Google OAuth sign-in across two physical devices (cannot be executed with test probes against production accounts without user credentials).
- Live Gemini API end-to-end response quality check on production domain `https://fptanimal.github.io/bloomi-ai/` (depends on active shared key quota & HTTP referrer restriction).
- Deploying an optional backend proxy (Cloudflare Worker / Firebase Functions) for server-side enforcement of AI guardrails and authoritative streak/collection writes.
