/* Bloomi – Nhập nhiệm vụ nhanh bằng giọng nói (Web Speech API, tiếng Việt vi-VN).
 * Hoàn toàn chạy cục bộ trên trình duyệt, không cần thư viện ngoài hay gửi âm thanh tới máy chủ riêng. */
(function (root) {
  "use strict";

  const ERROR_MESSAGES = {
    unsupported: "Trình duyệt này chưa hỗ trợ nhận diện giọng nói. Hãy dùng Chrome, Edge hoặc Safari bản mới.",
    "not-allowed": "Bạn chưa cấp quyền micro. Hãy bấm biểu tượng ổ khóa trên thanh địa chỉ để cho phép micro.",
    "service-not-allowed": "Trình duyệt đang chặn dịch vụ giọng nói. Hãy kiểm tra cài đặt micro.",
    "no-speech": "Mình chưa nghe rõ giọng bạn. Bấm micro và nói lại gần hơn nhé.",
    "audio-capture": "Không tìm thấy micro trên thiết bị này.",
    network: "Lỗi kết nối mạng khi nhận diện giọng nói. Hãy thử lại.",
    aborted: "Đã dừng nghe."
  };

  const SPOKEN_DURATIONS = [
    [/\bmột\s+(?:tiếng|giờ)\s+rưỡi\b/i, 90],
    [/\bhai\s+(?:tiếng|giờ)\s+rưỡi\b/i, 150],
    [/\bba\s+(?:tiếng|giờ)\s+rưỡi\b/i, 210],
    [/\bnửa\s+(?:tiếng|giờ)\b/i, 30],
    [/\b(?:một|1)\s+(?:tiếng|giờ)\b/i, 60],
    [/\b(?:hai|2)\s+(?:tiếng|giờ)\b/i, 120],
    [/\b(?:ba|3)\s+(?:tiếng|giờ)\b/i, 180],
    [/\bmười\s+lăm\s+phút\b/i, 15],
    [/\bhai\s+(?:mươi\s+)?lăm\s+phút\b/i, 25],
    [/\bba\s+mươi\s+phút\b/i, 30],
    [/\bbốn\s+(?:mươi\s+)?lăm\s+phút\b/i, 45],
    [/\bnăm\s+mươi\s+phút\b/i, 50],
    [/\bbốn\s+mươi\s+phút\b/i, 40],
    [/\bhai\s+mươi\s+phút\b/i, 20],
    [/\bmười\s+phút\b/i, 10]
  ];

  // Các tên môn nhiều chữ / ít gây nhầm lẫn
  const CANON_SUBJECTS = [
    [/giáo\s+dục\s+công\s+dân|\bgdcd\b/i, "GDCD"],
    [/khoa\s+học\s+tự\s+nhiên|\bkhtn\b/i, "KHTN"],
    [/tiếng\s+anh|anh\s+văn/i, "Tiếng Anh"],
    [/vật\s+l[ýí]/i, "Vật lý"],
    [/hóa\s+học/i, "Hóa học"],
    [/sinh\s+học/i, "Sinh học"],
    [/ngữ\s+văn/i, "Ngữ văn"],
    [/lịch\s+sử(?!\s+dụng\b)(?=$|[\s,.;:!?-])/i, "Lịch sử"],
    [/địa\s+l[ýí]/i, "Địa lý"],
    [/tin\s+học/i, "Tin học"],
    [/công\s+nghệ/i, "Công nghệ"],
    [/toán\s+học|\btoán\b/i, "Toán"]
  ];

  // Từ đơn chỉ khớp khi đứng sau ngữ cảnh học tập để tránh nhận nhầm ("xử lý", "học sinh", "thông tin", "văn bản"…)
  const SHORT_SUBJECT_MAP = {
    "lý": "Vật lý", "lí": "Vật lý",
    "hóa": "Hóa học", "hoá": "Hóa học",
    "sinh": "Sinh học",
    "văn": "Ngữ văn",
    "sử": "Lịch sử",
    "địa": "Địa lý",
    "tin": "Tin học",
    "anh": "Tiếng Anh"
  };

  const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const vnToday = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
  const shiftDays = (ymd, delta) => {
    const d = new Date(ymd + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  };
  const pad2 = n => String(n).padStart(2, "0");
  const clampMin = m => Math.max(5, Math.min(240, Math.round(m)));
  const capFirst = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : "";

  function extractDuration(text) {
    // 1. Dạng số giờ (+ rưỡi): "1.5 tiếng", "2 giờ", "1 giờ rưỡi"
    const hrRe = /(\d+(?:[.,]\d+)?)\s*(?:tiếng|giờ|h)\b(?:\s*(rưỡi))?/i;
    const mh = text.match(hrRe);
    if (mh) {
      const val = parseFloat(mh[1].replace(",", "."));
      if (Number.isFinite(val) && val > 0) {
        return { min: clampMin(val * 60 + (mh[2] ? 30 : 0)), raw: mh[0], index: mh.index, hasDuration: true };
      }
    }
    // 2. Dạng số phút: "30 phút", "45p", "20 min"
    const minRe = /(\d{1,3})\s*(?:phút|phut|min|p)\b/i;
    const mm = text.match(minRe);
    if (mm) {
      const val = parseInt(mm[1], 10);
      if (Number.isFinite(val) && val > 0) {
        return { min: clampMin(val), raw: mm[0], index: mm.index, hasDuration: true };
      }
    }
    // 3. Dạng nói tiếng Việt
    for (const [re, mins] of SPOKEN_DURATIONS) {
      const m = text.match(re);
      if (m) return { min: clampMin(mins), raw: m[0], index: m.index, hasDuration: true };
    }
    return { min: 25, raw: "", index: -1, hasDuration: false };
  }

  function validYmd(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return "";
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return "";
    return `${y}-${pad2(m)}-${pad2(d)}`;
  }

  function extractDate(text, today) {
    const td = /^\d{4}-\d{2}-\d{2}$/.test(today || "") ? today : vnToday();
    const baseYear = parseInt(td.slice(0, 4), 10);

    // Explicit: "ngày 15 tháng 1", "15/01", "15/1/2027"
    const slashRe = /(?:(?:hạn(?:\s+nộp)?|deadline|nộp|vào|ngày)\s+)?(\d{1,2})\s*[\/\-]\s*(\d{1,2})(?:\s*[\/\-]\s*(\d{2,4}))?\b/i;
    const ms = text.match(slashRe);
    if (ms) {
      const day = parseInt(ms[1], 10), month = parseInt(ms[2], 10);
      let year = ms[3] ? parseInt(ms[3], 10) : baseYear;
      if (year < 100) year += 2000;
      let ymd = validYmd(year, month, day);
      if (ymd) {
        if (!ms[3] && ymd < shiftDays(td, -60)) ymd = validYmd(baseYear + 1, month, day) || ymd;
        return { date: ymd, raw: ms[0] };
      }
    }
    const vnRe = /(?:(?:hạn(?:\s+nộp)?|deadline|nộp|vào)\s+)?ngày\s+(\d{1,2})\s+tháng\s+(\d{1,2})(?:\s+năm\s+(\d{4}))?/i;
    const mv = text.match(vnRe);
    if (mv) {
      const day = parseInt(mv[1], 10), month = parseInt(mv[2], 10);
      const year = mv[3] ? parseInt(mv[3], 10) : baseYear;
      let ymd = validYmd(year, month, day);
      if (ymd) {
        if (!mv[3] && ymd < shiftDays(td, -60)) ymd = validYmd(baseYear + 1, month, day) || ymd;
        return { date: ymd, raw: mv[0] };
      }
    }
    // Relative: "hôm nay", "ngày mai", "ngày kia", "ngày mốt"
    const kiaRe = /(?:(?:hạn(?:\s+nộp)?|deadline|nộp|vào)\s+)?ngày\s+(?:kia|mốt)\b/i;
    const mk = text.match(kiaRe);
    if (mk) return { date: shiftDays(td, 2), raw: mk[0] };

    const maiRe = /(?:(?:hạn(?:\s+nộp)?|deadline|nộp|vào|sáng|chiều|tối)\s+)?(?:ngày\s+)?mai\b/i;
    const mm = text.match(maiRe);
    if (mm) return { date: shiftDays(td, 1), raw: mm[0] };

    const homNayRe = /(?:(?:hạn(?:\s+nộp)?|deadline|nộp|vào|sáng|chiều|tối)\s+)?hôm\s+nay\b/i;
    const mh = text.match(homNayRe);
    if (mh) return { date: td, raw: mh[0] };

    return { date: "", raw: "" };
  }

  function extractSubject(text, knownSubjects) {
    const known = Array.isArray(knownSubjects)
      ? knownSubjects.map(s => String(s || "").trim()).filter(s => s.length >= 2).sort((a, b) => b.length - a.length)
      : [];
    // Khớp môn người dùng đã nhập (tránh nhận nhầm từ đơn ngắn nếu không có ngữ cảnh)
    for (const s of known) {
      const re = new RegExp(`(?:^|[\\s,;:-])${escapeRe(s)}(?=$|[\\s,.;:!?-])`, "i");
      if (s.length <= 3 && !/toán/i.test(s)) {
        const ctxRe = new RegExp(`(?:môn|bài|bài tập|đề|đề cương|ôn|ôn tập|học|kiểm tra)\\s+${escapeRe(s)}(?=$|[\\s,.;:!?-])`, "i");
        if (ctxRe.test(text)) return s;
      } else if (re.test(text)) {
        return s;
      }
    }
    for (const [re, name] of CANON_SUBJECTS) {
      if (re.test(text)) return name;
    }
    const shortRe = /(?:môn|bài|bài\s+tập|đề|đề\s+cương|ôn|ôn\s+tập|học|kiểm\s+tra)\s+(lý|lí|hóa|hoá|sinh|văn|sử|địa|tin|anh)(?=$|[\s,.;:!?-])/i;
    const ms = text.match(shortRe);
    if (ms) return SHORT_SUBJECT_MAP[ms[1].toLowerCase()] || "";
    return "";
  }

  function parseVoiceTask(rawText, opts) {
    const o = opts || {};
    const raw = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!raw) return { title: "", subject: "", min: clampMin(o.defaultMin || 25), hasDuration: false, date: "", raw: "" };

    let cleaned = raw.replace(/^(?:thêm\s+(?:nhiệm\s+vụ|việc|bài\s+tập)|tạo\s+(?:nhiệm\s+vụ|việc)|nhắc\s+(?:tôi|mình))[\s,:;-]*/i, "").trim();
    const dur = extractDuration(cleaned);
    const dt = extractDate(cleaned, o.today);
    const subject = extractSubject(cleaned, o.knownSubjects);

    let title = cleaned;
    if (dur.raw) {
      const dLead = new RegExp(`(?:[\\s,;:-]*(?:trong(?:\\s+vòng)?|khoảng|tầm|cỡ|ầm))?\\s*${escapeRe(dur.raw)}`, "i");
      title = title.replace(dLead, " ");
    }
    if (dt.raw) {
      const tLead = new RegExp(`(?:[\\s,;:-]*(?:hạn(?:\\s+nộp)?|deadline|nộp|vào))?\\s*${escapeRe(dt.raw)}`, "i");
      title = title.replace(tLead, " ");
    }
    title = title.replace(/\s+/g, " ").replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "").trim();
    if (title.length < 2) title = cleaned.replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "").trim();
    title = capFirst(title).slice(0, 80);

    return {
      title,
      subject,
      min: dur.hasDuration ? dur.min : clampMin(o.defaultMin || 25),
      hasDuration: dur.hasDuration,
      date: dt.date,
      raw
    };
  }

  /* ================= Bộ điều khiển Web Speech API ================= */
  const getCtor = () => {
    const g = typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : root);
    return (g && (g.SpeechRecognition || g.webkitSpeechRecognition)) || null;
  };
  let activeRec = null;
  let listening = false;
  let activeTag = "";

  const isSupported = () => !!getCtor();
  const isListening = () => listening;
  const currentTag = () => activeTag;
  const errorMessage = code => ERROR_MESSAGES[code] || "Không nhận diện được giọng nói. Bạn thử nói lại hoặc gõ trực tiếp nhé.";

  function stop() {
    if (activeRec) {
      const rec = activeRec;
      activeRec = null;
      try { rec.abort(); } catch (e) { try { rec.stop(); } catch (e2) { } }
    }
    const was = listening;
    listening = false;
    activeTag = "";
    return was;
  }

  function start(opts) {
    const o = opts || {};
    const Ctor = getCtor();
    if (!Ctor) {
      if (o.onError) o.onError("unsupported", errorMessage("unsupported"));
      return false;
    }
    stop();
    let rec;
    try { rec = new Ctor(); } catch (e) {
      if (o.onError) o.onError("unsupported", errorMessage("unsupported"));
      return false;
    }
    activeRec = rec;
    activeTag = o.tag || "";
    rec.lang = o.lang || "vi-VN";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalText = "";
    let delivered = false;
    let errored = false;

    const emitState = on => {
      listening = on;
      if (!on) activeTag = "";
      if (o.onStateChange) o.onStateChange(on);
    };

    rec.onstart = () => { if (activeRec === rec) emitState(true); };
    rec.onresult = ev => {
      if (activeRec !== rec) return;
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = res && res[0] ? res[0].transcript : "";
        if (res.isFinal) finalText += (finalText ? " " : "") + txt;
        else interim += txt;
      }
      const combined = (finalText + (interim ? (finalText ? " " : "") + interim : "")).replace(/\s+/g, " ").trim();
      if (combined && o.onInterim) o.onInterim(combined);
      if (finalText && !delivered) {
        delivered = true;
        if (o.onFinal) o.onFinal(finalText.replace(/\s+/g, " ").trim());
      }
    };
    rec.onerror = ev => {
      if (activeRec !== rec) return;
      errored = true;
      const code = (ev && ev.error) || "unknown";
      if (code !== "aborted" && o.onError) o.onError(code, errorMessage(code));
    };
    rec.onend = () => {
      if (activeRec === rec) activeRec = null;
      emitState(false);
      if (!errored && !delivered && finalText && o.onFinal) {
        delivered = true;
        o.onFinal(finalText.replace(/\s+/g, " ").trim());
      } else if (!errored && !delivered && o.onEmpty) {
        o.onEmpty();
      }
    };

    try {
      emitState(true);
      rec.start();
      return true;
    } catch (e) {
      activeRec = null;
      emitState(false);
      if (o.onError) o.onError("audio-capture", errorMessage("audio-capture"));
      return false;
    }
  }

  const API = { ERROR_MESSAGES, parseVoiceTask, isSupported, isListening, currentTag, errorMessage, start, stop };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.BloomiVoice = API;
})(typeof window !== "undefined" ? window : this);
