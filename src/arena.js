/* Bloomi Arena – Đấu trường tri thức (PvP 1v1 thời gian thực, Ghép trận nhanh, Đấu với AI).
 * Module độc lập: không thay đổi logic nhiệm vụ, không tự cộng chuỗi ngày học (S.learn) hay GP vườn lúa gốc.
 * Chỉ trao XP trang trí, huy hiệu học thuật và vật trang trí vườn lúa (lantern, scholar_flag). */
(function (root) {
  "use strict";

  const QMOD = typeof module !== "undefined" && module.exports
    ? require("./arena-questions.js")
    : (root.BloomiArenaQuestions || { SUBJECTS: [], DIFFICULTIES: [], QUESTIONS: [], selectMatchQuestions: () => [] });

  const LOCAL_KEY = "bloomi:arena_local:v1";
  const AI_ACCURACY = { beginner: 0.55, intermediate: 0.72, advanced: 0.85, expert: 0.94 };
  const AI_NAMES = {
    beginner: "AI Mạ Non",
    intermediate: "AI Bông Xanh",
    advanced: "AI Hạt Vàng",
    expert: "AI Học Giả"
  };

  const BADGES = [
    { id: "first_match", name: "Bước chân đầu tiên", desc: "Hoàn thành trận đầu tiên", need: s => s.total >= 1 },
    { id: "three_wins", name: "Bản lĩnh thi đấu", desc: "Chiến thắng 3 trận", need: s => s.wins >= 3 },
    { id: "sharp_mind", name: "Tư duy chuẩn xác", desc: "Đạt ≥90% chính xác trong 1 trận từ 10 câu", need: s => (s.best_10q_accuracy || 0) >= 90 },
    { id: "streak_3", name: "Chuỗi 3 chiến thắng", desc: "Thắng liên tiếp 3 trận", need: s => (s.best_win_streak || 0) >= 3 },
    { id: "scholar_10", name: "Học giả bền bỉ", desc: "Hoàn thành 10 trận đấu", need: s => s.total >= 10 },
    { id: "champion_5", name: "Kiện tướng tri thức", desc: "Chiến thắng 5 trận", need: s => s.wins >= 5 }
  ];

  const DECO_REWARDS = [
    { id: "lantern", name: "Đèn lồng hiếu học", desc: "Hoàn thành 3 trận Đấu trường", need: s => s.total >= 3 },
    { id: "scholar_flag", name: "Cờ trạng nguyên", desc: "Thắng 5 trận hoặc đạt ≥90% (trận ≥10 câu)", need: s => s.wins >= 5 || (s.best_10q_accuracy || 0) >= 90 }
  ];

  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const sanitizeName = s => String(s || "").replace(/[<>"'`]/g, "").trim().slice(0, 32) || "Học sinh Bloomi";
  function cleanRoomCode(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    const jm = s.match(/[?&]join=([A-Za-z0-9_-]{4,12})/i);
    if (jm) return jm[1].replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8);
    const alnum = s.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (!alnum) return "";
    const rw = alnum.match(/RW[A-Z2-9]{4}/);
    if (rw) return rw[0];
    return alnum.slice(0, 8);
  }
  function getTabClientId(prefix) {
    const p = prefix || "c";
    try {
      if (typeof sessionStorage !== "undefined" && sessionStorage) {
        const key = "bloomi:arena_cid";
        let id = sessionStorage.getItem(key);
        if (!id || id.length < 6) {
          id = p + "-" + Math.random().toString(36).slice(2, 10);
          sessionStorage.setItem(key, id);
        }
        return id;
      }
    } catch (e) { }
    return p + "-" + Math.random().toString(36).slice(2, 10);
  }
  const subjectName = id => (QMOD.SUBJECTS.find(x => x.id === id) || { name: id || "Tổng hợp" }).name;
  const diffName = id => (QMOD.DIFFICULTIES.find(x => x.id === id) || { name: id || "Trung bình" }).name;
  const clampInt = (v, lo, hi, fb) => {
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n)) return fb;
    return Math.max(lo, Math.min(hi, n));
  };

  /* ================= Quy tắc tính điểm ưu tiên độ chính xác ================= */
  function scoreAnswer(isCorrect, elapsedMs, durationSec, wrongStreak) {
    if (!isCorrect) return 0;
    const dur = Math.max(10, Math.min(60, Number(durationSec) || 20)) * 1000;
    const ms = Math.max(300, Math.min(dur, Number(elapsedMs) || dur));
    if ((Number(wrongStreak) || 0) >= 3) return 100; // chống đoán mò liên tục lấy thưởng tốc độ
    const speedBonus = Math.max(0, Math.min(20, Math.round(20 * (1 - ms / dur))));
    return 100 + speedBonus;
  }

  function decideWinner(mode, hCorr, gCorr, hScore, gScore) {
    const second = mode === "ai" ? "ai" : "guest";
    if (hCorr > gCorr) return "host";
    if (gCorr > hCorr) return second;
    if (hScore > gScore) return "host";
    if (gScore > hScore) return second;
    return "draw";
  }

  function computeArenaBadges(stats) {
    const st = stats || {};
    return BADGES.map(b => ({ id: b.id, name: b.name, desc: b.desc, unlocked: !!b.need(st) }));
  }

  function computeDecorativeRewards(stats) {
    const st = stats || {};
    const unlocked = {};
    DECO_REWARDS.forEach(d => { if (d.need(st)) unlocked[d.id] = true; });
    return { list: DECO_REWARDS.map(d => ({ id: d.id, name: d.name, desc: d.desc, unlocked: !!unlocked[d.id] })), unlocked };
  }

  function matchDecorativeXP(state) {
    if (!state || state.status !== "finished") return 0;
    const mySide = state.my_side || "host";
    const myCorr = mySide === "host" ? (state.host_correct || 0) : (state.guest_correct || 0);
    const won = state.winner_side === mySide;
    const draw = state.winner_side === "draw";
    return 15 + myCorr * 3 + (won ? 25 : draw ? 10 : 0);
  }

  function buildPostMatchReport(state) {
    if (!state || state.status !== "finished") return null;
    const mySide = state.my_side || "host";
    const myScore = mySide === "host" ? (state.host_score || 0) : (state.guest_score || 0);
    const oppScore = mySide === "host" ? (state.guest_score || 0) : (state.host_score || 0);
    const myName = mySide === "host" ? state.host_name : state.guest_name;
    const oppName = mySide === "host" ? (state.guest_name || "Đối thủ") : state.host_name;
    const myAnswers = Array.isArray(state.my_answers) ? state.my_answers : [];
    const ansMap = new Map(myAnswers.map(a => [a.q_index, a]));
    const questions = Array.isArray(state.questions) ? state.questions : [];
    const total = state.q_count || questions.length || 0;
    let correct = 0, incorrect = 0, totalMs = 0;
    const bySubject = {};

    const items = questions.map((q, idx) => {
      const a = ansMap.get(idx) || null;
      const isOk = !!(a && a.is_correct);
      if (isOk) correct++; else incorrect++;
      if (a && Number.isFinite(a.elapsed_ms)) totalMs += a.elapsed_ms;
      const sk = q.subject || "mixed";
      if (!bySubject[sk]) bySubject[sk] = { id: sk, name: subjectName(sk), correct: 0, total: 0 };
      bySubject[sk].total++;
      if (isOk) bySubject[sk].correct++;
      return {
        q_index: idx,
        id: q.id,
        subject: sk,
        subject_name: subjectName(sk),
        difficulty: q.difficulty,
        q_type: q.q_type,
        prompt: q.prompt,
        options: q.options || [],
        correct_index: q.correct_index,
        user_choice: a ? a.choice_index : null,
        is_correct: isOk,
        points: a ? (a.points || 0) : 0,
        elapsed_ms: a ? a.elapsed_ms : null,
        explanation: q.explanation || "",
        source_ref: q.source_ref || ""
      };
    });

    const outcome = state.winner_side === "draw" ? "draw" : (state.winner_side === mySide ? "win" : "loss");
    const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;
    const avgMs = myAnswers.length > 0 ? Math.round(totalMs / myAnswers.length) : 0;
    return {
      id: state.id,
      mode: state.mode,
      outcome,
      winner_name: outcome === "draw" ? "Hòa" : (outcome === "win" ? myName : oppName),
      my_name: myName,
      opp_name: oppName,
      my_score: myScore,
      opp_score: oppScore,
      total,
      correct,
      incorrect,
      accuracy,
      avg_time_sec: (avgMs / 1000).toFixed(1),
      end_reason: state.end_reason || "completed",
      xp_earned: matchDecorativeXP(state),
      subjects: Object.values(bySubject).map(s => Object.assign(s, { accuracy: Math.round((s.correct / s.total) * 100) })),
      items,
      wrong_items: items.filter(it => !it.is_correct)
    };
  }

  /* ================= Lỗi thiếu SQL setup ================= */
  function isMissingRpcError(err) {
    if (!err) return false;
    const code = String(err.code || "");
    const msg = String(err.message || "");
    return code === "PGRST202" || code === "42883" || /arena_get_overview|arena_create_match|Could not find the function/i.test(msg);
  }

  function friendlyErr(err) {
    const m = String((err && err.message) || err || "");
    if (/UNAUTHENTICATED/i.test(m)) return "Vui lòng đăng nhập để tham gia Đấu trường trực tuyến.";
    if (/ROOM_NOT_FOUND/i.test(m)) return "Không tìm thấy phòng với mã này. Kiểm tra lại mã 6 ký tự nhé.";
    if (/ROOM_FULL/i.test(m)) return "Phòng này đã đủ 2 người chơi hoặc đã bắt đầu.";
    if (/INVALID_CODE/i.test(m)) return "Mã phòng chưa hợp lệ.";
    if (/RATE_LIMITED/i.test(m)) return "Bạn thao tác quá nhanh. Chờ một chút rồi thử lại.";
    if (/FORBIDDEN/i.test(m)) return "Bạn không có quyền truy cập trận đấu này.";
    if (/MATCH_NOT_FOUND/i.test(m)) return "Trận đấu không còn tồn tại.";
    return m || "Không thể kết nối Đấu trường.";
  }

  /* ================= Adapter 1: Supabase trực tuyến (chính thức) ================= */
  function createSupabaseArenaAdapter(sb) {
    let channel = null;
    let pollT = 0;

    async function rpc(name, params) {
      const { data, error } = await sb.rpc(name, params || {});
      if (error) throw error;
      return data;
    }

    function stopWatch() {
      if (channel) { try { sb.removeChannel(channel); } catch (e) { } channel = null; }
      if (pollT) { clearInterval(pollT); pollT = 0; }
    }

    return {
      kind: "supabase",
      isRanked: true,
      async getOverview() {
        try { return { ok: true, needsSqlSetup: false, data: await rpc("arena_get_overview") }; }
        catch (e) { return { ok: false, needsSqlSetup: isMissingRpcError(e), error: friendlyErr(e), raw: e }; }
      },
      async createMatch(cfg) {
        return await rpc("arena_create_match", {
          p_mode: cfg.mode === "ai" ? "ai" : "pvp",
          p_subject: cfg.subject || "mixed",
          p_difficulty: cfg.difficulty || "intermediate",
          p_q_count: clampInt(cfg.q_count, 10, 15, 10),
          p_q_duration: clampInt(cfg.q_duration, 10, 60, 20),
          p_display_name: sanitizeName(cfg.display_name)
        });
      },
      async joinRoom(code, displayName) {
        return await rpc("arena_join_room", { p_room_code: String(code || "").trim().toUpperCase(), p_display_name: sanitizeName(displayName) });
      },
      async setReady(matchId, ready) {
        return await rpc("arena_set_ready", { p_match_id: matchId, p_ready: !!ready });
      },
      async quickQueue(action, cfg) {
        const c = cfg || {};
        return await rpc("arena_quick_queue", {
          p_action: action,
          p_subject: c.subject || "mixed",
          p_difficulty: c.difficulty || "intermediate",
          p_q_count: clampInt(c.q_count, 10, 15, 10),
          p_q_duration: clampInt(c.q_duration, 10, 60, 20),
          p_display_name: sanitizeName(c.display_name)
        });
      },
      async submitAnswer(matchId, qIndex, choiceIndex, elapsedMs) {
        return await rpc("arena_submit_answer", {
          p_match_id: matchId,
          p_q_index: qIndex,
          p_choice_index: choiceIndex,
          p_elapsed_ms: Math.round(elapsedMs)
        });
      },
      async getMatch(matchId) {
        return await rpc("arena_get_match", { p_match_id: matchId });
      },
      async leaveMatch(matchId) {
        return await rpc("arena_leave_match", { p_match_id: matchId });
      },
      watchMatch(matchId, onUpdate) {
        stopWatch();
        const refresh = async () => {
          try { const st = await rpc("arena_get_match", { p_match_id: matchId }); if (st) onUpdate(st); } catch (e) { }
        };
        try {
          channel = sb.channel("arena:" + matchId)
            .on("postgres_changes", { event: "*", schema: "public", table: "arena_matches", filter: "id=eq." + matchId }, refresh)
            .subscribe();
        } catch (e) { }
        pollT = setInterval(refresh, 2500);
        return stopWatch;
      },
      stopWatch
    };
  }

  /* ================= Adapter 2: Memory Server (cho kiểm thử đa người chơi) ================= */
  function createMemoryArenaServer(questionBank, opts) {
    const idPrefix = (opts && opts.idPrefix) || "m-";
    const bank = Array.isArray(questionBank) && questionBank.length ? questionBank : QMOD.QUESTIONS;
    const byId = new Map(bank.map(q => [q.id, q]));
    const matches = new Map();
    const answers = new Map(); // `${mid}:${uid}:${qi}` -> row
    const queue = new Map();   // uid -> entry
    const rate = new Map();    // `${uid}:${action}` -> ts
    let seq = 1;
    let nowFn = () => Date.now();

    function checkRate(uid, action, minMs) {
      const k = uid + ":" + action;
      const now = nowFn();
      const last = rate.get(k) || 0;
      if (minMs > 0 && now - last < minMs) {
        const err = new Error("RATE_LIMITED"); err.code = "RATE_LIMITED"; throw err;
      }
      rate.set(k, now);
    }

    function genCode() {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      for (let t = 0; t < 20; t++) {
        let c = "";
        for (let i = 0; i < 6; i++) c += chars[(seq * 31 + t * 17 + i * 7 + Math.floor(Math.random() * 100)) % chars.length];
        if (!Array.from(matches.values()).some(m => m.room_code === c && (m.status === "waiting" || m.status === "active"))) return c;
      }
      return "RM" + String(seq).padStart(4, "0");
    }

    function buildState(mid, uid) {
      const m = matches.get(mid);
      if (!m) throw new Error("MATCH_NOT_FOUND");
      const side = m.host_id === uid ? "host" : m.guest_id === uid ? "guest" : null;
      if (!side) throw new Error("FORBIDDEN");

      const finished = m.status === "finished";
      const questions = m.question_ids.map((qid, idx) => {
        const q = byId.get(qid);
        const base = { q_index: idx, id: q.id, subject: q.subject, difficulty: q.difficulty, q_type: q.q_type, prompt: q.prompt, options: q.options.slice() };
        if (finished) { base.correct_index = q.correct_index; base.explanation = q.explanation; base.source_ref = q.source_ref; }
        return base;
      });
      const myAnswers = [];
      const oppAnswers = [];
      for (let i = 0; i < m.q_count; i++) {
        const ma = answers.get(`${mid}:${uid}:${i}`);
        if (ma) myAnswers.push(Object.assign({}, ma));
        if (finished && m.mode !== "ai") {
          const oppId = side === "host" ? m.guest_id : m.host_id;
          const oa = oppId ? answers.get(`${mid}:${oppId}:${i}`) : null;
          if (oa) oppAnswers.push(Object.assign({}, oa));
        }
      }
      return {
        id: m.id,
        room_code: m.room_code,
        mode: m.mode,
        subject: m.subject,
        difficulty: m.difficulty,
        q_count: m.q_count,
        q_duration: m.q_duration,
        status: m.status,
        my_side: side,
        host_name: m.host_name,
        guest_name: m.mode === "ai" ? m.ai_name : m.guest_name,
        host_ready: m.host_ready,
        guest_ready: m.mode === "ai" ? true : m.guest_ready,
        host_score: m.host_score,
        guest_score: m.mode === "ai" ? m.ai_score : m.guest_score,
        host_correct: m.host_correct,
        guest_correct: m.mode === "ai" ? m.ai_correct : m.guest_correct,
        host_answered: m.host_answered,
        guest_answered: m.mode === "ai" ? m.ai_answered : m.guest_answered,
        ai_difficulty: m.ai_difficulty,
        winner_side: m.winner_side,
        end_reason: m.end_reason,
        started_at: m.started_at ? new Date(m.started_at).toISOString() : null,
        finished_at: m.finished_at ? new Date(m.finished_at).toISOString() : null,
        questions,
        my_answers: myAnswers,
        opp_answers: m.mode === "ai" && finished ? m.ai_plan.slice() : oppAnswers
      };
    }

    function createMatch(uid, cfg) {
      checkRate(uid, "create_match", 0);
      const mode = cfg.mode === "ai" ? "ai" : "pvp";
      const subj = cfg.subject || "mixed";
      const diff = AI_ACCURACY[cfg.difficulty] ? cfg.difficulty : "intermediate";
      const cnt = clampInt(cfg.q_count, 10, 15, 10);
      const dur = clampInt(cfg.q_duration, 10, 60, 20);
      const id = idPrefix + (seq++);
      const picked = QMOD.selectMatchQuestions(bank, subj, diff, cnt, id + ":" + nowFn());
      const now = nowFn();
      const m = {
        id, room_code: mode === "pvp" ? genCode() : null,
        mode, subject: subj, difficulty: diff, q_count: picked.length, q_duration: dur,
        status: mode === "ai" ? "active" : "waiting",
        host_id: uid, guest_id: null,
        host_name: sanitizeName(cfg.display_name), guest_name: null,
        host_ready: mode === "ai", guest_ready: mode === "ai",
        host_score: 0, guest_score: 0, host_correct: 0, guest_correct: 0,
        host_answered: 0, guest_answered: 0, host_wrong_streak: 0, guest_wrong_streak: 0,
        host_seen_at: now, guest_seen_at: null,
        ai_name: mode === "ai" ? AI_NAMES[diff] : null,
        ai_difficulty: mode === "ai" ? diff : null,
        ai_score: 0, ai_correct: 0, ai_answered: 0,
        ai_plan: [],
        question_ids: picked.map(q => q.id),
        winner_side: null, end_reason: null,
        created_at: now, started_at: mode === "ai" ? now : null, finished_at: null
      };
      if (mode === "ai") {
        const acc = AI_ACCURACY[diff];
        m.ai_plan = picked.map((q, idx) => {
          const isOk = Math.random() < acc;
          const ms = Math.max(1500, Math.min(dur * 1000 - 500, Math.round(dur * 1000 * (0.28 + Math.random() * 0.45))));
          return { q_index: idx, is_correct: isOk, elapsed_ms: ms, points: scoreAnswer(isOk, ms, dur, 0) };
        });
      }
      matches.set(id, m);
      return buildState(id, uid);
    }

    function joinRoom(uid, code, displayName) {
      const c = String(code || "").trim().toUpperCase();
      if (c.length < 4) throw new Error("INVALID_CODE");
      const m = Array.from(matches.values()).reverse().find(x => x.room_code === c && x.mode === "pvp");
      if (!m) throw new Error("ROOM_NOT_FOUND");
      if (m.host_id === uid || m.guest_id === uid) return buildState(m.id, uid);
      if (m.status !== "waiting" || m.guest_id) throw new Error("ROOM_FULL");
      m.guest_id = uid; m.guest_name = sanitizeName(displayName); m.guest_ready = false; m.guest_seen_at = nowFn();
      return buildState(m.id, uid);
    }

    function setReady(uid, mid, ready) {
      const m = matches.get(mid); if (!m) throw new Error("MATCH_NOT_FOUND");
      if (m.host_id === uid) { m.host_ready = !!ready; m.host_seen_at = nowFn(); }
      else if (m.guest_id === uid) { m.guest_ready = !!ready; m.guest_seen_at = nowFn(); }
      else throw new Error("FORBIDDEN");
      if (m.status === "waiting" && m.host_ready && m.guest_ready && m.guest_id) {
        m.status = "active"; m.started_at = nowFn(); m.host_seen_at = nowFn(); m.guest_seen_at = nowFn();
      }
      return buildState(mid, uid);
    }

    function quickQueue(uid, action, cfg) {
      const now = nowFn();
      for (const [k, v] of queue.entries()) { if (now - v.updated_at > 25000) queue.delete(k); }
      if (action === "cancel") { queue.delete(uid); return { queued: false, matched: false }; }
      const existing = Array.from(matches.values()).find(x => x.mode === "quick" && x.status === "active" && (x.host_id === uid || x.guest_id === uid));
      if (existing) { queue.delete(uid); return { queued: false, matched: true, state: buildState(existing.id, uid) }; }
      const c = cfg || {};
      const subj = c.subject || "mixed";
      const diff = AI_ACCURACY[c.difficulty] ? c.difficulty : "intermediate";
      const cnt = clampInt(c.q_count, 10, 15, 10);
      const dur = clampInt(c.q_duration, 10, 60, 20);
      if (action === "join") queue.set(uid, { user_id: uid, display_name: sanitizeName(c.display_name), subject: subj, difficulty: diff, q_count: cnt, q_duration: dur, joined_at: now, updated_at: now });
      else if (queue.has(uid)) queue.get(uid).updated_at = now;

      const opp = Array.from(queue.values()).find(x => x.user_id !== uid && x.difficulty === diff && (x.subject === subj || x.subject === "mixed" || subj === "mixed"));
      if (opp) {
        queue.delete(uid); queue.delete(opp.user_id);
        const fSubj = subj === opp.subject ? subj : (subj === "mixed" ? opp.subject : subj);
        const fCnt = Math.min(cnt, opp.q_count);
        const fDur = Math.min(dur, opp.q_duration);
        const id = idPrefix + (seq++);
        const picked = QMOD.selectMatchQuestions(bank, fSubj, diff, fCnt, id + ":" + now);
        matches.set(id, {
          id, room_code: null, mode: "quick", subject: fSubj, difficulty: diff, q_count: picked.length, q_duration: fDur,
          status: "active", host_id: opp.user_id, guest_id: uid, host_name: opp.display_name, guest_name: sanitizeName(c.display_name),
          host_ready: true, guest_ready: true, host_score: 0, guest_score: 0, host_correct: 0, guest_correct: 0,
          host_answered: 0, guest_answered: 0, host_wrong_streak: 0, guest_wrong_streak: 0,
          host_seen_at: now, guest_seen_at: now, ai_name: null, ai_difficulty: null, ai_score: 0, ai_correct: 0, ai_answered: 0,
          ai_plan: [], question_ids: picked.map(q => q.id), winner_side: null, end_reason: null,
          created_at: now, started_at: now, finished_at: null
        });
        return { queued: false, matched: true, state: buildState(id, uid) };
      }
      return { queued: true, matched: false };
    }

    function submitAnswer(uid, mid, qIndex, choiceIndex, elapsedMs, opts) {
      if (!(opts && opts.skipRate)) checkRate(uid, "submit_answer", 250);
      const m = matches.get(mid); if (!m) throw new Error("MATCH_NOT_FOUND");
      const side = m.host_id === uid ? "host" : m.guest_id === uid ? "guest" : null;
      if (!side) throw new Error("FORBIDDEN");
      if (m.status !== "active") return { duplicate: false, closed: true, state: buildState(mid, uid) };
      if (qIndex < 0 || qIndex >= m.q_count) throw new Error("INVALID_Q_INDEX");
      const q = byId.get(m.question_ids[qIndex]);
      if (choiceIndex < 0 || choiceIndex >= q.options.length) throw new Error("INVALID_CHOICE");

      const ak = `${mid}:${uid}:${qIndex}`;
      if (answers.has(ak)) return { duplicate: true, state: buildState(mid, uid) };

      const elapsed = Math.max(300, Math.min(m.q_duration * 1000, Math.round(Number(elapsedMs) || m.q_duration * 1000)));
      const isOk = choiceIndex === q.correct_index;
      const wStreak = side === "host" ? m.host_wrong_streak : m.guest_wrong_streak;
      const pts = scoreAnswer(isOk, elapsed, m.q_duration, wStreak);
      answers.set(ak, { q_index: qIndex, choice_index: choiceIndex, is_correct: isOk, elapsed_ms: elapsed, points: pts });

      if (side === "host") {
        m.host_score += pts; m.host_answered++; m.host_seen_at = nowFn();
        if (isOk) { m.host_correct++; m.host_wrong_streak = 0; } else m.host_wrong_streak++;
      } else {
        m.guest_score += pts; m.guest_answered++; m.guest_seen_at = nowFn();
        if (isOk) { m.guest_correct++; m.guest_wrong_streak = 0; } else m.guest_wrong_streak++;
      }

      if (m.mode === "ai") {
        const ai = m.ai_plan[qIndex];
        if (ai) { m.ai_score += ai.points; m.ai_answered++; if (ai.is_correct) m.ai_correct++; }
        if (m.host_answered >= m.q_count) {
          m.status = "finished"; m.finished_at = nowFn(); m.end_reason = "completed";
          m.winner_side = decideWinner("ai", m.host_correct, m.ai_correct, m.host_score, m.ai_score);
        }
      } else if (m.host_answered >= m.q_count && m.guest_answered >= m.q_count) {
        m.status = "finished"; m.finished_at = nowFn(); m.end_reason = "completed";
        m.winner_side = decideWinner("pvp", m.host_correct, m.guest_correct, m.host_score, m.guest_score);
      }

      return { duplicate: false, is_correct: isOk, points: pts, state: buildState(mid, uid) };
    }

    function getMatch(uid, mid) {
      const m = matches.get(mid); if (!m) throw new Error("MATCH_NOT_FOUND");
      const side = m.host_id === uid ? "host" : m.guest_id === uid ? "guest" : null;
      if (!side) throw new Error("FORBIDDEN");
      const now = nowFn();
      const oppSeen = side === "host" ? m.guest_seen_at : m.host_seen_at;
      if (side === "host") m.host_seen_at = now; else m.guest_seen_at = now;
      if (m.status === "active" && m.mode !== "ai" && m.started_at) {
        if (oppSeen && now - oppSeen > 35000 && now - m.started_at > 20000) {
          m.status = "finished"; m.winner_side = side; m.end_reason = "disconnect"; m.finished_at = now;
        } else if (now - m.started_at > (m.q_count * m.q_duration + 30) * 1000) {
          m.status = "finished"; m.end_reason = "timeout"; m.finished_at = now;
          m.winner_side = decideWinner(m.mode, m.host_correct, m.guest_correct, m.host_score, m.guest_score);
        }
      }
      return buildState(mid, uid);
    }

    function leaveMatch(uid, mid) {
      const m = matches.get(mid); if (!m) throw new Error("MATCH_NOT_FOUND");
      const side = m.host_id === uid ? "host" : m.guest_id === uid ? "guest" : null;
      if (!side) throw new Error("FORBIDDEN");
      if (m.status === "waiting") {
        if (side === "host") { m.status = "cancelled"; m.end_reason = "host_left"; }
        else { m.guest_id = null; m.guest_name = null; m.guest_ready = false; }
      } else if (m.status === "active") {
        m.status = "finished"; m.end_reason = "forfeit"; m.finished_at = nowFn();
        m.winner_side = m.mode === "ai" ? "ai" : (side === "host" ? "guest" : "host");
      }
      return buildState(mid, uid);
    }

    function getOverview(uid) {
      const list = Array.from(matches.values()).filter(m => m.status === "finished" && (m.host_id === uid || m.guest_id === uid))
        .sort((a, b) => (b.finished_at || 0) - (a.finished_at || 0));
      let wins = 0, losses = 0, draws = 0, corr = 0, qs = 0, bestAcc = 0, curStr = 0, bestStr = 0, activeStr = true;
      list.forEach(m => {
        const side = m.host_id === uid ? "host" : "guest";
        const mc = side === "host" ? m.host_correct : m.guest_correct;
        corr += mc; qs += m.q_count;
        if (m.q_count >= 10) bestAcc = Math.max(bestAcc, (mc / m.q_count) * 100);
        if (m.winner_side === side) { wins++; if (activeStr) curStr++; }
        else if (m.winner_side === "draw") { draws++; activeStr = false; }
        else { losses++; activeStr = false; }
      });
      let run = 0;
      list.slice().reverse().forEach(m => {
        const side = m.host_id === uid ? "host" : "guest";
        if (m.winner_side === side) { run++; bestStr = Math.max(bestStr, run); } else run = 0;
      });
      const lbMap = new Map();
      Array.from(matches.values()).filter(m => m.status === "finished").forEach(m => {
        const add = (pid, pname, c, sc, isWin) => {
          if (!pid) return;
          const e = lbMap.get(pid) || { name: sanitizeName(pname), matches: 0, wins: 0, corr: 0, q: 0, points: 0 };
          e.matches++; if (isWin) e.wins++; e.corr += c; e.q += m.q_count; e.points += sc;
          lbMap.set(pid, e);
        };
        add(m.host_id, m.host_name, m.host_correct, m.host_score, m.winner_side === "host");
        if (m.guest_id) add(m.guest_id, m.guest_name, m.guest_correct, m.guest_score, m.winner_side === "guest");
      });
      const leaderboard = Array.from(lbMap.values()).map(e => ({
        name: e.name, matches: e.matches, wins: e.wins,
        accuracy: e.q ? Math.round((e.corr / e.q) * 100) : 0, points: e.points
      })).sort((a, b) => b.wins - a.wins || b.accuracy - a.accuracy || b.points - a.points).slice(0, 15);
      return {
        stats: {
          total: list.length, wins, losses, draws,
          win_rate: list.length ? Math.round((wins / list.length) * 100) : 0,
          accuracy: qs ? Math.round((corr / qs) * 100) : 0,
          best_10q_accuracy: Math.round(bestAcc),
          win_streak: curStr, best_win_streak: bestStr
        },
        recent: list.slice(0, 10).map(m => {
          const side = m.host_id === uid ? "host" : "guest";
          return {
            id: m.id, mode: m.mode, subject: m.subject, difficulty: m.difficulty, q_count: m.q_count,
            my_score: side === "host" ? m.host_score : m.guest_score,
            opp_score: m.mode === "ai" ? m.ai_score : (side === "host" ? m.guest_score : m.host_score),
            my_correct: side === "host" ? m.host_correct : m.guest_correct,
            opp_name: m.mode === "ai" ? m.ai_name : (side === "host" ? m.guest_name : m.host_name),
            result: m.winner_side === "draw" ? "draw" : (m.winner_side === side ? "win" : "loss"),
            finished_at: new Date(m.finished_at).toISOString()
          };
        }),
        leaderboard
      };
    }

    return {
      setClock(fn) { nowFn = fn; },
      createMatch, joinRoom, setReady, quickQueue, submitAnswer, getMatch, leaveMatch, getOverview,
      _debugMatch: id => matches.get(id),
      _debugQuestion: id => byId.get(id)
    };
  }

  /* ================= Adapter 3: Luyện tập AI trên máy (chưa xếp hạng, không giả lập PvP) ================= */
  function createLocalPracticeAdapter(questionBank) {
    const srv = createMemoryArenaServer(questionBank, { idPrefix: "loc-" + Date.now().toString(36) + "-" });
    const uid = "local-player";
    let saved = [];
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]");
      if (Array.isArray(raw)) saved = raw;
    } catch (e) { }
    function persistRecent(st) {
      if (!st || st.status !== "finished") return;
      if (saved.some(x => x.id === st.id)) return;
      saved.unshift({
        id: st.id, mode: "ai", subject: st.subject, difficulty: st.difficulty, q_count: st.q_count,
        my_score: st.host_score, opp_score: st.guest_score, my_correct: st.host_correct,
        opp_name: st.guest_name, result: st.winner_side === "draw" ? "draw" : (st.winner_side === "host" ? "win" : "loss"),
        finished_at: st.finished_at || new Date().toISOString()
      });
      saved = saved.slice(0, 20);
      try { localStorage.setItem(LOCAL_KEY, JSON.stringify(saved)); } catch (e) { }
    }
    function localStats() {
      let wins = 0, losses = 0, draws = 0, corr = 0, qs = 0, bestAcc = 0, cur = 0, best = 0, run = 0, act = true;
      saved.forEach(r => {
        corr += r.my_correct || 0; qs += r.q_count || 0;
        if ((r.q_count || 0) >= 10) bestAcc = Math.max(bestAcc, Math.round(((r.my_correct || 0) / r.q_count) * 100));
        if (r.result === "win") { wins++; if (act) cur++; } else if (r.result === "draw") { draws++; act = false; } else { losses++; act = false; }
      });
      saved.slice().reverse().forEach(r => { if (r.result === "win") { run++; best = Math.max(best, run); } else run = 0; });
      return {
        stats: { total: saved.length, wins, losses, draws, win_rate: saved.length ? Math.round((wins / saved.length) * 100) : 0, accuracy: qs ? Math.round((corr / qs) * 100) : 0, best_10q_accuracy: bestAcc, win_streak: cur, best_win_streak: best },
        recent: saved.slice(0, 10),
        leaderboard: []
      };
    }

    return {
      kind: "local",
      isRanked: false,
      async getOverview() { return { ok: true, needsSqlSetup: false, data: localStats() }; },
      async createMatch(cfg) {
        if (cfg.mode !== "ai") throw new Error("Chế độ đấu với người thật cần kích hoạt bảng Supabase (xem hướng dẫn SQL ở trang Đấu trường).");
        return srv.createMatch(uid, cfg);
      },
      async joinRoom() { throw new Error("Chế độ phòng riêng cần kết nối Supabase đã chạy sql/arena_setup.sql."); },
      async setReady() { throw new Error("Cần kết nối Supabase cho phòng riêng."); },
      async quickQueue() { throw new Error("Chế độ ghép trận nhanh cần kết nối Supabase đã chạy sql/arena_setup.sql."); },
      async submitAnswer(mid, qi, ci, ms) {
        const res = srv.submitAnswer(uid, mid, qi, ci, ms, { skipRate: false });
        if (res.state && res.state.status === "finished") persistRecent(res.state);
        return res;
      },
      async getMatch(mid) { return srv.getMatch(uid, mid); },
      async leaveMatch(mid) {
        const st = srv.leaveMatch(uid, mid);
        if (st && st.status === "finished") persistRecent(st);
        return st;
      },
      watchMatch() { return () => { }; },
      stopWatch() { }
    };
  }

  const PVP_PATCH_SQL = `-- Bản vá nhanh cho Phòng riêng PvP (thay gen_random_bytes bằng gen_random_uuid)
create or replace function public.arena_create_match(
  p_mode text,
  p_subject text,
  p_difficulty text,
  p_q_count int,
  p_q_duration int,
  p_display_name text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_name text := public._arena_clean_name(p_display_name);
  v_mode text := case when p_mode = 'ai' then 'ai' else 'pvp' end;
  v_subj text := coalesce(nullif(p_subject, ''), 'mixed');
  v_diff text := case when p_difficulty in ('beginner','intermediate','advanced','expert') then p_difficulty else 'intermediate' end;
  v_cnt int := greatest(10, least(15, coalesce(p_q_count, 10)));
  v_dur int := greatest(10, least(60, coalesce(p_q_duration, 20)));
  v_qids text[];
  v_code text;
  v_mid uuid;
  v_ai_name text;
  v_ai_acc numeric;
  v_plan jsonb := '[]'::jsonb;
  v_i int;
  v_is_ok boolean;
  v_ms int;
  v_pts int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public._arena_rate_check(v_uid, 'create_match', 800) then
    raise exception 'RATE_LIMITED';
  end if;
  if v_subj not in ('mixed','math','physics','chemistry','biology','english','literature','history','geography','informatics') then
    v_subj := 'mixed';
  end if;
  v_qids := public._arena_pick_questions(v_subj, v_diff, v_cnt);
  if v_mode = 'pvp' then
    loop
      v_code := upper(substr(translate(replace(gen_random_uuid()::text, '-', ''), '01', 'GH'), 1, 6));
      exit when not exists (select 1 from public.arena_matches where room_code = v_code);
    end loop;
    insert into public.arena_matches (
      room_code, mode, subject, difficulty, q_count, q_duration, status,
      host_id, host_name, host_ready, question_ids
    ) values (
      v_code, 'pvp', v_subj, v_diff, array_length(v_qids, 1), v_dur, 'waiting',
      v_uid, v_name, false, v_qids
    ) returning id into v_mid;
  else
    v_ai_acc := case v_diff when 'beginner' then 0.55 when 'intermediate' then 0.72 when 'advanced' then 0.85 else 0.94 end;
    v_ai_name := case v_diff
      when 'beginner' then 'AI Mạ Non'
      when 'intermediate' then 'AI Bông Xanh'
      when 'advanced' then 'AI Hạt Vàng'
      else 'AI Học Giả'
    end;
    insert into public.arena_matches (
      mode, subject, difficulty, q_count, q_duration, status,
      host_id, host_name, host_ready, guest_ready,
      ai_name, ai_difficulty, question_ids, started_at
    ) values (
      'ai', v_subj, v_diff, array_length(v_qids, 1), v_dur, 'active',
      v_uid, v_name, true, true,
      v_ai_name, v_diff, v_qids, now()
    ) returning id into v_mid;
    for v_i in 0 .. (array_length(v_qids, 1) - 1) loop
      v_is_ok := random() < v_ai_acc;
      v_ms := greatest(1500, least(v_dur * 1000 - 500, round(v_dur * 1000 * (0.28 + random() * 0.45))::int));
      v_pts := public._arena_score_answer(v_is_ok, v_ms, v_dur, 0);
      v_plan := v_plan || jsonb_build_array(jsonb_build_object(
        'q_index', v_i, 'is_correct', v_is_ok, 'elapsed_ms', v_ms, 'points', v_pts
      ));
    end loop;
    insert into public.arena_match_secrets (match_id, ai_plan) values (v_mid, v_plan);
  end if;
  return public._arena_build_state(v_mid, v_uid);
end;
$$;
revoke all on function public.arena_create_match(text, text, text, int, int, text) from public, anon;
grant execute on function public.arena_create_match(text, text, text, int, int, text) to authenticated;`;

  /* ================= Adapter 4: Phòng riêng PvP thời gian thực qua Supabase Realtime (Presence + Broadcast) ================= */
  function createRealtimeRoomAdapter(sb, questionBank) {
    const bank = Array.isArray(questionBank) && questionBank.length ? questionBank : QMOD.QUESTIONS;
    const byId = new Map(bank.map(q => [q.id, q]));
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const clientId = getTabClientId("c");
    let channel = null;
    let role = ""; // "host" | "guest"
    let match = null;
    let answers = {}; // host: { qi: row }, guest: { qi: row }
    let listener = null;
    let guestId = clientId;
    let guestDisplayName = "Học sinh Bloomi";
    let myClientId = clientId;
    let pendingWaiters = [];
    let onVis = null;
    let lastPresenceSig = "";

    function genRoomCode() {
      let c = "RW";
      for (let i = 0; i < 4; i++) c += alphabet[Math.floor(Math.random() * alphabet.length)];
      return c;
    }

    function buildQuestions(questionIds, finished) {
      return (Array.isArray(questionIds) ? questionIds : []).map((qid, idx) => {
        const q = byId.get(qid);
        if (!q) return null;
        const base = { q_index: idx, id: q.id, subject: q.subject, difficulty: q.difficulty, q_type: q.q_type, prompt: q.prompt, options: q.options.slice() };
        if (finished) { base.correct_index = q.correct_index; base.explanation = q.explanation; base.source_ref = q.source_ref; }
        return base;
      }).filter(Boolean);
    }

    function snapshotFor(side) {
      if (!match) return null;
      const finished = match.status === "finished";
      const questions = buildQuestions(match.question_ids, finished);
      const myMap = side === "host" ? (answers.host || {}) : (answers.guest || {});
      const oppMap = side === "host" ? (answers.guest || {}) : (answers.host || {});
      return {
        id: match.id,
        room_code: match.room_code,
        mode: "pvp",
        subject: match.subject,
        difficulty: match.difficulty,
        q_count: match.q_count,
        q_duration: match.q_duration,
        status: match.status,
        my_side: side,
        guest_client_id: match.guest_id || null,
        host_name: match.host_name,
        guest_name: match.guest_name,
        host_ready: match.host_ready,
        guest_ready: match.guest_ready,
        host_score: match.host_score,
        guest_score: match.guest_score,
        host_correct: match.host_correct,
        guest_correct: match.guest_correct,
        host_answered: match.host_answered,
        guest_answered: match.guest_answered,
        winner_side: match.winner_side,
        end_reason: match.end_reason,
        started_at: match.started_at,
        finished_at: match.finished_at,
        questions,
        my_answers: Object.values(myMap).sort((a, b) => a.q_index - b.q_index),
        opp_answers: finished ? Object.values(oppMap).sort((a, b) => a.q_index - b.q_index) : []
      };
    }

    function compactHostPresence() {
      if (!match) return null;
      const finished = match.status === "finished";
      return {
        id: match.id,
        room_code: match.room_code,
        mode: "pvp",
        subject: match.subject,
        difficulty: match.difficulty,
        q_count: match.q_count,
        q_duration: match.q_duration,
        status: match.status,
        guest_client_id: match.guest_id || null,
        host_name: match.host_name,
        guest_name: match.guest_name,
        host_ready: match.host_ready,
        guest_ready: match.guest_ready,
        host_score: match.host_score,
        guest_score: match.guest_score,
        host_correct: match.host_correct,
        guest_correct: match.guest_correct,
        host_answered: match.host_answered,
        guest_answered: match.guest_answered,
        winner_side: match.winner_side,
        end_reason: match.end_reason,
        started_at: match.started_at,
        finished_at: match.finished_at,
        question_ids: match.question_ids.slice(),
        guest_answers: Object.values(answers.guest || {}).sort((a, b) => a.q_index - b.q_index),
        host_answers: finished ? Object.values(answers.host || {}).sort((a, b) => a.q_index - b.q_index) : []
      };
    }

    function expandHostPresence(ps, fallbackName) {
      const finished = ps.status === "finished";
      return {
        id: ps.id,
        room_code: ps.room_code,
        mode: "pvp",
        subject: ps.subject,
        difficulty: ps.difficulty,
        q_count: ps.q_count,
        q_duration: ps.q_duration,
        status: ps.status,
        my_side: "guest",
        guest_client_id: ps.guest_client_id || null,
        host_name: ps.host_name,
        guest_name: ps.guest_name || fallbackName || null,
        host_ready: !!ps.host_ready,
        guest_ready: !!ps.guest_ready,
        host_score: ps.host_score || 0,
        guest_score: ps.guest_score || 0,
        host_correct: ps.host_correct || 0,
        guest_correct: ps.guest_correct || 0,
        host_answered: ps.host_answered || 0,
        guest_answered: ps.guest_answered || 0,
        winner_side: ps.winner_side || null,
        end_reason: ps.end_reason || null,
        started_at: ps.started_at || null,
        finished_at: ps.finished_at || null,
        questions: buildQuestions(ps.question_ids, finished),
        my_answers: Array.isArray(ps.guest_answers) ? ps.guest_answers : [],
        opp_answers: finished && Array.isArray(ps.host_answers) ? ps.host_answers : []
      };
    }

    function trackPresence(payload) {
      if (!channel || typeof channel.track !== "function") return;
      try {
        const res = channel.track(payload);
        if (res && typeof res.catch === "function") res.catch(() => { });
      } catch (e) { }
    }

    function broadcastState(forcePresence) {
      if (!channel || role !== "host" || !match) return;
      const pSig = `${match.status}|${match.guest_id || ""}|${match.guest_name || ""}|${match.host_ready}|${match.guest_ready}|${match.winner_side || ""}`;
      if (forcePresence || pSig !== lastPresenceSig) {
        lastPresenceSig = pSig;
        trackPresence({ role: "host", state: compactHostPresence(), ts: Date.now() });
      }
      try {
        const res = channel.send({ type: "broadcast", event: "state_sync", payload: { state: snapshotFor("guest") } });
        if (res && typeof res.catch === "function") res.catch(() => { });
      } catch (e) { }
      if (listener) listener(snapshotFor("host"));
    }

    function flushWaiters(st, err) {
      if (err) {
        const list = pendingWaiters.splice(0, pendingWaiters.length);
        list.forEach(w => { clearTimeout(w.tm); w.reject(err); });
        return;
      }
      const remaining = [];
      const ready = [];
      pendingWaiters.forEach(w => {
        if (!w.pred || w.pred(st)) ready.push(w);
        else remaining.push(w);
      });
      pendingWaiters = remaining;
      ready.forEach(w => { clearTimeout(w.tm); w.resolve(st); });
    }

    function detachVis() {
      if (onVis && typeof document !== "undefined" && document.removeEventListener) {
        try { document.removeEventListener("visibilitychange", onVis); } catch (e) { }
      }
      onVis = null;
    }

    function stopWatch() {
      detachVis();
      flushWaiters(null, new Error("CANCELLED"));
      if (channel && sb) {
        try { sb.removeChannel(channel); } catch (e) { }
      }
      channel = null; listener = null;
    }

    function sendAndWait(fn, timeoutMs) {
      let done;
      try { done = Promise.resolve(fn()); } catch (e) { return Promise.resolve(); }
      return Promise.race([
        done.catch(() => { }),
        new Promise(r => setTimeout(r, timeoutMs || 250))
      ]);
    }

    function syncGuestsFromPresence() {
      if (role !== "host" || !match || !channel || typeof channel.presenceState !== "function") return;
      let st = null;
      try { st = channel.presenceState(); } catch (e) { return; }
      if (!st || typeof st !== "object") return;
      const entries = [];
      Object.values(st).forEach(arr => {
        if (Array.isArray(arr)) arr.forEach(x => { if (x && x.role === "guest" && x.guestId) entries.push(x); });
      });
      if (!entries.length) return;
      const g = match.guest_id
        ? entries.find(x => x.guestId === match.guest_id)
        : (match.status === "waiting" ? entries[0] : null);
      if (!g) return;
      let changed = false;
      if (match.status === "waiting" && !match.guest_id) {
        match.guest_id = g.guestId;
        match.guest_name = sanitizeName(g.guestName);
        match.guest_ready = !!g.ready;
        changed = true;
      } else if (match.status === "waiting" && match.guest_id === g.guestId) {
        const cleanN = sanitizeName(g.guestName);
        if (g.guestName && match.guest_name !== cleanN) { match.guest_name = cleanN; changed = true; }
        if (match.guest_ready !== !!g.ready) { match.guest_ready = !!g.ready; changed = true; }
      }
      if (match.status === "waiting" && match.host_ready && match.guest_ready && match.guest_id) {
        match.status = "active";
        match.started_at = new Date().toISOString();
        changed = true;
      }
      if (changed) broadcastState();
    }

    function tryResolveFromPresence() {
      if (role !== "guest" || !channel || typeof channel.presenceState !== "function") return false;
      let st = null;
      try { st = channel.presenceState(); } catch (e) { return false; }
      if (!st || typeof st !== "object") return false;
      let hostEntry = null;
      Object.values(st).forEach(arr => {
        if (Array.isArray(arr)) arr.forEach(x => { if (x && x.role === "host" && x.state) hostEntry = x; });
      });
      if (!hostEntry) return false;
      const ps = hostEntry.state;
      if (pendingWaiters.length && !match) {
        if (ps.status !== "waiting" || (ps.guest_client_id && ps.guest_client_id !== guestId)) {
          flushWaiters(null, new Error("ROOM_FULL"));
          return true;
        }
      }
      if (ps.guest_client_id && ps.guest_client_id !== guestId) return false;
      const expanded = expandHostPresence(ps, guestDisplayName);
      match = expanded;
      if (pendingWaiters.length) flushWaiters(expanded);
      else if (listener && expanded.status === "cancelled") listener(expanded);
      return true;
    }

    function handleHostEvent(event, payload) {
      if (role !== "host" || !match) return;
      const p = payload || {};
      if (event === "join_req") {
        if (match.guest_id && match.guest_id !== p.guestId) {
          try { channel.send({ type: "broadcast", event: "room_full", payload: { guestId: p.guestId } }); } catch (e) { }
          return;
        }
        if (match.status !== "waiting" && match.guest_id !== p.guestId) {
          try { channel.send({ type: "broadcast", event: "room_full", payload: { guestId: p.guestId } }); } catch (e) { }
          return;
        }
        match.guest_id = p.guestId || "guest";
        match.guest_name = sanitizeName(p.guestName);
        if (p.ready !== undefined) match.guest_ready = !!p.ready;
        else if (match.status === "waiting") match.guest_ready = false;
        broadcastState();
      } else if (event === "ready_req") {
        if (match.status !== "waiting" || p.guestId !== match.guest_id) return;
        match.guest_ready = !!p.ready;
        if (match.host_ready && match.guest_ready && match.guest_id) {
          match.status = "active";
          match.started_at = new Date().toISOString();
        }
        broadcastState();
      } else if (event === "answer_req") {
        if (match.status !== "active" || p.guestId !== match.guest_id) return;
        const qi = clampInt(p.qIndex, 0, match.q_count - 1, -1);
        if (qi < 0 || (answers.guest && answers.guest[qi])) { broadcastState(); return; }
        const q = byId.get(match.question_ids[qi]);
        const ci = clampInt(p.choiceIndex, 0, q.options.length - 1, 0);
        const elapsed = Math.max(300, Math.min(match.q_duration * 1000, Math.round(Number(p.elapsedMs) || match.q_duration * 1000)));
        const isOk = ci === q.correct_index;
        const pts = scoreAnswer(isOk, elapsed, match.q_duration, match.guest_wrong_streak);
        answers.guest = answers.guest || {};
        answers.guest[qi] = { q_index: qi, choice_index: ci, is_correct: isOk, elapsed_ms: elapsed, points: pts };
        match.guest_score += pts; match.guest_answered++;
        if (isOk) { match.guest_correct++; match.guest_wrong_streak = 0; } else match.guest_wrong_streak++;
        if (match.host_answered >= match.q_count && match.guest_answered >= match.q_count) {
          match.status = "finished"; match.end_reason = "completed"; match.finished_at = new Date().toISOString();
          match.winner_side = decideWinner("pvp", match.host_correct, match.guest_correct, match.host_score, match.guest_score);
        }
        broadcastState();
      } else if (event === "leave_req") {
        if (p.guestId !== match.guest_id) return;
        if (match.status === "waiting") {
          match.guest_id = null; match.guest_name = null; match.guest_ready = false;
        } else if (match.status === "active") {
          match.status = "finished"; match.winner_side = "host"; match.end_reason = "forfeit"; match.finished_at = new Date().toISOString();
        }
        broadcastState();
      } else if (event === "sync_req") {
        broadcastState();
      }
    }

    function attachVis() {
      detachVis();
      if (typeof document === "undefined" || !document.addEventListener) return;
      onVis = () => {
        if (document.hidden || !channel || !match) return;
        if (match.status === "finished" || match.status === "cancelled") return;
        if (role === "host") {
          syncGuestsFromPresence();
          broadcastState(true);
        } else {
          trackPresence({ role: "guest", guestId, guestName: match.guest_name || guestDisplayName, ready: !!match.guest_ready });
          try {
            const res = channel.send({ type: "broadcast", event: "sync_req", payload: { guestId } });
            if (res && typeof res.catch === "function") res.catch(() => { });
          } catch (e) { }
        }
      };
      document.addEventListener("visibilitychange", onVis);
    }

    function openChannel(code, onReady) {
      detachVis();
      if (channel && sb) { try { sb.removeChannel(channel); } catch (e) { } }
      const pKey = (role === "host" ? "host:" : "guest:") + clientId;
      const ch = sb.channel("bloomi-room:" + code, {
        config: {
          broadcast: { ack: false, self: false },
          presence: { key: pKey }
        }
      });
      channel = ch;
      if (role === "host") {
        ["join_req", "ready_req", "answer_req", "leave_req", "sync_req"].forEach(ev => {
          ch.on("broadcast", { event: ev }, msg => handleHostEvent(ev, msg && msg.payload));
        });
        ch.on("presence", { event: "sync" }, () => syncGuestsFromPresence());
      } else {
        ch.on("broadcast", { event: "state_sync" }, msg => {
          const st = msg && msg.payload && msg.payload.state;
          if (!st) return;
          if (st.guest_client_id && st.guest_client_id !== guestId) return;
          match = st;
          flushWaiters(st);
          if (listener) listener(st);
        });
        ch.on("broadcast", { event: "room_full" }, msg => {
          if (msg && msg.payload && msg.payload.guestId === guestId) flushWaiters(null, new Error("ROOM_FULL"));
        });
        ch.on("presence", { event: "sync" }, () => tryResolveFromPresence());
      }
      attachVis();
      ch.subscribe(status => {
        if (status === "SUBSCRIBED" && onReady) onReady();
      });
    }

    function waitNextState(timeoutMs, pred) {
      return new Promise((resolve, reject) => {
        const tm = setTimeout(() => {
          pendingWaiters = pendingWaiters.filter(w => w.tm !== tm);
          reject(new Error("ROOM_TIMEOUT"));
        }, timeoutMs || 3500);
        pendingWaiters.push({ resolve, reject, tm, pred: typeof pred === "function" ? pred : null });
      });
    }

    return {
      kind: "realtime",
      isRanked: false,
      async getOverview() { return { ok: true, needsSqlSetup: false, data: { stats: { total: 0, wins: 0, losses: 0, draws: 0, win_rate: 0, accuracy: 0, best_10q_accuracy: 0, win_streak: 0, best_win_streak: 0 }, recent: [], leaderboard: [] } }; },
      async createMatch(cfg) {
        if (!sb || typeof sb.channel !== "function") throw new Error("Không thể kết nối máy chủ phòng trực tuyến.");
        role = "host";
        const code = genRoomCode();
        const subj = cfg.subject || "mixed";
        const diff = AI_ACCURACY[cfg.difficulty] ? cfg.difficulty : "intermediate";
        const cnt = clampInt(cfg.q_count, 10, 15, 10);
        const dur = clampInt(cfg.q_duration, 10, 60, 20);
        const id = "rt-" + code + "-" + Date.now().toString(36);
        const picked = QMOD.selectMatchQuestions(bank, subj, diff, cnt, id);
        answers = { host: {}, guest: {} };
        match = {
          id, room_code: code, mode: "pvp", subject: subj, difficulty: diff,
          q_count: picked.length, q_duration: dur, status: "waiting",
          host_id: myClientId, guest_id: null,
          host_name: sanitizeName(cfg.display_name), guest_name: null,
          host_ready: false, guest_ready: false,
          host_score: 0, guest_score: 0, host_correct: 0, guest_correct: 0,
          host_answered: 0, guest_answered: 0, host_wrong_streak: 0, guest_wrong_streak: 0,
          question_ids: picked.map(q => q.id),
          winner_side: null, end_reason: null, started_at: null, finished_at: null
        };
        await new Promise((resolve, reject) => {
          const tm = setTimeout(() => reject(new Error("Kết nối phòng trực tuyến bị quá thời gian. Kiểm tra mạng Internet rồi thử lại.")), 6000);
          openChannel(code, () => {
            clearTimeout(tm);
            trackPresence({ role: "host", state: compactHostPresence(), ts: Date.now() });
            resolve();
          });
        });
        return snapshotFor("host");
      },
      async joinRoom(code, displayName) {
        if (!sb || typeof sb.channel !== "function") throw new Error("Không thể kết nối máy chủ phòng trực tuyến.");
        const clean = cleanRoomCode(code);
        if (clean.length < 4) throw new Error("INVALID_CODE");
        role = "guest";
        match = null;
        guestId = clientId;
        const name = sanitizeName(displayName);
        guestDisplayName = name;
        return await new Promise((resolve, reject) => {
          let retryT = 0;
          let tries = 0;
          const waiter = waitNextState(6500);
          waiter.then(st => { clearTimeout(retryT); resolve(st); }).catch(err => {
            clearTimeout(retryT);
            stopWatch();
            reject(new Error(err && err.message === "ROOM_FULL" ? "ROOM_FULL" : "ROOM_NOT_FOUND"));
          });
          openChannel(clean, () => {
            trackPresence({ role: "guest", guestId, guestName: name, ready: false });
            if (tryResolveFromPresence()) return;
            const sendJoin = () => {
              if (!pendingWaiters.length || !channel) return;
              tries++;
              try {
                const res = channel.send({ type: "broadcast", event: "join_req", payload: { guestId, guestName: name, ready: false } });
                if (res && typeof res.catch === "function") res.catch(() => { });
              } catch (e) { }
              if (tries < 5 && pendingWaiters.length) retryT = setTimeout(sendJoin, 1000);
            };
            sendJoin();
          });
        });
      },
      async setReady(_matchId, ready) {
        if (role === "host") {
          match.host_ready = !!ready;
          if (match.host_ready && match.guest_ready && match.guest_id) {
            match.status = "active"; match.started_at = new Date().toISOString();
          }
          broadcastState();
          return snapshotFor("host");
        }
        const gName = (match && match.guest_name) || guestDisplayName;
        if (match) match.guest_ready = !!ready;
        trackPresence({ role: "guest", guestId, guestName: gName, ready: !!ready });
        const p = waitNextState(3000);
        try { channel.send({ type: "broadcast", event: "ready_req", payload: { guestId, ready: !!ready } }); } catch (e) { }
        return await p.catch(() => match);
      },
      async quickQueue() { throw new Error("Chế độ ghép trận nhanh cần kết nối Supabase đã đăng nhập."); },
      async submitAnswer(_matchId, qi, ci, elapsedMs) {
        if (role === "host") {
          if (match.status !== "active") return { duplicate: false, closed: true, state: snapshotFor("host") };
          if (answers.host[qi]) return { duplicate: true, state: snapshotFor("host") };
          const q = byId.get(match.question_ids[qi]);
          const elapsed = Math.max(300, Math.min(match.q_duration * 1000, Math.round(Number(elapsedMs) || match.q_duration * 1000)));
          const isOk = ci === q.correct_index;
          const pts = scoreAnswer(isOk, elapsed, match.q_duration, match.host_wrong_streak);
          answers.host[qi] = { q_index: qi, choice_index: ci, is_correct: isOk, elapsed_ms: elapsed, points: pts };
          match.host_score += pts; match.host_answered++;
          if (isOk) { match.host_correct++; match.host_wrong_streak = 0; } else match.host_wrong_streak++;
          if (match.host_answered >= match.q_count && match.guest_answered >= match.q_count) {
            match.status = "finished"; match.end_reason = "completed"; match.finished_at = new Date().toISOString();
            match.winner_side = decideWinner("pvp", match.host_correct, match.guest_correct, match.host_score, match.guest_score);
          }
          broadcastState();
          return { duplicate: false, is_correct: isOk, points: pts, state: snapshotFor("host") };
        }
        const prevLen = (match && match.my_answers) ? match.my_answers.length : 0;
        let settled = false;
        const p = waitNextState(4500, st => st.status === "finished" || (st.my_answers || []).some(a => a.q_index === qi));
        const sendAns = () => {
          if (settled || !channel) return;
          try {
            const res = channel.send({ type: "broadcast", event: "answer_req", payload: { guestId, qIndex: qi, choiceIndex: ci, elapsedMs } });
            if (res && typeof res.catch === "function") res.catch(() => { });
          } catch (e) { }
        };
        sendAns();
        const retry1 = setTimeout(sendAns, 900);
        const retry2 = setTimeout(sendAns, 2100);
        let nextSt;
        try {
          nextSt = await p;
        } finally {
          settled = true;
          clearTimeout(retry1);
          clearTimeout(retry2);
        }
        const myAns = (nextSt.my_answers || []).find(a => a.q_index === qi);
        return { duplicate: (nextSt.my_answers || []).length === prevLen, is_correct: !!(myAns && myAns.is_correct), points: myAns ? myAns.points : 0, state: nextSt };
      },
      async getMatch() {
        if (role === "host") return snapshotFor("host");
        try { channel && channel.send({ type: "broadcast", event: "sync_req", payload: { guestId } }); } catch (e) { }
        return match;
      },
      async leaveMatch() {
        if (role === "host") {
          if (match) {
            if (match.status === "waiting") { match.status = "cancelled"; match.end_reason = "host_left"; }
            else if (match.status === "active") { match.status = "finished"; match.winner_side = "guest"; match.end_reason = "forfeit"; match.finished_at = new Date().toISOString(); }
          }
          const st = snapshotFor("host");
          if (channel) {
            await sendAndWait(() => channel.send({ type: "broadcast", event: "state_sync", payload: { state: snapshotFor("guest") } }), 250);
            if (typeof channel.untrack === "function") await sendAndWait(() => channel.untrack(), 250);
          }
          stopWatch();
          return st;
        }
        if (channel) {
          await sendAndWait(() => channel.send({ type: "broadcast", event: "leave_req", payload: { guestId } }), 250);
          if (typeof channel.untrack === "function") await sendAndWait(() => channel.untrack(), 250);
        }
        stopWatch();
        return null;
      },
      watchMatch(_matchId, onUpdate) {
        listener = onUpdate;
        return () => { listener = null; };
      },
      stopWatch
    };
  }

  /* ================= Giao diện (Controller) ================= */
  let deps = null;
  let ui = {
    view: "home",          // home | lobby | queue | match | report
    needsSqlSetup: false,
    needsPvpPatch: false,
    creatingRoom: false,
    joiningRoom: false,
    _autoJoinedCode: "",
    onlineAdapter: null,
    activeAdapter: null,
    overview: null,
    loading: false,
    error: "",
    cfg: { subject: "mixed", difficulty: "intermediate", q_count: 10, q_duration: 20 },
    joinCode: "",
    match: null,
    qStartAt: 0,
    qElapsedTick: 0,
    submitting: false,
    lastFeedback: null,    // { q_index, is_correct, points }
    report: null,
    reviewFilter: "wrong", // wrong | all
    retryMode: false,
    retryPicks: {},        // q_index -> choice_index
    queueTimer: 0,
    queueSec: 0,
    matchTimer: 0,
    pendingJoin: "",
    rewardedIds: new Set()
  };

  function getAdapter(preferOnline) {
    const sb = deps && deps.getSb ? deps.getSb() : null;
    const user = deps && deps.getUser ? deps.getUser() : null;
    if (sb && user && !ui.needsSqlSetup && preferOnline !== false) {
      if (!ui.onlineAdapter) ui.onlineAdapter = createSupabaseArenaAdapter(sb);
      return ui.onlineAdapter;
    }
    return createLocalPracticeAdapter(QMOD.QUESTIONS);
  }

  function stopTimersOnly() {
    if (ui.queueTimer) { clearInterval(ui.queueTimer); ui.queueTimer = 0; }
    if (ui.matchTimer) { clearInterval(ui.matchTimer); ui.matchTimer = 0; }
  }

  function clearTimers() {
    stopTimersOnly();
    if (ui.activeAdapter && ui.activeAdapter.stopWatch) ui.activeAdapter.stopWatch();
  }

  function paint() {
    if (deps && deps.isArenaRoute && deps.isArenaRoute() && deps.paint) deps.paint();
  }

  function applyDecorativeRewards(report, overviewStats) {
    if (!deps || !deps.awardRewards || !report) return;
    if (ui.rewardedIds.has(report.id)) return;
    ui.rewardedIds.add(report.id);
    const dec = computeDecorativeRewards(overviewStats || {});
    const badges = computeArenaBadges(overviewStats || {}).filter(b => b.unlocked).map(b => b.id);
    deps.awardRewards({ matchId: report.id, xp: report.xp_earned, badges, decos: Object.keys(dec.unlocked) });
  }

  async function loadOverview() {
    const sb = deps && deps.getSb ? deps.getSb() : null;
    const user = deps && deps.getUser ? deps.getUser() : null;
    ui.loading = true; ui.error = "";
    if (sb && user) {
      if (!ui.onlineAdapter) ui.onlineAdapter = createSupabaseArenaAdapter(sb);
      const res = await ui.onlineAdapter.getOverview();
      if (res.ok) {
        ui.needsSqlSetup = false;
        ui.overview = res.data;
        ui.loading = false;
        paint();
        return;
      }
      if (res.needsSqlSetup) {
        ui.needsSqlSetup = true;
      } else {
        ui.error = res.error;
      }
    } else {
      ui.needsSqlSetup = false;
    }
    const loc = createLocalPracticeAdapter(QMOD.QUESTIONS);
    const lres = await loc.getOverview();
    ui.overview = lres.ok ? lres.data : { stats: { total: 0, wins: 0, losses: 0, draws: 0, win_rate: 0, accuracy: 0, best_10q_accuracy: 0, win_streak: 0, best_win_streak: 0 }, recent: [], leaderboard: [] };
    ui.loading = false;
    paint();
  }

  function startMatchTimer() {
    if (ui.matchTimer) clearInterval(ui.matchTimer);
    ui.matchTimer = setInterval(() => {
      if (ui.view !== "match" || !ui.match || ui.match.status !== "active") { clearInterval(ui.matchTimer); ui.matchTimer = 0; return; }
      const myAns = ui.match.my_answers || [];
      if (myAns.length >= ui.match.q_count) return;
      const dur = ui.match.q_duration || 20;
      const el = document.getElementById("arena-timer-bar");
      const tx = document.getElementById("arena-timer-txt");
      const left = Math.max(0, dur - (Date.now() - ui.qStartAt) / 1000);
      if (el) el.style.width = `${Math.round((left / dur) * 100)}%`;
      if (tx) tx.textContent = `${Math.ceil(left)}s`;
      if (left <= 0 && !ui.submitting) submitChoice(myAns.length, 0, dur * 1000, true);
    }, 200);
  }

  function enterMatchState(st, adapter) {
    ui.match = st;
    ui.activeAdapter = adapter || ui.activeAdapter;
    if (st.status === "waiting") {
      ui.view = "lobby";
      if (ui.activeAdapter && ui.activeAdapter.watchMatch) {
        ui.activeAdapter.watchMatch(st.id, next => {
          ui.match = next;
          if (next.status === "active") {
            const enteringMatch = ui.view !== "match";
            ui.view = "match";
            if (enteringMatch) { ui.qStartAt = Date.now(); startMatchTimer(); }
          } else if (next.status === "finished") {
            finishMatch(next);
            return;
          } else if (next.status === "cancelled") {
            ui.view = "home"; ui.match = null; clearTimers(); deps.toast("Chủ phòng đã đóng phòng chờ.");
          }
          paint();
        });
      }
      paint();
    } else if (st.status === "active") {
      const prevLen = (ui.lastFeedback && ui.lastFeedback.matchId === st.id) ? ui.lastFeedback.nextIdx : -1;
      ui.view = "match";
      if (!ui.qStartAt || prevLen !== (st.my_answers || []).length) ui.qStartAt = Date.now();
      startMatchTimer();
      if (st.mode !== "ai" && ui.activeAdapter && ui.activeAdapter.watchMatch) {
        ui.activeAdapter.watchMatch(st.id, next => {
          ui.match = next;
          if (next.status === "finished") { finishMatch(next); return; }
          paint();
        });
      }
      paint();
    } else if (st.status === "finished") {
      finishMatch(st);
    }
  }

  async function finishMatch(st) {
    clearTimers();
    ui.match = st;
    ui.report = buildPostMatchReport(st);
    ui.reviewFilter = ui.report && ui.report.wrong_items.length ? "wrong" : "all";
    ui.retryMode = false;
    ui.retryPicks = {};
    ui.view = "report";
    const ov = ui.activeAdapter ? await ui.activeAdapter.getOverview() : null;
    if (ov && ov.ok && ov.data) ui.overview = ov.data;
    applyDecorativeRewards(ui.report, ui.overview ? ui.overview.stats : null);
    paint();
  }

  async function submitChoice(qIdx, choiceIdx, forcedMs, isTimeout) {
    if (!ui.match || ui.submitting || !ui.activeAdapter) return;
    if ((ui.match.my_answers || []).some(a => a.q_index === qIdx)) return;
    ui.submitting = true;
    const elapsed = forcedMs != null ? forcedMs : Math.max(300, Date.now() - ui.qStartAt);
    paint();
    try {
      const res = await ui.activeAdapter.submitAnswer(ui.match.id, qIdx, choiceIdx, elapsed);
      ui.submitting = false;
      if (res && res.state) {
        ui.lastFeedback = {
          matchId: res.state.id,
          q_index: qIdx,
          nextIdx: (res.state.my_answers || []).length,
          is_correct: !!res.is_correct,
          points: res.points || 0,
          timeout: !!isTimeout
        };
        if (res.state.status === "finished") {
          await finishMatch(res.state);
          return;
        }
        ui.match = res.state;
        ui.qStartAt = Date.now();
        startMatchTimer();
        paint();
      }
    } catch (e) {
      ui.submitting = false;
      deps.toast(friendlyErr(e));
      paint();
    }
  }

  /* ================= Render các màn hình ================= */
  function homeHTML() {
    const sb = deps && deps.getSb ? deps.getSb() : null;
    const user = deps && deps.getUser ? deps.getUser() : null;
    const onlineReady = !!(sb && user && !ui.needsSqlSetup);
    const pvpReady = !!sb;
    const ov = ui.overview || { stats: {}, recent: [], leaderboard: [] };
    const st = ov.stats || {};
    const badges = computeArenaBadges(st);
    const decos = computeDecorativeRewards(st);
    const aState = (deps && deps.getArenaState ? deps.getArenaState() : null) || { xp: 0 };

    const subjOpts = QMOD.SUBJECTS.map(s => `<option value="${s.id}"${ui.cfg.subject === s.id ? " selected" : ""}>${esc(s.name)}</option>`).join("");
    const diffOpts = QMOD.DIFFICULTIES.map(d => `<option value="${d.id}"${ui.cfg.difficulty === d.id ? " selected" : ""}>${esc(d.name)}</option>`).join("");

    const sqlBanner = ui.needsSqlSetup ? `<div class="note arena-sql-note">
      <div><b>Chưa kích hoạt máy chủ Đấu trường trên Supabase.</b> Chế độ <b>Phòng riêng trực tuyến</b> và <b>Đấu với AI</b> đã dùng được ngay. Để mở Ghép trận nhanh & Bảng xếp hạng tuần, hãy chạy file <code>sql/arena_setup.sql</code> một lần trong Supabase Dashboard → SQL Editor.</div>
      <div class="btns" style="margin-top:8px"><button class="btn ghost" type="button" data-act="arena-copy-sql">Sao chép SQL kích hoạt Đấu trường trực tuyến</button><button class="btn ghost" type="button" data-act="arena-recheck">Kiểm tra lại kết nối</button></div>
    </div>` : ui.needsPvpPatch ? `<div class="note arena-sql-note">
      <div><b>Phòng riêng đang chạy trực tiếp qua kênh Realtime.</b> Để lưu kết quả phòng riêng lên Bảng xếp hạng tuần trên Supabase, hãy dán bản vá SQL nhỏ (thay <code>gen_random_bytes</code> bằng <code>gen_random_uuid</code>) vào SQL Editor.</div>
      <div class="btns" style="margin-top:8px"><button class="btn ghost" type="button" data-act="arena-copy-pvp-patch">Sao chép bản vá SQL Phòng riêng</button><button class="btn ghost" type="button" data-act="arena-recheck">Kiểm tra lại</button></div>
    </div>` : (!user ? `<div class="note"><p><b>Đang ở chế độ khách.</b> Bạn vẫn tạo được <b>Phòng riêng 1v1</b> và <b>Đấu với AI</b> ngay! Đăng nhập tài khoản để mở Ghép trận nhanh và lưu bảng xếp hạng tuần.</p>${deps && deps.hasCloud && deps.hasCloud() ? `<button class="btn ghost" type="button" data-act="open-auth">Đăng nhập / Đăng ký</button>` : ""}</div>` : "");

    return `<div class="page">
      <header class="hero">
        <h1>Đấu trường tri thức</h1>
        <p class="lead mut">Thử sức kiến thức qua 9 môn học với câu hỏi đã kiểm chứng. Đấu trường chỉ trao XP trang trí, huy hiệu và đồ trang trí vườn lúa — không cộng vào chuỗi ngày học hay nhiệm vụ.</p>
      </header>
      ${sqlBanner}
      ${ui.error ? `<div class="note"><p>${esc(ui.error)}</p></div>` : ""}

      <section class="sec arena-cfg">
        <h2>Cấu hình trận đấu</h2>
        <div class="arena-cfg-grid">
          <label>Môn học<select id="arena-subj" data-arena-cfg="subject">${subjOpts}</select></label>
          <label>Độ khó<select id="arena-diff" data-arena-cfg="difficulty">${diffOpts}</select></label>
          <label>Số câu hỏi<select id="arena-cnt" data-arena-cfg="q_count">${[10, 12, 15].map(n => `<option value="${n}"${ui.cfg.q_count === n ? " selected" : ""}>${n} câu</option>`).join("")}</select></label>
          <label>Thời gian mỗi câu<select id="arena-dur" data-arena-cfg="q_duration">${[15, 20, 30].map(n => `<option value="${n}"${ui.cfg.q_duration === n ? " selected" : ""}>${n} giây</option>`).join("")}</select></label>
        </div>
        <div class="arena-modes">
          <div class="arena-mode">
            <span class="tag">${pvpReady ? "Trực tuyến 1v1" : "Cần kết nối mạng"}</span>
            <h3>Đấu với bạn (Phòng riêng)</h3>
            <p class="small mut">Tạo mã phòng 6 ký tự, mời bạn cùng lớp vào thi đấu thời gian thực với bộ câu hỏi giống hệt nhau.</p>
            <div class="arena-join-row">
              <button class="btn arena-full-btn" type="button" data-act="arena-create-pvp"${(!pvpReady || ui.creatingRoom || ui.joiningRoom) ? " disabled" : ""}>${ui.creatingRoom ? "Đang tạo phòng…" : "Tạo phòng riêng"}</button>
              <div class="arena-join-pair">
                <input id="arena-join-inp" class="arena-code-inp" maxlength="120" autocomplete="off" spellcheck="false" placeholder="Mã phòng" value="${esc(ui.joinCode)}" aria-label="Mã phòng mời"${!pvpReady ? " disabled" : ""}>
                <button class="btn ghost" type="button" data-act="arena-join-room"${(!pvpReady || ui.joiningRoom || ui.creatingRoom) ? " disabled" : ""}>${ui.joiningRoom ? "Đang vào…" : "Vào phòng"}</button>
              </div>
            </div>
          </div>
          <div class="arena-mode">
            <span class="tag">${onlineReady ? "Tìm đối thủ" : "Cần kích hoạt SQL"}</span>
            <h3>Ghép trận nhanh</h3>
            <p class="small mut">Tìm tự động một người học khác có cùng độ khó và môn học tương thích. Không hiển thị email hay thông tin cá nhân.</p>
            <button class="btn" type="button" data-act="arena-quick-start"${!onlineReady ? " disabled" : ""}>Tìm đối thủ ngay</button>
          </div>
          <div class="arena-mode featured">
            <span class="tag">${onlineReady ? "Có chấm điểm máy chủ" : "Luyện tập trên máy"}</span>
            <h3>Đấu với AI học thuật</h3>
            <p class="small mut">4 mức độ từ Cơ bản đến Chuyên gia (${AI_NAMES[ui.cfg.difficulty]}). Độ khó chỉ ảnh hưởng tỷ lệ đúng của AI, câu hỏi luôn chuẩn xác.</p>
            <button class="btn" type="button" data-act="arena-start-ai">Bắt đầu đấu với AI</button>
          </div>
        </div>
      </section>

      <section class="sec">
        <h2>Thành tích của bạn <span class="tag">${aState.xp || 0} XP trang trí</span></h2>
        <dl class="facts arena-stats">
          <div><dt>Số trận</dt><dd>${st.total || 0}</dd></div>
          <div><dt>Thắng / Thua / Hòa</dt><dd>${st.wins || 0} / ${st.losses || 0} / ${st.draws || 0}</dd></div>
          <div><dt>Tỷ lệ thắng</dt><dd>${st.win_rate || 0}%</dd></div>
          <div><dt>Độ chính xác</dt><dd>${st.accuracy || 0}%</dd></div>
          <div><dt>Chuỗi thắng (kỷ lục ${st.best_win_streak || 0})</dt><dd>${st.win_streak || 0}</dd></div>
        </dl>
        <div class="arena-badges">
          ${badges.map(b => `<div class="arena-badge${b.unlocked ? " on" : ""}"><b>${esc(b.name)}</b><span class="small mut">${esc(b.desc)}</span></div>`).join("")}
        </div>
        <div class="arena-decos">
          <p class="small"><b>Quà trang trí Vườn lúa từ Đấu trường:</b></p>
          <div class="arena-deco-row">
            ${decos.list.map(d => `<span class="tag${d.unlocked ? " ok" : ""}">${d.unlocked ? "Đã mở: " : "Chưa mở: "}${esc(d.name)} (${esc(d.desc)})</span>`).join("")}
          </div>
        </div>
      </section>

      <div class="arena-split">
        <section class="sec">
          <h2>Bảng xếp hạng tuần</h2>
          <p class="small mut">Tính theo tuần hiện tại (giờ Việt Nam UTC+7). Chỉ hiển thị biệt danh và số liệu xác thực.</p>
          ${(ov.leaderboard && ov.leaderboard.length) ? `<table class="arena-tbl"><thead><tr><th>#</th><th>Học sinh</th><th>Thắng</th><th>Chính xác</th><th>Điểm</th></tr></thead><tbody>
            ${ov.leaderboard.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${r.wins}/${r.matches}</td><td>${r.accuracy}%</td><td>${r.points}</td></tr>`).join("")}
          </tbody></table>` : `<p class="small mut">${onlineReady ? "Chưa có trận nào hoàn thành trong tuần này. Hãy là người mở màn!" : "Bảng xếp hạng tuần hoạt động khi kết nối Supabase đã kích hoạt SQL."}</p>`}
        </section>
        <section class="sec">
          <h2>Lịch sử đấu gần đây</h2>
          ${(ov.recent && ov.recent.length) ? `<ul class="arena-hist">
            ${ov.recent.map(r => `<li class="arena-hist-row">
              <div><b>${esc(subjectName(r.subject))}</b> <span class="small mut">· ${esc(diffName(r.difficulty))} · vs ${esc(r.opp_name)}</span></div>
              <div class="arena-hist-r"><span class="tag ${r.result === "win" ? "ok" : r.result === "draw" ? "" : "err"}">${r.result === "win" ? "Thắng" : r.result === "draw" ? "Hòa" : "Thua"}</span><b>${r.my_score} – ${r.opp_score}</b></div>
            </li>`).join("")}
          </ul>` : `<p class="small mut">Bạn chưa có trận nào. Thử một trận Đấu với AI ngay nhé!</p>`}
        </section>
      </div>
    </div>`;
  }

  function lobbyHTML() {
    const m = ui.match; if (!m) return homeHTML();
    const myReady = m.my_side === "host" ? m.host_ready : m.guest_ready;
    const inviteBase = typeof location !== "undefined" ? `${location.origin}${location.pathname}` : "";
    const inviteUrl = `${inviteBase}?join=${encodeURIComponent(m.room_code || "")}#arena`;
    return `<div class="page">
      <header class="hero">
        <h1>Phòng đấu riêng</h1>
        <p class="lead mut">${esc(subjectName(m.subject))} · ${esc(diffName(m.difficulty))} · ${m.q_count} câu · ${m.q_duration} giây/câu</p>
      </header>
      <section class="sec arena-lobby">
        <div class="arena-code-box">
          <span class="small mut">Mã phòng mời bạn bè</span>
          <strong class="arena-code-big">${esc(m.room_code)}</strong>
          <div class="btns" style="justify-content:center">
            <button class="btn ghost" type="button" data-act="arena-copy-code">Sao chép mã</button>
            <button class="btn ghost" type="button" data-act="arena-copy-link" data-link="${esc(inviteUrl)}">Sao chép link mời</button>
          </div>
        </div>
        <div class="arena-players">
          <div class="arena-player${m.host_ready ? " ready" : ""}"><b>${esc(m.host_name)}</b><span class="small">Chủ phòng</span><span class="tag${m.host_ready ? " ok" : ""}">${m.host_ready ? "Sẵn sàng" : "Chưa sẵn sàng"}</span></div>
          <div class="arena-vs">VS</div>
          <div class="arena-player${m.guest_ready ? " ready" : ""}"><b>${esc(m.guest_name || "Đang chờ bạn vào phòng…")}</b><span class="small">Khách</span><span class="tag${m.guest_ready ? " ok" : ""}">${m.guest_name ? (m.guest_ready ? "Sẵn sàng" : "Chưa sẵn sàng") : "Đang chờ"}</span></div>
        </div>
        <div class="btns" style="justify-content:center;margin-top:16px">
          <button class="btn" type="button" data-act="arena-toggle-ready">${myReady ? "Hủy sẵn sàng" : "Tôi đã sẵn sàng"}</button>
          <button class="btn ghost" type="button" data-act="arena-leave">Rời phòng</button>
        </div>
        <p class="small mut" style="text-align:center;margin-top:10px">Trận đấu tự động bắt đầu ngay khi cả hai người chơi cùng bấm Sẵn sàng.</p>
      </section>
    </div>`;
  }

  function queueHTML() {
    return `<div class="page">
      <header class="hero"><h1>Ghép trận nhanh</h1><p class="lead mut">${esc(subjectName(ui.cfg.subject))} · ${esc(diffName(ui.cfg.difficulty))} · ${ui.cfg.q_count} câu</p></header>
      <section class="sec arena-queue">
        <div class="arena-radar" aria-hidden="true"></div>
        <h2>Đang tìm đối thủ phù hợp…</h2>
        <p class="mut">Thời gian chờ: <b>${ui.queueSec} giây</b></p>
        <p class="small mut">Hệ thống ưu tiên ghép hai học sinh có cùng độ khó và môn học tương thích. Không lộ thông tin cá nhân.</p>
        <div class="btns" style="justify-content:center"><button class="btn ghost" type="button" data-act="arena-quick-cancel">Hủy tìm trận</button></div>
      </section>
    </div>`;
  }

  function matchHTML() {
    const m = ui.match; if (!m) return homeHTML();
    const mySide = m.my_side || "host";
    const myScore = mySide === "host" ? m.host_score : m.guest_score;
    const oppScore = mySide === "host" ? m.guest_score : m.host_score;
    const myAns = m.my_answers || [];
    const oppAnsCount = mySide === "host" ? (m.guest_answered || 0) : (m.host_answered || 0);
    const myName = mySide === "host" ? m.host_name : m.guest_name;
    const oppName = mySide === "host" ? (m.guest_name || "Đối thủ") : m.host_name;
    const idx = myAns.length;
    const dur = m.q_duration || 20;
    const left = Math.max(0, dur - (Date.now() - ui.qStartAt) / 1000);

    const board = `<div class="arena-scoreboard">
      <div class="arena-sb-side me"><span class="small mut">${esc(myName)} (Bạn)</span><strong>${myScore}</strong><span class="small">${idx}/${m.q_count} câu</span></div>
      <div class="arena-sb-mid"><span class="tag">${m.mode === "ai" ? "Đấu AI" : m.mode === "quick" ? "Ghép nhanh" : "Phòng riêng"}</span><span class="small mut">${esc(diffName(m.difficulty))}</span></div>
      <div class="arena-sb-side"><span class="small mut">${esc(oppName)}</span><strong>${oppScore}</strong><span class="small">${oppAnsCount}/${m.q_count} câu</span></div>
    </div>`;

    if (idx >= m.q_count) {
      return `<div class="page">${board}<section class="sec arena-wait"><h2>Bạn đã hoàn thành toàn bộ ${m.q_count} câu!</h2><p class="mut">Đang chờ ${esc(oppName)} trả lời xong để máy chủ tổng kết và mở giải thích chi tiết…</p></section></div>`;
    }

    const q = m.questions[idx];
    const fb = ui.lastFeedback && ui.lastFeedback.matchId === m.id && ui.lastFeedback.q_index === idx - 1 ? ui.lastFeedback : null;
    const opts = (q.options || []).map((opt, ci) => `<button class="arena-opt" type="button" data-act="arena-answer" data-qi="${idx}" data-ci="${ci}"${ui.submitting ? " disabled" : ""}>
      <span class="arena-opt-k">${String.fromCharCode(65 + ci)}</span><span>${esc(opt)}</span>
    </button>`).join("");

    return `<div class="page">
      ${board}
      <section class="sec arena-qcard">
        <div class="arena-qhead">
          <span><b>Câu ${idx + 1}/${m.q_count}</b> · ${esc(subjectName(q.subject))} · ${q.q_type === "tf" ? "Đúng / Sai" : "Trắc nghiệm"}</span>
          <span class="arena-timer-num" id="arena-timer-txt">${Math.ceil(left)}s</span>
        </div>
        <div class="bar arena-timer"><i id="arena-timer-bar" style="width:${Math.round((left / dur) * 100)}%"></i></div>
        ${fb ? `<p class="arena-fb ${fb.is_correct ? "ok" : "err"}">${fb.is_correct ? `Câu trước đúng (+${fb.points} điểm)` : (fb.timeout ? "Câu trước hết giờ (0 điểm)" : "Câu trước chưa chính xác (0 điểm)")}</p>` : ""}
        <h2 class="arena-prompt">${esc(q.prompt)}</h2>
        <div class="arena-opts${q.q_type === "tf" ? " tf" : ""}">${opts}</div>
        <div class="btns" style="margin-top:16px;justify-content:flex-end">
          <button class="btn ghost" type="button" data-act="arena-leave">Rời trận</button>
        </div>
      </section>
    </div>`;
  }

  function reportHTML() {
    const r = ui.report; if (!r) return homeHTML();
    const list = ui.reviewFilter === "wrong" ? r.wrong_items : r.items;
    const headTitle = r.outcome === "win" ? "Chiến thắng!" : r.outcome === "draw" ? "Hòa ngang tài!" : "Hoàn thành trận đấu";
    const reasonNote = r.end_reason === "disconnect" ? "Đối thủ đã mất kết nối." : r.end_reason === "forfeit" ? "Trận đấu kết thúc do một bên rời trận." : r.end_reason === "timeout" ? "Đã hết tổng thời gian trận đấu." : "";

    const reviewCards = list.length ? list.map(it => {
      const picked = ui.retryPicks[it.q_index];
      const reveal = !ui.retryMode || picked !== undefined;
      return `<article class="arena-rev-card ${it.is_correct ? "ok" : "err"}">
        <div class="arena-rev-head">
          <span><b>Câu ${it.q_index + 1}</b> · ${esc(it.subject_name)} · ${esc(diffName(it.difficulty))}</span>
          <span class="tag ${it.is_correct ? "ok" : "err"}">${it.is_correct ? `Đúng (+${it.points})` : "Cần ôn"}</span>
        </div>
        <p class="arena-rev-q">${esc(it.prompt)}</p>
        <div class="arena-rev-opts">
          ${it.options.map((op, ci) => {
            const isAns = ci === it.correct_index;
            const isMine = ui.retryMode ? ci === picked : ci === it.user_choice;
            const cls = reveal ? (isAns ? "ans" : (isMine ? "mine-wrong" : "")) : (isMine ? "picked" : "");
            return ui.retryMode && picked === undefined
              ? `<button class="arena-rev-opt btn-like" type="button" data-act="arena-retry-pick" data-qi="${it.q_index}" data-ci="${ci}"><b>${String.fromCharCode(65 + ci)}.</b> ${esc(op)}</button>`
              : `<div class="arena-rev-opt ${cls}"><b>${String.fromCharCode(65 + ci)}.</b> ${esc(op)}${reveal && isAns ? ` <span class="small">(Đáp án đúng)</span>` : ""}${!ui.retryMode && isMine && !isAns ? ` <span class="small">(Bạn chọn)</span>` : ""}</div>`;
          }).join("")}
        </div>
        ${reveal ? `<div class="arena-exp"><p><b>Giải thích:</b> ${esc(it.explanation)}</p><p class="small mut">Nguồn tham chiếu: ${esc(it.source_ref)}</p></div>` : `<p class="small mut">Chọn một đáp án để kiểm tra lại trước khi xem giải thích.</p>`}
      </article>`;
    }).join("") : `<p class="mut">Tuyệt vời! Bạn không có câu sai nào trong trận này.</p>`;

    return `<div class="page">
      <header class="hero">
        <p class="date">Báo cáo học tập sau trận · ${esc(r.my_name)} vs ${esc(r.opp_name)}</p>
        <h1>${headTitle}</h1>
        <p class="lead">${r.my_score} – ${r.opp_score} điểm · Người chiến thắng: <b>${esc(r.winner_name)}</b>${reasonNote ? ` · ${esc(reasonNote)}` : ""}</p>
        <div class="btns">
          <button class="btn" type="button" data-act="arena-home">Chơi trận mới</button>
          <a class="btn ghost" href="#garden">Xem vườn lúa</a>
        </div>
      </header>

      <section class="sec">
        <dl class="facts arena-stats">
          <div><dt>Số câu đúng</dt><dd>${r.correct}/${r.total}</dd></div>
          <div><dt>Số câu sai</dt><dd>${r.incorrect}</dd></div>
          <div><dt>Độ chính xác</dt><dd>${r.accuracy}%</dd></div>
          <div><dt>Thời gian TB / câu</dt><dd>${r.avg_time_sec}s</dd></div>
          <div><dt>XP trang trí</dt><dd>+${r.xp_earned} XP</dd></div>
        </dl>
        <p class="small mut" style="margin-top:8px">XP trang trí và quà Đấu trường chỉ phục vụ giao diện vườn lúa, không cộng vào chuỗi học hay nhiệm vụ hằng ngày.</p>
        <div class="arena-subj-bars">
          ${r.subjects.map(s => `<div class="arena-sbar"><span>${esc(s.name)} (${s.correct}/${s.total})</span><div class="bar"><i style="width:${s.accuracy}%"></i></div><span>${s.accuracy}%</span></div>`).join("")}
        </div>
      </section>

      <section class="sec">
        <div class="arena-rev-toolbar">
          <h2>Xem lại & giải thích học thuật</h2>
          <div class="btns">
            <button class="btn ${ui.reviewFilter === "wrong" ? "" : "ghost"}" type="button" data-act="arena-rev-filter" data-v="wrong">Câu cần ôn (${r.wrong_items.length})</button>
            <button class="btn ${ui.reviewFilter === "all" ? "" : "ghost"}" type="button" data-act="arena-rev-filter" data-v="all">Tất cả (${r.items.length})</button>
            <button class="btn ghost" type="button" data-act="arena-retry-toggle">${ui.retryMode ? "Hiện toàn bộ đáp án" : "Tự làm lại (ẩn đáp án)"}</button>
          </div>
        </div>
        <div class="arena-rev-list">${reviewCards}</div>
      </section>
    </div>`;
  }

  function render() {
    if (ui.view === "lobby") return lobbyHTML();
    if (ui.view === "queue") return queueHTML();
    if (ui.view === "match") return matchHTML();
    if (ui.view === "report") return reportHTML();
    return homeHTML();
  }

  async function handleAction(act, el) {
    if (!deps) return false;
    if (!String(act || "").startsWith("arena-")) return false;
    const user = deps.getUser ? deps.getUser() : null;
    const displayName = sanitizeName(deps.getDisplayName ? deps.getDisplayName() : (user && user.displayName) || "Học sinh Bloomi");

    if (act === "arena-home") {
      clearTimers(); ui.view = "home"; ui.match = null; ui.report = null;
      await loadOverview();
      return true;
    }
    if (act === "arena-recheck") {
      ui.needsSqlSetup = false; ui.needsPvpPatch = false; ui.onlineAdapter = null;
      await loadOverview();
      deps.toast(ui.needsSqlSetup ? "Chưa tìm thấy hàm RPC Arena trên Supabase." : "Đã kết nối Đấu trường trực tuyến!");
      return true;
    }
    if (act === "arena-copy-pvp-patch") {
      try {
        await navigator.clipboard.writeText(PVP_PATCH_SQL);
        deps.toast("Đã sao chép bản vá SQL! Dán vào Supabase → SQL Editor rồi bấm Run.");
      } catch (e) {
        deps.toast("Hãy mở file sql/arena_setup.sql (hàm arena_create_match) để cập nhật.");
      }
      return true;
    }
    if (act === "arena-copy-sql") {
      try {
        const res = await fetch("sql/arena_setup.sql");
        if (!res.ok) throw new Error("Không tải được file sql/arena_setup.sql");
        const txt = await res.text();
        await navigator.clipboard.writeText(txt);
        deps.toast("Đã sao chép SQL! Hãy dán vào Supabase → SQL Editor rồi bấm Run.");
      } catch (e) {
        deps.toast("Hãy mở file sql/arena_setup.sql trong dự án và dán vào Supabase SQL Editor.");
      }
      return true;
    }
    if (act === "arena-start-ai") {
      try {
        clearTimers();
        const adapter = getAdapter(true);
        ui.activeAdapter = adapter;
        const st = await adapter.createMatch(Object.assign({}, ui.cfg, { mode: "ai", display_name: displayName }));
        ui.lastFeedback = null;
        ui.qStartAt = Date.now();
        enterMatchState(st, adapter);
      } catch (e) { deps.toast(friendlyErr(e)); }
      return true;
    }
    if (act === "arena-create-pvp") {
      if (ui.creatingRoom || ui.joiningRoom) return true;
      const sb = deps && deps.getSb ? deps.getSb() : null;
      if (!sb) { deps.toast("Không có kết nối Supabase để tạo phòng trực tuyến."); return true; }
      clearTimers();
      ui.creatingRoom = true; paint();
      try {
        const cfg = Object.assign({}, ui.cfg, { mode: "pvp", display_name: displayName });
        if (user && !ui.needsSqlSetup && !ui.needsPvpPatch) {
          if (!ui.onlineAdapter) ui.onlineAdapter = createSupabaseArenaAdapter(sb);
          try {
            const st = await ui.onlineAdapter.createMatch(cfg);
            ui.activeAdapter = ui.onlineAdapter;
            ui.creatingRoom = false;
            enterMatchState(st, ui.onlineAdapter);
            return true;
          } catch (e) {
            const msg = String((e && e.message) || e || "");
            if (/gen_random_bytes/i.test(msg)) ui.needsPvpPatch = true;
            else if (!isMissingRpcError(e)) throw e;
          }
        }
        const rt = createRealtimeRoomAdapter(sb, QMOD.QUESTIONS);
        ui.activeAdapter = rt;
        const st = await rt.createMatch(cfg);
        ui.creatingRoom = false;
        enterMatchState(st, rt);
      } catch (e) {
        ui.creatingRoom = false;
        deps.toast(friendlyErr(e));
        paint();
      }
      return true;
    }
    if (act === "arena-join-room") {
      if (ui.joiningRoom || ui.creatingRoom) return true;
      const inp = document.getElementById("arena-join-inp");
      const code = cleanRoomCode(inp ? inp.value : ui.joinCode);
      ui.joinCode = code;
      if (code.length < 4) { deps.toast("Nhập mã phòng gồm 6 ký tự (hoặc dán link mời)."); return true; }
      if (!code.startsWith("RW") && !user) { deps.toast("Mã phòng xếp hạng này cần đăng nhập tài khoản để tham gia."); return true; }
      const sb = deps && deps.getSb ? deps.getSb() : null;
      if (!sb) { deps.toast("Không có kết nối Supabase để vào phòng."); return true; }
      clearTimers();
      ui.joiningRoom = true; paint();
      try {
        if (!code.startsWith("RW") && user && !ui.needsSqlSetup && !ui.needsPvpPatch) {
          if (!ui.onlineAdapter) ui.onlineAdapter = createSupabaseArenaAdapter(sb);
          try {
            const st = await ui.onlineAdapter.joinRoom(code, displayName);
            ui.activeAdapter = ui.onlineAdapter;
            ui.joiningRoom = false;
            enterMatchState(st, ui.onlineAdapter);
            return true;
          } catch (e) {
            const msg = String((e && e.message) || e || "");
            if (!/ROOM_NOT_FOUND|gen_random_bytes/i.test(msg) && !isMissingRpcError(e)) throw e;
          }
        }
        const rt = createRealtimeRoomAdapter(sb, QMOD.QUESTIONS);
        ui.activeAdapter = rt;
        const st = await rt.joinRoom(code, displayName);
        ui.joiningRoom = false;
        enterMatchState(st, rt);
      } catch (e) {
        ui.joiningRoom = false;
        deps.toast(friendlyErr(e));
        paint();
      } finally {
        ui.joiningRoom = false;
      }
      return true;
    }
    if (act === "arena-toggle-ready") {
      if (!ui.match || !ui.activeAdapter) return true;
      const cur = ui.match.my_side === "host" ? ui.match.host_ready : ui.match.guest_ready;
      try {
        const st = await ui.activeAdapter.setReady(ui.match.id, !cur);
        enterMatchState(st, ui.activeAdapter);
      } catch (e) { deps.toast(friendlyErr(e)); }
      return true;
    }
    if (act === "arena-copy-code" && ui.match && ui.match.room_code) {
      try { await navigator.clipboard.writeText(ui.match.room_code); deps.toast("Đã sao chép mã phòng: " + ui.match.room_code); } catch (e) { deps.toast(ui.match.room_code); }
      return true;
    }
    if (act === "arena-copy-link") {
      const link = el && el.dataset ? el.dataset.link : "";
      try { await navigator.clipboard.writeText(link); deps.toast("Đã sao chép link mời bạn bè!"); } catch (e) { deps.toast(link); }
      return true;
    }
    if (act === "arena-quick-start") {
      try {
        clearTimers();
        const adapter = getAdapter(true);
        if (adapter.kind !== "supabase") throw new Error("Cần đăng nhập và kích hoạt SQL Supabase để ghép trận nhanh.");
        ui.activeAdapter = adapter;
        ui.view = "queue"; ui.queueSec = 0; paint();
        const cfg = Object.assign({}, ui.cfg, { display_name: displayName });
        const r = await adapter.quickQueue("join", cfg);
        if (r && r.matched && r.state) { enterMatchState(r.state, adapter); return true; }
        if (ui.queueTimer) clearInterval(ui.queueTimer);
        ui.queueTimer = setInterval(async () => {
          ui.queueSec += 2;
          try {
            const p = await adapter.quickQueue("poll", cfg);
            if (p && p.matched && p.state) { clearInterval(ui.queueTimer); ui.queueTimer = 0; enterMatchState(p.state, adapter); return; }
          } catch (e) { }
          paint();
        }, 2000);
      } catch (e) { ui.view = "home"; deps.toast(friendlyErr(e)); paint(); }
      return true;
    }
    if (act === "arena-quick-cancel") {
      clearTimers(); ui.view = "home";
      try { if (ui.activeAdapter && ui.activeAdapter.quickQueue) await ui.activeAdapter.quickQueue("cancel", ui.cfg); } catch (e) { }
      paint();
      return true;
    }
    if (act === "arena-answer") {
      const qi = parseInt(el.dataset.qi, 10);
      const ci = parseInt(el.dataset.ci, 10);
      await submitChoice(qi, ci, null, false);
      return true;
    }
    if (act === "arena-leave") {
      const mid = ui.match && ui.match.id;
      const ad = ui.activeAdapter;
      stopTimersOnly();
      try {
        if (mid && ad) {
          const st = await ad.leaveMatch(mid);
          if (st && st.status === "finished") { clearTimers(); await finishMatch(st); return true; }
        }
      } catch (e) { }
      clearTimers();
      ui.match = null; ui.view = "home";
      await loadOverview();
      return true;
    }
    if (act === "arena-rev-filter") { ui.reviewFilter = el.dataset.v === "all" ? "all" : "wrong"; paint(); return true; }
    if (act === "arena-retry-toggle") { ui.retryMode = !ui.retryMode; ui.retryPicks = {}; paint(); return true; }
    if (act === "arena-retry-pick") {
      const qi = parseInt(el.dataset.qi, 10), ci = parseInt(el.dataset.ci, 10);
      ui.retryPicks[qi] = ci; paint(); return true;
    }
    return false;
  }

  function handleInput(el) {
    if (el && el.id === "arena-join-inp") {
      ui.joinCode = String(el.value || "");
      return true;
    }
    return false;
  }

  function handleChange(el) {
    if (!el || !el.dataset) return false;
    const key = el.dataset.arenaCfg;
    if (key) {
      ui.cfg[key] = (key === "q_count" || key === "q_duration") ? parseInt(el.value, 10) : el.value;
      if (ui.view === "home") paint();
      return true;
    }
    if (el.id === "arena-join-inp") { ui.joinCode = String(el.value || ""); return true; }
    return false;
  }

  function onEnter(joinCode) {
    const clean = joinCode ? cleanRoomCode(joinCode) : "";
    if (clean.length >= 4) ui.joinCode = clean;
    if (ui.view === "home") loadOverview();
    else if (ui.view === "match") startMatchTimer();
    if (clean.length >= 4 && (ui.view === "home" || ui.view === "report") && !ui.joiningRoom && !ui.creatingRoom && ui._autoJoinedCode !== clean) {
      ui._autoJoinedCode = clean;
      try {
        if (typeof history !== "undefined" && history.replaceState && typeof location !== "undefined") {
          history.replaceState(null, "", location.pathname + "#arena");
        }
      } catch (e) { }
      if (deps && deps.getSb && deps.getSb()) {
        setTimeout(() => handleAction("arena-join-room"), 30);
      }
    }
  }

  function onLeave() {
    if (ui.view === "queue") {
      if (ui.activeAdapter && ui.activeAdapter.quickQueue) {
        ui.activeAdapter.quickQueue("cancel", ui.cfg).catch(() => { });
      }
      clearTimers();
      ui.view = "home";
      return;
    }
    if (ui.view === "lobby" || ui.view === "match") {
      stopTimersOnly();
      return;
    }
    clearTimers();
  }

  function init(d) {
    deps = d;
    if (d && d.initialJoin) ui.joinCode = cleanRoomCode(d.initialJoin);
  }

  const API = {
    BADGES, DECO_REWARDS, AI_ACCURACY, AI_NAMES,
    cleanRoomCode, scoreAnswer, decideWinner, computeArenaBadges, computeDecorativeRewards, matchDecorativeXP, buildPostMatchReport,
    createSupabaseArenaAdapter, createRealtimeRoomAdapter, createMemoryArenaServer, createLocalPracticeAdapter,
    init, render, handleAction, handleInput, handleChange, onEnter, onLeave, loadOverview
  };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.BloomiArena = API;
})(typeof window !== "undefined" ? window : this);
