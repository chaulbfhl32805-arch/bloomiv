// Kiểm thử toàn diện Module E – Bloomi Arena (PvP, AI, Quick Match, bảo mật SQL, chống gian lận, báo cáo học tập và bảo toàn dữ liệu học).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const Q = require(path.join(ROOT, "src/arena-questions.js"));
const A = require(path.join(ROOT, "src/arena.js"));
const G = require(path.join(ROOT, "src/garden.js"));

test("ngân hàng câu hỏi có đủ 144 câu, cân bằng 9 môn × 4 độ khó, đầy đủ nguồn tham chiếu", () => {
  assert.equal(Q.QUESTIONS.length, 144);
  const subjects = ["math", "physics", "chemistry", "biology", "english", "literature", "history", "geography", "informatics"];
  const diffs = ["beginner", "intermediate", "advanced", "expert"];
  const ids = new Set();

  subjects.forEach(s => {
    const sList = Q.QUESTIONS.filter(q => q.subject === s);
    assert.equal(sList.length, 16, `môn ${s} phải có 16 câu`);
    assert.ok(sList.filter(q => q.q_type === "tf").length >= 3, `môn ${s} phải có ít nhất 3 câu Đúng/Sai`);
    diffs.forEach(d => {
      assert.equal(sList.filter(q => q.difficulty === d).length, 4, `${s}/${d} phải có 4 câu`);
    });
  });

  Q.QUESTIONS.forEach(q => {
    assert.equal(ids.has(q.id), false, `trùng id ${q.id}`);
    ids.add(q.id);
    assert.ok(q.prompt.trim().length >= 8, `prompt quá ngắn: ${q.id}`);
    assert.ok(q.explanation.trim().length >= 12, `explanation quá ngắn: ${q.id}`);
    assert.ok(q.source_ref.trim().length >= 6, `source_ref thiếu: ${q.id}`);
    if (q.q_type === "tf") {
      assert.deepEqual(q.options, ["Đúng", "Sai"]);
      assert.ok(q.correct_index === 0 || q.correct_index === 1);
    } else {
      assert.equal(q.options.length, 4, `câu mcq ${q.id} phải có 4 lựa chọn`);
      assert.ok(q.correct_index >= 0 && q.correct_index <= 3);
    }
  });
});

test("kiểm toán bảo mật sql/arena_setup.sql: RLS, ẩn đáp án, SECURITY DEFINER và seed đủ 144 câu", () => {
  const sql = fs.readFileSync(path.join(ROOT, "sql/arena_setup.sql"), "utf8");
  assert.match(sql, /alter table public\.arena_questions enable row level security;/);
  assert.match(sql, /revoke all on public\.arena_questions from anon, authenticated;/);
  assert.match(sql, /alter table public\.arena_match_secrets enable row level security;/);
  assert.match(sql, /revoke all on public\.arena_match_secrets from anon, authenticated;/);
  assert.match(sql, /alter table public\.arena_matches enable row level security;/);
  assert.match(sql, /revoke insert, update, delete on public\.arena_matches from anon, authenticated;/);
  assert.match(sql, /primary key \(match_id, user_id, q_index\)/);
  assert.match(sql, /alter table public\.arena_queue enable row level security;/);
  assert.match(sql, /for update skip locked/);
  assert.match(sql, /Asia\/Ho_Chi_Minh/);
  Q.QUESTIONS.forEach(q => {
    assert.ok(sql.includes(`'${q.id}'`), `SQL thiếu câu hỏi ${q.id}`);
  });
  // Đảm bảo mã SQL không truy vấn/lộ cột email và không dùng gen_random_bytes (thiếu trên search_path = public của Supabase)
  const sqlNoComments = sql.replace(/--[^\n]*/g, "");
  assert.doesNotMatch(sqlNoComments, /\bemail\b/i);
  assert.doesNotMatch(sqlNoComments, /\bgen_random_bytes\b/i);
  assert.match(sqlNoComments, /\bgen_random_uuid\b/i);
});

test("kịch bản 1–4: tạo/vào phòng riêng, cùng bộ câu hỏi, ẩn đáp án trước khi xong và đồng bộ điểm ưu tiên chính xác", () => {
  const srv = A.createMemoryArenaServer(Q.QUESTIONS);
  let t = 1_000_000;
  srv.setClock(() => t);

  const created = srv.createMatch("u1", { mode: "pvp", subject: "math", difficulty: "intermediate", q_count: 10, q_duration: 20, display_name: "An" });
  assert.equal(created.status, "waiting");
  assert.equal(created.room_code.length, 6);

  const joined = srv.joinRoom("u2", created.room_code, "Bình");
  assert.equal(joined.id, created.id);
  assert.equal(joined.my_side, "guest");
  assert.throws(() => srv.joinRoom("u3", created.room_code, "Cường"), /ROOM_FULL/);

  srv.setReady("u1", created.id, true);
  let s2 = srv.setReady("u2", created.id, true);
  assert.equal(s2.status, "active");

  const s1 = srv.getMatch("u1", created.id);
  assert.deepEqual(s1.questions.map(q => q.id), s2.questions.map(q => q.id), "2 người chơi phải nhận cùng thứ tự câu hỏi");
  // Trước khi kết thúc, không được lộ đáp án đúng hay giải thích
  s1.questions.forEach(q => {
    assert.equal(q.correct_index, undefined);
    assert.equal(q.explanation, undefined);
    assert.equal(q.source_ref, undefined);
  });

  // u1 trả lời đúng 10/10 chậm (18s), u2 trả lời đúng 8/10 rất nhanh (1s) -> u1 phải thắng vì chính xác > tốc độ
  for (let i = 0; i < 10; i++) {
    t += 500;
    const rawQ = srv._debugQuestion(s1.questions[i].id);
    const wrongIdx = rawQ.correct_index === 0 ? 1 : 0;
    const r1 = srv.submitAnswer("u1", created.id, i, rawQ.correct_index, 18000);
    t += 500;
    const r2 = srv.submitAnswer("u2", created.id, i, i < 8 ? rawQ.correct_index : wrongIdx, 1000);
    assert.equal(r1.is_correct, true);
    if (i === 9) {
      assert.equal(r2.state.status, "finished");
      assert.equal(r2.state.winner_side, "host", "đúng nhiều hơn phải thắng dù trả lời chậm hơn");
      assert.ok(r2.state.host_score > r2.state.guest_score);
      assert.equal(typeof r2.state.questions[0].correct_index, "number");
      assert.ok(r2.state.questions[0].explanation.length > 0);
    }
  }
});

test("kịch bản 5: đối thủ mất kết nối >35s thì xử thắng kỹ thuật", () => {
  const srv = A.createMemoryArenaServer(Q.QUESTIONS);
  let t = 5_000_000;
  srv.setClock(() => t);
  const c = srv.createMatch("u1", { mode: "pvp", subject: "physics", difficulty: "beginner", q_count: 10, q_duration: 20, display_name: "An" });
  srv.joinRoom("u2", c.room_code, "Bình");
  srv.setReady("u1", c.id, true);
  srv.setReady("u2", c.id, true);

  t += 40_000;
  const st = srv.getMatch("u1", c.id);
  assert.equal(st.status, "finished");
  assert.equal(st.winner_side, "host");
  assert.equal(st.end_reason, "disconnect");
});

test("kịch bản 6–7: chống gửi trùng, kẹp thời gian gian lận, giới hạn tần suất và chống đoán mò liên tục", () => {
  const srv = A.createMemoryArenaServer(Q.QUESTIONS);
  let t = 2_000_000;
  srv.setClock(() => t);
  const c = srv.createMatch("u1", { mode: "ai", subject: "chemistry", difficulty: "beginner", q_count: 10, q_duration: 20, display_name: "An" });
  const rawQ0 = srv._debugQuestion(c.questions[0].id);

  const first = srv.submitAnswer("u1", c.id, 0, rawQ0.correct_index, -999999);
  assert.equal(first.duplicate, false);
  assert.ok(first.points <= 120, "điểm không bao giờ vượt 120 dù gửi elapsed âm");

  // Rate limit khi spam <250ms
  t += 50;
  assert.throws(() => srv.submitAnswer("u1", c.id, 0, rawQ0.correct_index, 1000), /RATE_LIMITED/);

  // Gửi lại câu 0 sau 300ms phải bị đánh dấu duplicate và không cộng thêm điểm
  t += 300;
  const dup = srv.submitAnswer("u1", c.id, 0, rawQ0.correct_index, 1000);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.state.host_score, first.state.host_score);
  assert.equal(dup.state.host_answered, 1);

  // Đoán sai 3 câu liên tiếp rồi đúng 1 câu nhanh -> không được thưởng tốc độ (đúng đúng 100 điểm)
  for (let i = 1; i <= 3; i++) {
    t += 400;
    const rq = srv._debugQuestion(c.questions[i].id);
    srv.submitAnswer("u1", c.id, i, rq.correct_index === 0 ? 1 : 0, 500);
  }
  t += 400;
  const rq4 = srv._debugQuestion(c.questions[4].id);
  const afterStreak = srv.submitAnswer("u1", c.id, 4, rq4.correct_index, 300);
  assert.equal(afterStreak.points, 100, "sai liên tiếp >=3 câu phải tắt thưởng tốc độ");
});

test("kịch bản 8–9: đấu với AI hoàn chỉnh, báo cáo học tập và giải thích cho từng câu sai", () => {
  const srv = A.createMemoryArenaServer(Q.QUESTIONS);
  let t = 3_000_000;
  srv.setClock(() => t);
  const m = srv.createMatch("u1", { mode: "ai", subject: "mixed", difficulty: "advanced", q_count: 12, q_duration: 20, display_name: "Minh" });
  assert.equal(m.status, "active");
  assert.equal(m.q_count, 12);
  let last = null;
  for (let i = 0; i < 12; i++) {
    t += 500;
    const rq = srv._debugQuestion(m.questions[i].id);
    const pick = i < 9 ? rq.correct_index : (rq.correct_index === 0 ? 1 : 0);
    last = srv.submitAnswer("u1", m.id, i, pick, 4000);
  }
  assert.equal(last.state.status, "finished");
  const report = A.buildPostMatchReport(last.state);
  assert.equal(report.total, 12);
  assert.equal(report.correct, 9);
  assert.equal(report.incorrect, 3);
  assert.equal(report.accuracy, 75);
  assert.equal(report.wrong_items.length, 3);
  report.wrong_items.forEach(w => {
    assert.ok(w.explanation.length >= 12);
    assert.ok(w.source_ref.length >= 6);
    assert.equal(typeof w.correct_index, "number");
  });
});

test("kịch bản 10: Quick Match ghép tương thích, hủy hàng chờ, tổng quan và phần thưởng trang trí không đụng nhiệm vụ/chuỗi học", () => {
  const srv = A.createMemoryArenaServer(Q.QUESTIONS);
  let t = 4_000_000;
  srv.setClock(() => t);

  const q1 = srv.quickQueue("u1", "join", { subject: "math", difficulty: "intermediate", q_count: 10, q_duration: 20, display_name: "An" });
  assert.equal(q1.queued, true);
  assert.equal(q1.matched, false);

  // Hủy hàng chờ rồi vào lại
  const cancel = srv.quickQueue("u1", "cancel");
  assert.equal(cancel.queued, false);
  srv.quickQueue("u1", "join", { subject: "math", difficulty: "intermediate", q_count: 10, q_duration: 20, display_name: "An" });

  // u2 khác độ khó không ghép nhầm
  const qOther = srv.quickQueue("u2", "join", { subject: "math", difficulty: "expert", q_count: 10, q_duration: 20, display_name: "Lan" });
  assert.equal(qOther.matched, false);

  // u3 cùng độ khó + mixed tương thích ghép được ngay
  const q3 = srv.quickQueue("u3", "join", { subject: "mixed", difficulty: "intermediate", q_count: 10, q_duration: 20, display_name: "Bình" });
  assert.equal(q3.matched, true);
  assert.equal(q3.state.mode, "quick");
  assert.equal(q3.state.status, "active");

  // Không tạo session ghép trùng khi đã có trận active
  const q1Again = srv.quickQueue("u1", "poll", { subject: "math", difficulty: "intermediate" });
  assert.equal(q1Again.matched, true);
  assert.equal(q1Again.state.id, q3.state.id);

  // Hoàn tất 3 trận -> mở khóa đồ trang trí lantern, giữ nguyên COLLECTION = 6
  const dec = A.computeDecorativeRewards({ total: 3, wins: 1, best_10q_accuracy: 80 });
  assert.equal(dec.unlocked.lantern, true);
  assert.equal(dec.unlocked.scholar_flag, undefined);
  const dec2 = A.computeDecorativeRewards({ total: 3, wins: 1, best_10q_accuracy: 90 });
  assert.equal(dec2.unlocked.scholar_flag, true);
  assert.equal(G.COLLECTION.length, 6, "giữ nguyên 6 giống lúa trong bộ sưu tập vườn");
  assert.ok(G.decoSVG("lantern").includes("<svg"));
  assert.ok(G.decoSVG("scholar_flag").includes("<svg"));
});

test("createRealtimeRoomAdapter đồng bộ thật 2 người chơi (tạo phòng RW, vào phòng, sẵn sàng, trả lời & mở giải thích)", async () => {
  const rooms = new Map();
  const makeSb = () => ({
    channel(topic) {
      const ch = {
        handlers: {},
        on(_type, filter, fn) { ch.handlers[filter.event] = fn; return ch; },
        subscribe(cb) {
          if (!rooms.has(topic)) rooms.set(topic, []);
          rooms.get(topic).push(ch);
          setImmediate(() => cb && cb("SUBSCRIBED"));
          return ch;
        },
        send(msg) {
          const peers = (rooms.get(topic) || []).filter(p => p !== ch);
          peers.forEach(p => { if (p.handlers[msg.event]) p.handlers[msg.event]({ payload: msg.payload }); });
        }
      };
      return ch;
    },
    removeChannel(ch) {
      rooms.forEach((arr, k) => rooms.set(k, arr.filter(x => x !== ch)));
    }
  });

  const host = A.createRealtimeRoomAdapter(makeSb(), Q.QUESTIONS);
  const guest = A.createRealtimeRoomAdapter(makeSb(), Q.QUESTIONS);

  let hostState = await host.createMatch({ mode: "pvp", subject: "math", difficulty: "beginner", q_count: 10, q_duration: 20, display_name: "Minh" });
  assert.match(hostState.room_code, /^RW[A-Z2-9]{4}$/);
  assert.equal(hostState.status, "waiting");

  host.watchMatch(hostState.id, st => { hostState = st; });
  let guestState = await guest.joinRoom(hostState.room_code, "Lan");
  guest.watchMatch(guestState.id, st => { guestState = st; });
  assert.equal(guestState.my_side, "guest");
  assert.equal(hostState.guest_name, "Lan");

  await host.setReady(hostState.id, true);
  guestState = await guest.setReady(guestState.id, true);
  assert.equal(hostState.status, "active");
  assert.equal(guestState.status, "active");
  assert.deepEqual(hostState.questions.map(q => q.id), guestState.questions.map(q => q.id));
  assert.equal(hostState.questions[0].correct_index, undefined, "không lộ đáp án trước khi xong");

  for (let i = 0; i < 10; i++) {
    await host.submitAnswer(hostState.id, i, 0, 2000);
    guestState = (await guest.submitAnswer(guestState.id, i, 0, 3000)).state;
  }
  assert.equal(hostState.status, "finished");
  assert.equal(guestState.status, "finished");
  assert.equal(typeof guestState.questions[0].correct_index, "number");
  assert.ok(guestState.questions[0].explanation.length > 0);
  host.stopWatch(); guest.stopWatch();
});

test("cleanRoomCode trích xuất đúng mã phòng từ chuỗi thường, có khoảng trắng/gạch và link mời", () => {
  assert.equal(A.cleanRoomCode("rw9sx7"), "RW9SX7");
  assert.equal(A.cleanRoomCode("  rw-9s x7 "), "RW9SX7");
  assert.equal(A.cleanRoomCode("Mã phòng: RW9SX7"), "RW9SX7");
  assert.equal(A.cleanRoomCode("https://chaulbfhl32805-arch.github.io/bloomiv/?join=RW9SX7#arena"), "RW9SX7");
  assert.equal(A.cleanRoomCode("https://chaulbfhl32805-arch.github.io/bloomiv/#arena?join=ab12cd"), "AB12CD");
  assert.equal(A.cleanRoomCode("  "), "");
});

test("createRealtimeRoomAdapter dùng Presence để Guest vẫn vào sảnh chờ khi tab Host bị đóng băng", async () => {
  const topics = new Map();
  let hostFrozen = false;

  const getRoom = topic => {
    if (!topics.has(topic)) topics.set(topic, { peers: [], presence: new Map() });
    return topics.get(topic);
  };

  const makeSb = isHost => ({
    channel(topic, opts) {
      const pKey = (opts && opts.config && opts.config.presence && opts.config.presence.key) || Math.random().toString(36).slice(2);
      const room = getRoom(topic);
      const ch = {
        handlers: {},
        presenceHandlers: [],
        on(type, filter, fn) {
          if (type === "broadcast") ch.handlers[filter.event] = fn;
          if (type === "presence") ch.presenceHandlers.push(fn);
          return ch;
        },
        presenceState() {
          const out = {};
          room.presence.forEach((val, key) => { out[key] = [val]; });
          return out;
        },
        async track(payload) {
          room.presence.set(pKey, payload);
          room.peers.forEach(peer => {
            if (isHost && peer === ch && hostFrozen) return;
            peer.presenceHandlers.forEach(fn => fn());
          });
          return "ok";
        },
        async untrack() {
          room.presence.delete(pKey);
          room.peers.forEach(peer => peer.presenceHandlers.forEach(fn => fn()));
          return "ok";
        },
        subscribe(cb) {
          room.peers.push(ch);
          setImmediate(() => {
            cb && cb("SUBSCRIBED");
            ch.presenceHandlers.forEach(fn => fn());
          });
          return ch;
        },
        send(msg) {
          room.peers.forEach(peer => {
            if (peer === ch) return;
            if (peer._isHost && hostFrozen) return;
            if (peer.handlers[msg.event]) peer.handlers[msg.event]({ payload: msg.payload });
          });
          return Promise.resolve("ok");
        },
        _isHost: isHost
      };
      return ch;
    },
    removeChannel(ch) {
      topics.forEach(room => {
        room.peers = room.peers.filter(p => p !== ch);
      });
    }
  });

  const host = A.createRealtimeRoomAdapter(makeSb(true), Q.QUESTIONS);
  const guest = A.createRealtimeRoomAdapter(makeSb(false), Q.QUESTIONS);

  let hostState = await host.createMatch({ mode: "pvp", subject: "math", difficulty: "beginner", q_count: 10, q_duration: 20, display_name: "Minh" });
  host.watchMatch(hostState.id, st => { hostState = st; });
  await new Promise(r => setImmediate(r));

  // Đóng băng tab Host (giả lập chuyển sang Zalo/Messenger trên điện thoại)
  hostFrozen = true;

  const guestState = await guest.joinRoom(hostState.room_code, "Lan");
  assert.equal(guestState.my_side, "guest");
  assert.equal(guestState.room_code, hostState.room_code);
  assert.equal(guestState.host_name, "Minh");
  assert.equal(guestState.questions.length, 10);
  assert.equal(guestState.questions[0].correct_index, undefined, "không lộ đáp án trong Presence");

  // Khi tab Host mở lại và đồng bộ Presence, Host tự nhận Guest vào phòng
  hostFrozen = false;
  const room = topics.get("bloomi-room:" + hostState.room_code);
  room.peers.forEach(p => p.presenceHandlers.forEach(fn => fn()));
  assert.equal(hostState.guest_name, "Lan");

  await host.leaveMatch();
  await guest.leaveMatch();
});

test("handleInput giữ nguyên mã phòng khi loadOverview repaint và onLeave không hủy kênh phòng khi ở lobby", async () => {
  let removed = 0;
  let rendered = "";
  const sb = {
    channel() {
      const ch = {
        on() { return ch; },
        subscribe(cb) { setImmediate(() => cb && cb("SUBSCRIBED")); return ch; },
        send() { return Promise.resolve("ok"); },
        track() { return Promise.resolve("ok"); },
        untrack() { return Promise.resolve("ok"); },
        presenceState() { return {}; }
      };
      return ch;
    },
    removeChannel() { removed++; }
  };

  A.init({
    getSb: () => sb,
    getUser: () => null,
    hasCloud: () => true,
    getDisplayName: () => "TestUser",
    getArenaState: () => ({ xp: 0 }),
    isArenaRoute: () => true,
    toast: () => {},
    paint: () => { rendered = A.render(); },
    awardRewards: () => {}
  });

  A.handleInput({ id: "arena-join-inp", value: "rw12ab" });
  await A.loadOverview();
  assert.match(rendered, /value="rw12ab"/i, "loadOverview không được xóa mã đang gõ");

  await A.handleAction("arena-create-pvp");
  assert.match(A.render(), /arena-code-big/);
  const beforeLeave = removed;
  A.onLeave();
  assert.equal(removed, beforeLeave, "rời tab #arena tạm thời khi đang ở lobby không được hủy kênh phòng");

  await A.handleAction("arena-leave");
  assert.ok(removed > beforeLeave, "chủ động rời phòng phải dọn kênh");
});

