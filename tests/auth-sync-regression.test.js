// Kiểm thử hồi quy cú pháp, hằng số bảo toàn, các bản sửa lỗi xác thực/đồng bộ và độ sạch kho mã nguồn.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const MODULES = ["src/streak.js", "src/garden.js", "src/knowledge-base.js", "src/learning-ai.js"];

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

test("bảo toàn toàn bộ tuyến trang, cấu hình Firebase/Gemini và công thức chu kỳ vườn lúa 48 GP", () => {
  ["dashboard", "profile", "tasks", "pomodoro", "analytics", "procrastination", "garden"].forEach(r => {
    assert.match(HTML, new RegExp(`"${r}"`), `thiếu route ${r}`);
  });
  assert.match(HTML, /admin:\s*\(\)\s*=>\s*adminHTML\(\)/, "thiếu route admin");
  assert.match(HTML, /projectId:\s*"ftcchan-320ae"/);
  assert.match(HTML, /GEMINI_DEFAULT_MODEL\s*=\s*"gemini-3\.5-flash-lite"/);
  assert.match(HTML, /loadSharedAiConfig\(\)/);
  assert.match(HTML, /const TH = \[0, 5, 12, 22, 34, 42, 48\];/, "7 giai đoạn phải giữ tổng chu kỳ 48 GP");
  assert.match(HTML, /const CAP = 15;/, "giới hạn 15 GP/ngày phải được giữ nguyên");
  assert.match(HTML, /easy:\s*\{\s*name:\s*"Easy Start",\s*focus:\s*10,\s*brk:\s*3\s*\}/);
  assert.match(HTML, /classic:\s*\{\s*name:\s*"Classic",\s*focus:\s*25,\s*brk:\s*5\s*\}/);
  assert.match(HTML, /deep:\s*\{\s*name:\s*"Deep Focus",\s*focus:\s*40,\s*brk:\s*10\s*\}/);
  assert.match(HTML, /<script src="src\/streak\.js"><\/script>/);
  assert.match(HTML, /<script src="src\/garden\.js"><\/script>/);
  assert.match(HTML, /<script src="src\/knowledge-base\.js"><\/script>/);
  assert.match(HTML, /<script src="src\/learning-ai\.js"><\/script>/);
});

test("kiểm tra các bản sửa lỗi xác thực & đồng bộ D1–D4", () => {
  // D1: không return sớm trước onAuthStateChanged khi mở link đặt lại mật khẩu
  const bootStart = HTML.indexOf("async function boot()");
  const bootBody = HTML.slice(bootStart);
  const resetIdx = bootBody.indexOf('params.get("mode") === "resetPassword"');
  const listenerIdx = bootBody.indexOf("fbAuth.onAuthStateChanged(");
  assert.ok(resetIdx > 0 && listenerIdx > resetIdx);
  assert.doesNotMatch(bootBody.slice(resetIdx, listenerIdx), /\breturn;/, "resetPassword không được return trước onAuthStateChanged");

  // D2: chống gọi đồng thời startSession
  assert.match(HTML, /let sessionTask = null, sessionUid = "", resetGate = null;/);
  assert.match(HTML, /if \(sessionTask && sessionUid === u\.uid\) return sessionTask;/);

  // D3: redirect fallback + getRedirectResult + kiểm tra đầy đủ authorizedDomains
  assert.match(HTML, /fbAuth\.getRedirectResult\(\)/);
  assert.match(HTML, /fbAuth\.signInWithRedirect\(provider\)/);
  assert.match(HTML, /g-google-redir/);
  assert.doesNotMatch(HTML, /authorizedDomains \|\| \[\]\)\.slice\(0, 4\)/);
  assert.match(HTML, /doms\.includes\(host\)/);

  // D4: hợp nhất cộng thêm đa thiết bị + retry khi có mạng lại + cờ resetAt
  assert.match(HTML, /function mergeState\(target, prev\)/);
  assert.match(HTML, /BloomiStreak\.merge\(target, prev\)/);
  assert.match(HTML, /window\.addEventListener\("online"/);
  assert.match(HTML, /S\.resetAt = Date\.now\(\);/);
});

test("không lẫn tên công cụ nội bộ hay tệp phụ trợ ngoài sản phẩm trong kho mã nguồn", () => {
  const forbidden = /\b(ponytail|superpowers|graphify|matt\s*pocock|ui-ux-pro-max)\b/i;
  const filesToCheck = ["index.html", "README.md", "PROJECT_AUDIT.md", "EXISTING_FEATURE_INVENTORY.md", "SYSTEM_ARCHITECTURE.md", "CHANGE_IMPACT_ANALYSIS.md", "REGRESSION_TEST_PLAN.md", ...MODULES];
  filesToCheck.forEach(rel => {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(content, forbidden, `${rel} không được chứa tên công cụ nội bộ`);
  });
  ["CONTEXT.md", "design-system", "docs", "scripts", "graphify-out"].forEach(p => {
    assert.equal(fs.existsSync(path.join(ROOT, p)), false, `không nên tồn tại ${p} trong repo sản phẩm`);
  });
});
