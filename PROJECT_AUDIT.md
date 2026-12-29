# Project Audit — BLOOMI AI

**Audit date:** 2026-12-29  
**Repository:** `fptanimal/bloomi-ai`  
**Live site:** `https://fptanimal.github.io/bloomi-ai/`  
**Baseline commit:** `4fd6178f9f755e4d810de633d75ce8bac9326c0b` (`main`, `origin/main`, `backup/v1-original`)  
**Upgrade branch:** `upgrade/bloomi-2.1-controlled`

## 1. Repository State & Baseline Verification

- At baseline commit `4fd6178`, the repository consists of two tracked files:
  - `index.html` (187,503 bytes, 3,762 lines, Git blob `55f14670f0d72381e1eaac192f89d328f82e3138`)
  - `README.md` (1,486 bytes, 21 lines)
- Byte-for-byte comparison confirmed that live `https://fptanimal.github.io/bloomi-ai/` serves the exact same `index.html` blob (`55f14670f0d72381e1eaac192f89d328f82e3138`).
- `main`, `origin/main`, and `backup/v1-original` remain untouched at `4fd6178` to preserve an instant rollback path.
- Zero build step: pure HTML, CSS, and vanilla ES6+ JavaScript deployed statically to GitHub Pages.

## 2. Technology Stack & External Services

| Layer | Technology | Evidence / Location |
|---|---|---|
| Frontend | Single-page HTML5 + CSS custom properties + vanilla JS (IIFE) | `index.html` |
| Typography | Google Fonts (`Be Vietnam Pro`, `Patrick Hand`) with system fallbacks | `index.html` `<head>` |
| Authentication | Firebase JS Compat SDK `10.14.1` (Email/Password, Google OAuth, Password Reset) | Project `ftcchan-320ae` |
| Database | Cloud Firestore (`bloomi_users/{uid}`, `bloomi_meta/admin`, `bloomi_meta/ai`, `bloomi_visits/{vid}`) | `index.html` lines 2500–3762 |
| Local cache | `localStorage` keys `gieo:v1` (guest), `gieo:v1:<uid>` (signed-in), `gieo:theme`, `gieo:vid`, `gieo:gemini_key`, `gieo:gemini_model` | `index.html` |
| AI Assistant | Direct browser `fetch` to Google Gemini `generateContent` (`gemini-3.5-flash-lite` default); shared key loaded from Firestore `bloomi_meta/ai` | `index.html` lines 1500–1670 |
| Analytics | Firebase Analytics (disabled on `file://`) | `index.html` line 3715 |

## 3. Live Service Connectivity Baseline

- **Firebase Auth (`identitytoolkit.googleapis.com`):** reachable (`200 OK`). Configured `authorizedDomains`:
  - `localhost`
  - `ftcchan-320ae.firebaseapp.com`
  - `ftcchan-320ae.web.app`
  - `biobuzz-3d-robot.vercel.app`
  - `fptanimal.github.io`
- **Email/Password provider:** enabled (probing `accounts:signInWithPassword` with nonexistent credentials returns `400 INVALID_LOGIN_CREDENTIALS`).
- **Cloud Firestore:** active with security rules enforced (unauthenticated read of `bloomi_users/ping_check` returns `403 PERMISSION_DENIED`).
- **Firestore `bloomi_meta/ai`:** readable (`200 OK`), configured with `model: "gemini-3.5-flash-lite"` and an active shared key. No API key is committed to Git.

## 4. Live Browser Baseline Findings

Captured via headless Chromium against `https://fptanimal.github.io/bloomi-ai/`:
- Login gate renders cleanly with `Đăng nhập`, `Đăng ký mới`, `Tiếp tục với Google`, `Quên mật khẩu?`, `Kiểm tra kết nối`, and `Dùng trên máy (không cần TK)`.
- Wrong credentials display `"Email hoặc mật khẩu chưa đúng."`.
- Google popup opens `https://ftcchan-320ae.firebaseapp.com/__/auth/handler?...` and closes cleanly without signing in, though the gate status message stayed stuck on `"Đang mở cửa sổ đăng nhập Google…"` after closing the popup.
- Guest mode loads all 7 pages (`dashboard`, `profile`, `tasks`, `pomodoro`, `analytics`, `procrastination`, `garden`).
- Loading sample data, generating today's tasks (3 tasks), and completing `"Bài tập hàm số"` awards `3 GP` (`3/5 điểm để lên “Nảy mầm”`).

## 5. Verified Defects (Root Causes)

| ID | Location | Root Cause | Impact |
|---|---|---|---|
| **D1** | `boot()` (`index.html` lines 3726–3756) | When URL contains `?mode=resetPassword&oobCode=...`, `boot()` calls `showGate(...)` and executes `return;` **before** registering `fbAuth.onAuthStateChanged(...)`. | Auth state changes (login/logout/session restore) are never observed for the remainder of that browser session after opening a password-reset link. |
| **D2** | `startSession(u)` (`index.html` lines 2912–2939, 3662–3673) | `signInWithEmailAndPassword`, `createUserWithEmailAndPassword`, and `signInWithPopup` trigger `onAuthStateChanged(u)` -> `startSession(u)` while submit/click handlers concurrently call `await startSession(cred.user)`. | Duplicate parallel Firestore pulls, duplicate realtime listener attach/detach churn, and signup race where `updateProfile({ displayName })` finishes after initial session pull. |
| **D3** | `signInGoogle()`, `boot()`, `testConn()` (`index.html` lines 3344–3355, 3451–3469, 3725) | Popup-only Google OAuth has no redirect fallback (`signInWithRedirect`) or `getRedirectResult()` handling, and can leave the button/status stuck if blocked by COOP/popup-blockers. `testConn()` slices `authorizedDomains.slice(0, 4)`, hiding the 5th domain (`fptanimal.github.io`) and never checks whether `location.hostname` is actually authorized. | Google login fails silently or hangs in restrictive browsers; connection diagnostics give incomplete feedback on GitHub Pages. |
| **D4** | `pull()`, `push()`, `attachRealtime()` (`index.html` lines 2795–2910, 3695–3701) | Remote sync uses whole-document last-write-wins (`rev`) replacement with no additive merge for append-only records and no `window` `online` event retry. | Offline completions or concurrent multi-device updates can overwrite learning days, harvest history, or unlocked collectibles; pending offline changes wait up to 45s or tab reload after reconnect. |

## 6. Architectural Constraints & Security Notes

- Because the app is hosted on static GitHub Pages without a custom server backend, AI guardrails and client-side anti-tampering checks run in the browser. Client-side checks prevent accidental misuse and casual tampering, **not** a determined attacker with DevTools or direct network access. Full server-side enforcement (e.g., server-side Gemini API key custody, authoritative streak computation, and strict Firestore schema validation rules) requires a trusted backend or Cloud Functions.
- Existing `FIREBASE_CONFIG`, `GEMINI_DEFAULT_MODEL`, `GEMINI_MODELS`, `loadSharedAiConfig()`, and Firestore collection names are preserved untouched.
