// Kiểm thử bộ tách nhiệm vụ bằng giọng nói tiếng Việt và vòng đời Web Speech API.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const V = require(path.join(__dirname, "..", "src", "voice-input.js"));

const TODAY = "2026-12-30";

test("tách đúng tên việc, môn học và thời lượng dạng số/nói", () => {
  const c1 = V.parseVoiceTask("Làm bài tập Toán 30 phút", { today: TODAY });
  assert.equal(c1.title, "Làm bài tập Toán");
  assert.equal(c1.subject, "Toán");
  assert.equal(c1.min, 30);
  assert.equal(c1.hasDuration, true);

  const c2 = V.parseVoiceTask("Thêm việc ôn từ vựng Tiếng Anh nửa tiếng", { today: TODAY });
  assert.equal(c2.subject, "Tiếng Anh");
  assert.equal(c2.min, 30);
  assert.equal(c2.title, "Ôn từ vựng Tiếng Anh");

  const c3 = V.parseVoiceTask("Làm đề cương Vật lý 1 tiếng rưỡi", { today: TODAY });
  assert.equal(c3.subject, "Vật lý");
  assert.equal(c3.min, 90);

  const c4 = V.parseVoiceTask("Đọc chương 3 Sinh học 45p", { today: TODAY });
  assert.equal(c4.subject, "Sinh học");
  assert.equal(c4.min, 45);

  const c5 = V.parseVoiceTask("Giải bài Hóa học hai mươi lăm phút", { today: TODAY });
  assert.equal(c5.subject, "Hóa học");
  assert.equal(c5.min, 25);

  const c6 = V.parseVoiceTask("Nhắc tôi làm bài tập Tin học một tiếng", { today: TODAY });
  assert.equal(c6.subject, "Tin học");
  assert.equal(c6.min, 60);
});

test("tách đúng hạn ngày tương đối và ngày cụ thể", () => {
  const d1 = V.parseVoiceTask("Nộp báo cáo Vật lý 40 phút hạn ngày mai", { today: TODAY });
  assert.equal(d1.date, "2026-12-31");
  assert.equal(d1.min, 40);
  assert.equal(d1.subject, "Vật lý");

  const d2 = V.parseVoiceTask("Ôn kiểm tra Ngữ văn ngày kia", { today: TODAY });
  assert.equal(d2.date, "2027-01-01");
  assert.equal(d2.subject, "Ngữ văn");

  const d3 = V.parseVoiceTask("Làm đề Toán hạn 05/01", { today: TODAY });
  assert.equal(d3.date, "2027-01-05");
  assert.equal(d3.subject, "Toán");

  const d4 = V.parseVoiceTask("Tóm tắt Lịch sử hôm nay 20 phút", { today: TODAY });
  assert.equal(d4.date, "2026-12-30");
  assert.equal(d4.subject, "Lịch sử");
});

test("chống nhận nhầm từ đơn tiếng Việt thành môn học và hỗ trợ môn tự nhập", () => {
  const f1 = V.parseVoiceTask("Xử lý số liệu thực nghiệm 20 phút", { today: TODAY });
  assert.equal(f1.subject, "", "xử lý không được nhận nhầm thành Vật lý");

  const f2 = V.parseVoiceTask("Đọc văn bản thông tin 15 phút", { today: TODAY });
  assert.equal(f2.subject, "", "văn bản / thông tin không được nhận nhầm thành Văn/Tin");

  const f3 = V.parseVoiceTask("Ghi lịch sử dụng phòng máy 10 phút", { today: TODAY });
  assert.equal(f3.subject, "", "lịch sử dụng không được nhận nhầm thành Lịch sử");

  // Có ngữ cảnh "môn/bài/ôn/kiểm tra" thì nhận đúng
  const ok1 = V.parseVoiceTask("Ôn lý 25 phút", { today: TODAY });
  assert.equal(ok1.subject, "Vật lý");

  const ok2 = V.parseVoiceTask("Làm bài tập Ielts Speaking 45 phút", { knownSubjects: ["Ielts Speaking"], today: TODAY });
  assert.equal(ok2.subject, "Ielts Speaking");
});

test("kẹp thời lượng hợp lệ [5, 240] và dịch thông báo lỗi rõ ràng", () => {
  assert.equal(V.parseVoiceTask("Đọc bài 2 phút").min, 5);
  assert.equal(V.parseVoiceTask("Ôn thi 600 phút").min, 240);
  assert.equal(V.parseVoiceTask("Soạn bài").hasDuration, false);
  assert.equal(V.parseVoiceTask("Soạn bài").min, 25);

  assert.match(V.errorMessage("not-allowed"), /quyền micro/i);
  assert.match(V.errorMessage("no-speech"), /chưa nghe rõ/i);
  assert.match(V.errorMessage("unsupported"), /chưa hỗ trợ/i);
});

test("vòng đời SpeechRecognition start / interim / final / stop an toàn", () => {
  const orig = global.webkitSpeechRecognition;
  let lastInst = null;
  class MockRec {
    constructor() { lastInst = this; this.aborted = false; }
    start() { if (this.onstart) this.onstart(); }
    abort() { this.aborted = true; if (this.onend) this.onend(); }
    stop() { if (this.onend) this.onend(); }
  }
  global.webkitSpeechRecognition = MockRec;
  try {
    // Module kiểm tra root (global/window) qua closure -> test hàm errorMessage & stop/isSupported
    const V2 = require("node:module").createRequire(__filename);
    delete require.cache[require.resolve("../src/voice-input.js")];
    const VFresh = V2("../src/voice-input.js");
    const states = [], interims = [], finals = [];
    const ok = VFresh.start({
      lang: "vi-VN",
      tag: "mine",
      onStateChange: s => states.push(s),
      onInterim: t => interims.push(t),
      onFinal: t => finals.push(t)
    });
    assert.equal(ok, true);
    assert.equal(VFresh.isListening(), true);
    assert.equal(VFresh.currentTag(), "mine");
    lastInst.onresult({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: "Làm bài" } }] });
    lastInst.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "Làm bài Toán 20 phút" } }] });
    VFresh.stop();
    assert.equal(VFresh.isListening(), false);
    assert.equal(lastInst.aborted, true);
    assert.deepEqual(interims, ["Làm bài", "Làm bài Toán 20 phút"]);
    assert.deepEqual(finals, ["Làm bài Toán 20 phút"]);
  } finally {
    if (orig === undefined) delete global.webkitSpeechRecognition;
    else global.webkitSpeechRecognition = orig;
  }
});
