// Kiểm thử chuỗi ngày học + vườn lúa mở rộng. Chạy: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const ST = require("../src/streak.js");
const G = require("../src/garden.js");

const base = () => ({ tasks: [], sessions: [], garden: { gp: 0, cycle: 1, awarded: {}, harvests: [], day: { d: "", gp: 0 }, n: 0 } });

test("vnDate dùng giờ Việt Nam (UTC+7)", () => {
  assert.equal(ST.vnDate(new Date("2026-12-28T16:59:00Z")), "2026-12-28");
  assert.equal(ST.vnDate(new Date("2026-12-28T17:00:00Z")), "2026-12-29"); // 00:00 ở Hà Nội
});

test("mở web không tính; việc đã xong và phiên Pomodoro hợp lệ mới tính", () => {
  const S = base();
  ST.capture(S, "2026-12-28");
  assert.equal(ST.stats(S, "2026-12-28").total, 0);
  S.sessions.push({ id: "s1", date: "2026-12-28", actual: 3, completed: false }); // quá ngắn
  ST.capture(S, "2026-12-28");
  assert.equal(ST.stats(S, "2026-12-28").total, 0);
  S.sessions.push({ id: "s2", date: "2026-12-28", actual: 25, completed: true });
  ST.capture(S, "2026-12-28");
  assert.equal(ST.stats(S, "2026-12-28").current, 1);
});

test("không tăng trùng: cùng bản ghi / cùng ngày chỉ tính một lần", () => {
  const S = base();
  S.tasks.push({ id: "a", date: "2026-12-28", done: true }, { id: "b", date: "2026-12-28", done: true });
  ST.capture(S, "2026-12-28"); ST.capture(S, "2026-12-28"); ST.capture(S, "2026-12-28");
  const st = ST.stats(S, "2026-12-28");
  assert.equal(st.current, 1); assert.equal(st.total, 1);
  assert.equal(S.learn.days["2026-12-28"].t, 2);
});

test("lần đầu: lịch sử cũ được tính đúng ngày; sau đó việc xong tính vào hôm nay", () => {
  const S = base();
  S.tasks.push({ id: "a", date: "2026-12-25", done: true }, { id: "b", date: "2026-12-26", done: true }, { id: "c", date: "2026-12-27", done: true });
  ST.capture(S, "2026-12-28");
  let st = ST.stats(S, "2026-12-28");
  assert.equal(st.current, 3, "chuỗi còn sống vì hôm qua có học");
  assert.equal(st.today, false);
  S.tasks.push({ id: "d", date: "2026-12-20", done: true }); // việc cũ tích xong hôm nay
  ST.capture(S, "2026-12-28");
  st = ST.stats(S, "2026-12-28");
  assert.equal(st.current, 4); assert.equal(st.today, true);
});

test("đứt chuỗi khi bỏ qua một ngày, kỷ lục không giảm", () => {
  const S = base();
  ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].forEach((d, i) => S.sessions.push({ id: "x" + i, date: d, actual: 25, completed: true }));
  ST.capture(S, "2026-12-10");
  const st = ST.stats(S, "2026-12-10");
  assert.equal(st.current, 0); assert.equal(st.longest, 4);
  const fresh = ST.award(S, st, "2026-12-10T00:00:00Z");
  assert.deepEqual(fresh.map(m => m.d), [3]);
  assert.deepEqual(ST.award(S, st, "2026-12-11T00:00:00Z"), [], "mốc chỉ thưởng một lần");
});

test("hợp nhất nhiều thiết bị không mất ngày học, chạy lại không đổi", () => {
  const A = base(), B = base();
  A.sessions.push({ id: "a1", date: "2026-12-27", actual: 25, completed: true }); ST.capture(A, "2026-12-27");
  B.tasks.push({ id: "b1", date: "2026-12-28", done: true }); ST.capture(B, "2026-12-28");
  assert.equal(ST.merge(B, A), true);
  assert.equal(ST.stats(B, "2026-12-28").current, 2);
  assert.equal(ST.merge(B, A), false, "idempotent");
});

test("lịch tháng bắt đầu từ thứ Hai", () => {
  const cells = ST.monthCells("2026-12-28"); // 1/12/2026 là thứ Ba
  assert.equal(cells[0], null); assert.equal(cells[1], "2026-12-01"); assert.equal(cells.filter(Boolean).length, 31);
});

test("mùa theo tháng, thời tiết ổn định theo ngày và chỉ thuộc 5 loại", () => {
  assert.equal(G.seasonOf("2026-03-01"), "spring"); assert.equal(G.seasonOf("2026-06-15"), "summer");
  assert.equal(G.seasonOf("2026-09-15"), "autumn"); assert.equal(G.seasonOf("2026-12-28"), "winter"); assert.equal(G.seasonOf("2027-01-05"), "winter");
  for (let i = 1; i <= 28; i++) {
    const d = `2026-02-${String(i).padStart(2, "0")}`;
    assert.equal(G.weatherOf(d), G.weatherOf(d));
    assert.ok(Object.keys(G.WEATHER).includes(G.weatherOf(d)));
  }
});

test("bộ sưu tập: mở khóa đúng điều kiện, không trùng, giữ thời điểm mở khóa", () => {
  const S = base();
  assert.deepEqual(G.syncCollection(S, { harvests: 0, days: 0, longest: 0 }, "t0"), []);
  const f1 = G.syncCollection(S, { harvests: 5, days: 12, longest: 4 }, "t1");
  assert.deepEqual(f1.map(x => x.id), ["regular", "green", "golden"]);
  const f2 = G.syncCollection(S, { harvests: 5, days: 30, longest: 4 }, "t2");
  assert.deepEqual(f2.map(x => x.id), ["crystal"]);
  assert.equal(S.garden.coll.regular, "t1", "không ghi đè thời điểm cũ");
  assert.deepEqual(G.syncCollection(S, { harvests: 9, days: 99, longest: 13 }, "t3"), [], "radiant cần cả 10 vụ và chuỗi 14");
  assert.deepEqual(G.syncCollection(S, { harvests: 20, days: 100, longest: 14 }, "t4").map(x => x.id), ["radiant", "heritage"]);
  assert.equal(G.COLLECTION.length, 6);
  assert.deepEqual(G.COLLECTION.map(x => x.rarity), ["common", "uncommon", "rare", "epic", "legendary", "mythic"]);
});

test("7 giai đoạn và HTML hiển thị không lỗi", () => {
  assert.equal(G.STAGE_NAMES.length, 7);
  const S = base(); G.syncCollection(S, { harvests: 1 }, "2026-12-28T00:00:00Z");
  const html = G.sceneHTML({ season: "winter", weather: "mist", plant: "<svg></svg>", stageName: "Lúa chín", decos: ["kite", "nope"], ready: true });
  assert.match(html, /gs-mist/); assert.match(html, /ready/); assert.doesNotMatch(html, /undefined/);
  assert.match(G.collectionHTML(S, { harvests: 1, days: 1, longest: 1 }), /1\/6/);
  assert.match(G.itemDetailHTML("heritage", S, { harvests: 2, days: 3, longest: 1 }), /2\/20/);
  assert.match(G.itemDetailHTML("heritage", S, { harvests: 2, days: 3, longest: 1 }), /Lúa di sản/, "vật phẩm khóa vẫn hiển thị tên thật");
  assert.match(G.itemDetailHTML("heritage", S, { harvests: 2, days: 3, longest: 1 }), /Chưa mở khóa/);
  assert.match(G.harvestDialogHTML({ cycle: 2, season: "winter", weather: "sunny" }, [G.COLLECTION[0]], 1), /Lúa thường/);
});

test("chống giả mạo: không chấp nhận ngày tương lai, best/awards/coll vượt điều kiện", () => {
  const S = base();
  S.learn = { v: 1, days: { "2026-12-28": { t: 1 }, "2099-01-01": { t: 9 } }, seen: {}, best: 500, awards: { 3: "fake", 100: "fake" } };
  const st = ST.stats(S, "2026-12-28");
  assert.equal(st.total, 1, "loại ngày tương lai");
  assert.equal(st.longest, 1, "kỷ lục không vượt quá tổng ngày hợp lệ");
  ST.award(S, st, "2026-12-28T00:00:00Z");
  assert.equal(S.learn.best, 1);
  assert.deepEqual(Object.keys(S.learn.awards), [], "xóa mốc chưa đạt");
  S.garden.coll = { heritage: "2026-12-28T00:00:00Z", bogus_id: "2026-12-28T00:00:00Z" };
  G.syncCollection(S, { harvests: 0, days: 1, longest: 1 }, "2026-12-28T00:00:00Z");
  assert.deepEqual(Object.keys(S.garden.coll), [], "loại bỏ giống lúa giả mạo hoặc chưa đủ điều kiện");
});

test("phiên Pomodoro mới tính vào ngày giờ Việt Nam hiện tại sau lần chạy đầu", () => {
  const S = base();
  ST.capture(S, "2026-12-28");
  S.sessions.push({ id: "tz1", date: "2026-12-27", actual: 25, completed: true });
  ST.capture(S, "2026-12-28");
  assert.equal(ST.stats(S, "2026-12-28").today, true);
  assert.equal(S.learn.days["2026-12-28"].s, 1);
});

test("hộp thoại thu hoạch hiển thị đúng từng loại cây (cà chua, hướng dương, hoa hồng, lúa)", () => {
  const t = G.harvestDialogHTML({ cycle: 2, seed: "tomato", season: "spring", weather: "sunny" }, [], 2);
  assert.match(t, /rổ cà chua chín đỏ/i);
  assert.doesNotMatch(t, /bó lúa/i);
  const sf = G.harvestDialogHTML({ cycle: 3, seed: "sunflower", season: "summer", weather: "sunny" }, [], 3);
  assert.match(sf, /hướng dương/i);
  assert.doesNotMatch(sf, /bó lúa/i);
  const rs = G.harvestDialogHTML({ cycle: 4, seed: "rose", season: "autumn", weather: "cloudy" }, [], 4);
  assert.match(rs, /hoa hồng/i);
  assert.doesNotMatch(rs, /bó lúa/i);
  const rc = G.harvestDialogHTML({ cycle: 1, season: "winter", weather: "mist" }, [], 1);
  assert.match(rc, /1 bó lúa vụ 1/i);
});
