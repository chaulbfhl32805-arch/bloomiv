// Kiểm thử hồi quy cú pháp, hằng số bảo toàn, tích hợp Supabase Auth/Sync mới và độ sạch kho mã nguồn.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const MODULES = ["src/streak.js", "src/garden.js", "src/knowledge-base.js", "src/learning-ai.js", "src/arena-questions.js", "src/arena.js", "src/voice-input.js"];

test("cú pháp JS hợp lệ trên index.html và toàn bộ module src/", () => {
  const inlineScripts = [...HTML.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(m => m[1])
    .filter(s => s.trim().length > 0);
  assert.ok(inlineScripts.length >= 2, "phải có script giao diện sáng/tối và script chính");
  inlineScripts.forEach((code, i) => {
    assert.doesNotThrow(() => new vm.Script(code, { filename: `index.html#script${i}` }));
  });
  MODULES.forEach(rel => {
    const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotThrow(() => new vm.Script(code, { filename: rel }));
  });
});

test("bảo toàn toàn bộ tuyến trang, Gemini AI và công thức chu kỳ vườn lúa 48 GP", () => {
  ["dashboard", "profile", "tasks", "pomodoro", "analytics", "procrastination", "garden", "arena"].forEach(r => {
    assert.match(HTML, new RegExp(`"${r}"`), `thiếu route ${r}`);
  });
  assert.match(HTML, /admin:\s*\(\)\s*=>\s*adminHTML\(\)/, "thiếu route admin");
  assert.match(HTML, /GEMINI_DEFAULT_MODEL\s*=\s*"gemini-3\.5-flash-lite"/);
  assert.match(HTML, /loadSharedAiConfig\(\)/);
  assert.match(HTML, /const TH = \[0, 5, 12, 22, 34, 42, 48\];/, "7 giai đoạn phải giữ tổng chu kỳ 48 GP");
  assert.match(HTML, /const CAP = 15;/, "giới hạn 15 GP/ngày phải được giữ nguyên");
  assert.match(HTML, /easy:\s*\{\s*name:\s*"Easy Start",\s*focus:\s*10,\s*brk:\s*3\s*\}/);
  assert.match(HTML, /classic:\s*\{\s*name:\s*"Classic",\s*focus:\s*25,\s*brk:\s*5\s*\}/);
  assert.match(HTML, /deep:\s*\{\s*name:\s*"Deep Focus",\s*focus:\s*40,\s*brk:\s*10\s*\}/);
  assert.match(HTML, /<script src="src\/streak\.js(?:\?v=[\w.-]+)?"><\/script>/);
  assert.match(HTML, /<script src="src\/garden\.js(?:\?v=[\w.-]+)?"><\/script>/);
  assert.match(HTML, /<script src="src\/knowledge-base\.js(?:\?v=[\w.-]+)?"><\/script>/);
  assert.match(HTML, /<script src="src\/learning-ai\.js(?:\?v=[\w.-]+)?"><\/script>/);
  assert.match(HTML, /<script src="src\/arena-questions\.js(?:\?v=[\w.-]+)?"><\/script>/);
  assert.match(HTML, /<script src="src\/arena\.js(?:\?v=[\w.-]+)?"><\/script>/);
  assert.match(HTML, /<script src="src\/voice-input\.js(?:\?v=[\w.-]+)?"><\/script>/);
  assert.match(HTML, /voice-quick/);
  assert.match(HTML, /window\.BloomiVoice/);
  // Kiểm tra vườn 3D dùng Three.js bản cố định 0.160.0, nạp lười, đủ 4 giống cây và dọn dẹp khi rời trang
  assert.match(HTML, /three@0\.160\.0\/build\/three\.min\.js/);
  assert.match(HTML, /const SEEDS = \{/);
  ["rice:", "tomato:", "sunflower:", "rose:"].forEach(k => assert.ok(HTML.includes(k), `thiếu giống cây ${k}`));
  assert.match(HTML, /window\.BloomiGarden3D = G3D;/);
  assert.match(HTML, /G3D\.unmount\(\);/);
  assert.match(HTML, /renderer\.forceContextLoss\(\)/);
  assert.match(HTML, /prefers-reduced-motion: reduce/);
  assert.match(HTML, /@media \(max-width:760px\) \{\s*\.navfoot \{ display: none !important \}/);
});

test("đã gỡ bỏ hoàn toàn phần đăng nhập Firebase cũ và chuyển sang Supabase Auth mới", () => {
  ["firebasejs", "FIREBASE_CONFIG", "identitytoolkit", "firestore.googleapis.com", "fbAuth", "fbDb", "id=\"gate\"", "data-gate="].forEach(old => {
    assert.equal(HTML.includes(old), false, `không được còn mã Firebase/gate cũ: ${old}`);
  });
  assert.match(HTML, /@supabase\/supabase-js@2\/dist\/umd\/supabase\.min\.js/);
  assert.match(HTML, /https:\/\/yqmdkpqrgzchsiigcpal\.supabase\.co/);
  assert.match(HTML, /sb_publishable_V_YDXu2BPylc1bQgtzFyAw_EoMw2PsU/);
  assert.match(HTML, /id="auth-view"/);
  assert.match(HTML, /data-auth="/);
  assert.match(HTML, /from\("bloomi_data"\)/);
  assert.match(HTML, /PASSWORD_RECOVERY/);
  assert.match(HTML, /auth-resend/);
  assert.match(HTML, /external\.google/);
  assert.match(HTML, /let sessionTask = null, sessionUid = "", userMeta = null;/);
  assert.match(HTML, /if \(sessionTask && sessionUid === u\.uid\) return sessionTask;/);
  assert.match(HTML, /function mergeState\(target, prev\)/);
  assert.match(HTML, /BloomiStreak\.merge\(target, prev\)/);
  assert.match(HTML, /window\.addEventListener\("online"/);
  assert.match(HTML, /S\.resetAt = Date\.now\(\);/);
});

test("không lẫn tên công cụ nội bộ hay tệp phụ trợ ngoài sản phẩm trong kho mã nguồn", () => {
  const forbidden = /\b(ponytail|superpowers|graphify|matt\s*pocock|ui-ux-pro-max)\b/i;
  const filesToCheck = ["index.html", "README.md", "PROJECT_AUDIT.md", "EXISTING_FEATURE_INVENTORY.md", "SYSTEM_ARCHITECTURE.md", "CHANGE_IMPACT_ANALYSIS.md", "REGRESSION_TEST_PLAN.md", "sql/arena_setup.sql", ...MODULES];
  filesToCheck.forEach(rel => {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(content, forbidden, `${rel} không được chứa tên công cụ nội bộ`);
  });
  ["CONTEXT.md", "design-system", "docs", "scripts", "graphify-out"].forEach(p => {
    assert.equal(fs.existsSync(path.join(ROOT, p)), false, `không nên tồn tại ${p} trong repo sản phẩm`);
  });
});
