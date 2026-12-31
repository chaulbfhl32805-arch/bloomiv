/* Bloomi – Vườn lúa mở rộng: mùa, thời tiết (chỉ trang trí), giai đoạn thu hoạch, bộ sưu tập giống lúa, đồ trang trí theo mốc chuỗi ngày học.
 * Không thay đổi công thức tăng trưởng GP gốc: module này chỉ đọc S.garden và ghi thêm S.garden.coll (thời điểm mở khóa). */
(function (root) {
  "use strict";
  const STAGE_NAMES = ["Hạt thóc", "Nảy mầm", "Mạ non", "Đẻ nhánh", "Trổ bông", "Lúa chín", "Thu hoạch"];
  const SEASONS = {
    spring: { name: "Mùa xuân", months: [2, 3, 4], note: "Mưa phùn, hoa đào nở" },
    summer: { name: "Mùa hạ", months: [5, 6, 7], note: "Nắng vàng, mưa rào" },
    autumn: { name: "Mùa thu", months: [8, 9, 10], note: "Trời trong, lá vàng rơi" },
    winter: { name: "Mùa đông", months: [11, 12, 1], note: "Se lạnh, sương mờ" }
  };
  const WEATHER = {
    sunny: "Nắng", cloudy: "Nhiều mây", light: "Mưa nhẹ", heavy: "Mưa rào", mist: "Sương sớm"
  };
  // Trọng số thời tiết theo mùa (chỉ để trang trí, không ảnh hưởng tăng trưởng)
  const W_BY_SEASON = {
    spring: [["sunny", 3], ["cloudy", 2], ["light", 3], ["mist", 2]],
    summer: [["sunny", 5], ["cloudy", 2], ["light", 1], ["heavy", 2]],
    autumn: [["sunny", 5], ["cloudy", 2], ["light", 2], ["mist", 1]],
    winter: [["sunny", 2], ["cloudy", 4], ["light", 1], ["mist", 3]]
  };
  const RARITY = { common: "Thường", uncommon: "Không phổ biến", rare: "Hiếm", epic: "Sử thi", legendary: "Huyền thoại", mythic: "Thần thoại" };
  /* Bộ sưu tập: điều kiện mở khóa dựa trên số vụ thu hoạch, tổng ngày học và chuỗi dài nhất (đều lấy từ dữ liệu đã lưu). */
  const COLLECTION = [
    { id: "regular", name: "Lúa thường", rarity: "common", c: ["#e9c46a", "#b8892b"], desc: "Hạt lúa quen thuộc của mọi cánh đồng. Mỗi vụ mùa bắt đầu từ đây.", req: "Thu hoạch 1 vụ lúa", need: { harvests: 1 } },
    { id: "green", name: "Lúa xanh", rarity: "uncommon", c: ["#8fd18a", "#3f8f45"], desc: "Lúa non còn xanh, tượng trưng cho thói quen học đang lớn dần.", req: "Thu hoạch 3 vụ lúa", need: { harvests: 3 } },
    { id: "golden", name: "Lúa vàng", rarity: "rare", c: ["#ffd23f", "#c98a00"], desc: "Bông lúa chín vàng óng, thành quả của nhiều tuần kiên trì.", req: "Thu hoạch 5 vụ lúa", need: { harvests: 5 } },
    { id: "crystal", name: "Lúa pha lê", rarity: "epic", c: ["#bfeaff", "#4aa3c9"], desc: "Trong trẻo như giọt sương sớm. Dành cho người đã học đủ 30 ngày.", req: "Tích lũy 30 ngày học", need: { days: 30 } },
    { id: "radiant", name: "Lúa ánh dương", rarity: "legendary", c: ["#ffb347", "#e0611a"], desc: "Rực rỡ như nắng sớm trên đồng. Cần cả sự đều đặn lẫn bền bỉ.", req: "Thu hoạch 10 vụ và có chuỗi 14 ngày", need: { harvests: 10, longest: 14 } },
    { id: "heritage", name: "Lúa di sản", rarity: "mythic", c: ["#c06c84", "#6c2a4a"], desc: "Gợi nhớ các giống lúa cổ truyền của Việt Nam như nếp cái hoa vàng, tám xoan. Phần thưởng cao nhất của vườn.", req: "Thu hoạch 20 vụ và tích lũy 100 ngày học", need: { harvests: 20, days: 100 } }
  ];
  const KEYMAP = { harvests: "vụ", days: "ngày học", longest: "ngày chuỗi" };
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function seasonOf(date) {
    const m = +String(date).slice(5, 7);
    return Object.keys(SEASONS).find(k => SEASONS[k].months.includes(m)) || "spring";
  }
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  /* Cùng một ngày luôn ra cùng một thời tiết trên mọi thiết bị (không cần lưu). */
  function weatherOf(date, season) {
    const list = W_BY_SEASON[season || seasonOf(date)], total = list.reduce((t, x) => t + x[1], 0);
    let r = hash("bloomi:" + date) % total;
    for (const [w, n] of list) { if (r < n) return w; r -= n; }
    return "sunny";
  }

  function progress(item, ctx) {
    return Object.keys(item.need).map(k => ({ k, cur: Math.min(ctx[k] || 0, item.need[k]), max: item.need[k], label: KEYMAP[k] }));
  }
  const unlockedBy = (item, ctx) => progress(item, ctx).every(p => p.cur >= p.max);
  /* Mở khóa vật phẩm đủ điều kiện; mỗi vật phẩm chỉ được ghi một lần (chống trùng thưởng) và loại bỏ khóa giả mạo. */
  function syncCollection(S, ctx, nowIso) {
    const g = S.garden;
    if (!g.coll || typeof g.coll !== "object" || Array.isArray(g.coll)) g.coll = {};
    const valid = new Map(COLLECTION.map(it => [it.id, it]));
    Object.keys(g.coll).forEach(k => {
      const it = valid.get(k);
      if (!it || !unlockedBy(it, ctx)) delete g.coll[k];
    });
    const fresh = [];
    COLLECTION.forEach(it => { if (!g.coll[it.id] && unlockedBy(it, ctx)) { g.coll[it.id] = nowIso; fresh.push(it); } });
    return fresh;
  }

  /* ---------- Hình vẽ ---------- */
  function grainSVG(it, locked, size) {
    const [a, b] = locked ? ["var(--line)", "var(--muted)"] : it.c, w = size || 56;
    let o = `<path d="M20 58 Q22 32 30 8" fill="none" stroke="${b}" stroke-width="2" stroke-linecap="round"/>`;
    if (!locked && it.id === "green") o += `<path d="M21 48 Q8 34 11 18 Q18 28 22 44Z" fill="${a}" opacity=".85"/>`;
    if (!locked && it.id === "golden") o += `<path d="M22 56 Q16 34 11 14" fill="none" stroke="${b}" stroke-width="1.6" stroke-linecap="round"/>`;
    if (!locked && it.id === "radiant") o += `<circle cx="27" cy="30" r="24" fill="${a}" opacity=".16"/><path d="M27 2v5M27 53v5M3 30h5M46 30h5M10 13l3 3M41 44l3 3M44 13l-3 3M13 44l-3 3" stroke="${a}" stroke-width="1.6" stroke-linecap="round" opacity=".85"/>`;
    if (!locked && it.id === "heritage") o += `<circle cx="27" cy="30" r="24" fill="none" stroke="${a}" stroke-width="1.6" stroke-dasharray="2 4" opacity=".9"/><circle cx="27" cy="30" r="19" fill="none" stroke="${b}" stroke-width="1" opacity=".5"/>`;
    for (let i = 0; i < 7; i++) {
      const t = i / 6, x = 20 + (30 - 20) * t + (i % 2 ? 5 : -5), y = 50 - 40 * t, r = -20 + 40 * t * (i % 2 ? 1 : -1);
      o += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="3.6" ry="6.4" fill="${a}" stroke="${b}" stroke-width="1" transform="rotate(${r.toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`;
      if (!locked && it.id === "golden" && i >= 2) o += `<ellipse cx="${(x - 13).toFixed(1)}" cy="${(y + 4).toFixed(1)}" rx="3" ry="5.4" fill="${a}" stroke="${b}" stroke-width=".9" transform="rotate(${(r - 18).toFixed(0)} ${(x - 13).toFixed(1)} ${(y + 4).toFixed(1)})"/>`;
      if (!locked && it.id === "heritage" && i >= 3) o += `<path d="M${x.toFixed(1)} ${(y - 5).toFixed(1)} l${i % 2 ? 5 : -5} -6" stroke="${b}" stroke-width=".9" stroke-linecap="round"/>`;
    }
    if (!locked && it.id === "crystal") o += `<path d="M38 12l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#fff" opacity=".95"/><path d="M12 18l1.4 2.6 2.6 1.4-2.6 1.4-1.4 2.6-1.4-2.6-2.6-1.4 2.6-1.4z" fill="#e0f6ff" opacity=".9"/>`;
    return `<svg viewBox="0 0 54 62" width="${w}" height="${Math.round(w * 62 / 54)}" aria-hidden="true">${o}</svg>`;
  }
  function sheafSVG(label) {
    let o = `<ellipse cx="60" cy="132" rx="40" ry="5" fill="rgba(0,0,0,.12)"/>`;
    for (let i = -4; i <= 4; i++) {
      const x = 60 + i * 5, tx = 60 + i * 11, ty = 30 + Math.abs(i) * 6;
      o += `<path d="M${x} 128 Q${(x + tx) / 2} 80 ${tx} ${ty}" fill="none" stroke="#c98a00" stroke-width="2.2" stroke-linecap="round"/>`;
      o += `<ellipse cx="${tx}" cy="${ty}" rx="4" ry="8" fill="#ffd23f" stroke="#b8892b" stroke-width="1" transform="rotate(${i * 9} ${tx} ${ty})"/>`;
      o += `<ellipse cx="${tx - i}" cy="${ty + 12}" rx="3.4" ry="6.5" fill="#f2c14e" stroke="#b8892b" stroke-width="1" transform="rotate(${i * 9} ${tx - i} ${ty + 12})"/>`;
    }
    o += `<path d="M44 92 Q60 100 76 92 L74 102 Q60 108 46 102Z" fill="#8a5a2c"/>`;
    return `<svg class="plant" viewBox="0 0 120 140" role="img" aria-label="${esc(label || "Bó lúa thu hoạch")}">${o}</svg>`;
  }
  const DECO = {
    scarecrow: `<path d="M20 12v26M10 20h20" stroke="#8a5a2c" stroke-width="2.4" stroke-linecap="round"/><circle cx="20" cy="10" r="4.5" fill="#f2d49b" stroke="#8a5a2c"/><path d="M12 7h16l-8-6z" fill="#d9a441"/><path d="M14 18h12l-2 11h-8z" fill="#c8312f" opacity=".85"/>`,
    kite: `<path d="M20 3l9 11-9 13-9-13z" fill="#e76f51" stroke="#8a3b1c"/><path d="M20 3v24M11 14h18" stroke="#8a3b1c" stroke-width=".8"/><path d="M20 27q-4 4 0 7t-1 6" fill="none" stroke="#8a3b1c" stroke-width="1"/>`,
    stork: `<path d="M6 22q9-8 18-2 6-6 12-4-6 2-8 7-6 7-15 4z" fill="#fff" stroke="#6b7280" stroke-width=".9"/><path d="M33 16l5-1" stroke="#e0a32e" stroke-width="1.6" stroke-linecap="round"/>`,
    hat: `<path d="M4 28L20 8l16 20z" fill="#f2d49b" stroke="#a07a3c"/><path d="M8 24h24" stroke="#c8312f" stroke-width="1.6"/><path d="M12 18l16 0M16 13h8" stroke="#a07a3c" stroke-width=".6"/>`,
    buffalo: `<ellipse cx="19" cy="24" rx="12" ry="7" fill="#57534e"/><circle cx="31" cy="19" r="5" fill="#57534e"/><path d="M28 14q-3-5 2-6M34 14q4-4 0-7" fill="none" stroke="#d6d3d1" stroke-width="1.6" stroke-linecap="round"/><path d="M11 30v6M16 30v6M23 30v6M27 30v6" stroke="#57534e" stroke-width="2.4"/>`,
    bamboo: `<path d="M9 38V4M18 38V8M27 38V2" stroke="#3f8f45" stroke-width="3"/><path d="M9 14h0M18 20h0M27 12h0" stroke="#2b6a32" stroke-width="3.4" stroke-linecap="round"/><path d="M9 10q6-4 10-2M18 14q-6-4-11 0M27 8q6-3 11 0M27 20q-6-2-9 2" fill="none" stroke="#59b878" stroke-width="2" stroke-linecap="round"/>`,
    lantern: `<path d="M20 4v5M14 9h12M15 29h10M20 29v7M17 34l3 4 3-4" stroke="#8a5a2c" stroke-width="1.6" stroke-linecap="round"/><ellipse cx="20" cy="19" rx="8.5" ry="9.5" fill="#e05a3b" stroke="#9e2f19" stroke-width="1.2"/><ellipse cx="20" cy="19" rx="4.2" ry="9.5" fill="none" stroke="#ffd27d" stroke-width="1" opacity=".8"/><path d="M12 19h16" stroke="#ffd27d" stroke-width=".9" opacity=".65"/>`,
    scholar_flag: `<path d="M11 37V5" stroke="#6b4423" stroke-width="2.4" stroke-linecap="round"/><path d="M12 7h21l-4 7 4 7H12z" fill="#c8312f" stroke="#7d1e1c" stroke-width="1.1"/><path d="M21 10.5l1.2 2.5 2.7.3-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.3z" fill="#ffd23f"/>`
  };
  const decoSVG = id => DECO[id] ? `<svg viewBox="0 0 40 40" aria-hidden="true">${DECO[id]}</svg>` : "";
  const DECO_POS = { bamboo: "left:1%;bottom:22%;width:15%", scarecrow: "left:15%;bottom:12%;width:11%", kite: "left:10%;top:6%;width:10%", stork: "right:16%;top:16%;width:11%", hat: "left:56%;bottom:6%;width:8%", buffalo: "right:4%;bottom:10%;width:15%", lantern: "right:6%;top:28%;width:9%", scholar_flag: "left:28%;bottom:20%;width:10%" };

  function skySVG(season, weather) {
    const sun = weather === "sunny" || (weather === "cloudy" && season === "summer");
    const clouds = weather !== "sunny";
    let o = "";
    if (sun) o += `<g class="gs-sun"><circle cx="330" cy="42" r="20" fill="#ffd23f"/><circle cx="330" cy="42" r="30" fill="#ffd23f" opacity=".25"/></g>`;
    else o += `<circle cx="330" cy="42" r="16" fill="#fff6d6" opacity=".7"/>`;
    if (clouds) {
      const c = weather === "heavy" ? "#8b95a1" : weather === "light" ? "#b6bec8" : "#e5e9ee";
      o += `<g class="gs-cloud" fill="${c}"><ellipse cx="110" cy="40" rx="38" ry="14"/><ellipse cx="135" cy="32" rx="24" ry="14"/></g><g class="gs-cloud gs-cloud2" fill="${c}"><ellipse cx="260" cy="58" rx="34" ry="12"/><ellipse cx="282" cy="50" rx="20" ry="11"/></g>`;
    }
    o += `<path d="M0 140 Q70 100 140 128 T280 118 T400 126 V220 H0Z" fill="var(--gs-hill)"/>`;
    o += `<rect x="0" y="150" width="400" height="70" fill="var(--gs-field)"/>`;
    for (let i = 0; i < 5; i++) o += `<path d="M0 ${160 + i * 12} Q200 ${154 + i * 12} 400 ${160 + i * 12}" stroke="var(--gs-row)" stroke-width="2" fill="none" opacity=".55"/>`;
    // Dòng suối xanh và 2 chú cá nhỏ (bản dự phòng 2D)
    o += `<path d="M0 184 Q110 172 200 186 T400 180 V200 Q300 208 200 198 T0 198 Z" fill="#46a9d6" opacity=".78"/>`;
    o += `<path d="M35 190 Q60 186 85 191 M260 188 Q290 184 320 190" stroke="#dff6ff" stroke-width="1.4" fill="none" stroke-linecap="round" opacity=".65"/>`;
    o += `<g transform="translate(108 190)"><ellipse rx="6" ry="3" fill="#ff7a2f"/><path d="M-5 0l-4-3v6z" fill="#ffb347"/></g>`;
    o += `<g transform="translate(292 192) scale(-1 1)"><ellipse rx="5.5" ry="2.6" fill="#ffc93c"/><path d="M-5 0l-4-2.6v5.2z" fill="#ffe680"/></g>`;
    if (season === "spring") o += `<path d="M0 22 Q40 30 70 18 M30 25 q8 10 22 12" stroke="#7a4e2d" stroke-width="3" fill="none" stroke-linecap="round"/>` + [[22, 18], [44, 30], [58, 14], [70, 24], [36, 10], [52, 38]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="#f4a6b8"/><circle cx="${x}" cy="${y}" r="1.4" fill="#c8507a"/>`).join("");
    if (season === "summer") o += `<g fill="#f6a5c0" opacity=".9"><ellipse cx="360" cy="176" rx="6" ry="3"/><path d="M356 176 q4-10 8 0z"/></g>`;
    if (season === "autumn") o += [[60, 60], [190, 30], [300, 90], [240, 20]].map(([x, y], i) => `<path class="gs-leaf" style="animation-delay:${i * 1.7}s" d="M${x} ${y} q5-6 10 0 q-5 6-10 0z" fill="${i % 2 ? "#e07a2e" : "#d9a441"}"/>`).join("");
    if (season === "winter") o += `<path d="M28 150 V96 M28 112 l-12-12 M28 104 l12-14 M28 124 l10-8" stroke="#6b5a4a" stroke-width="2.6" fill="none" stroke-linecap="round"/>`;
    return `<svg class="gs-bg" viewBox="0 0 400 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${o}</svg>`;
  }

  /* Khung cảnh vườn. plant: chuỗi SVG cây lúa (vẽ bởi trang chính). */
  function sceneHTML(o) {
    const s = SEASONS[o.season], w = WEATHER[o.weather];
    const decos = (o.decos || []).filter(id => DECO[id]).map(id => `<span class="gs-deco" style="${DECO_POS[id]}" title="Phần thưởng chuỗi ngày học">${decoSVG(id)}</span>`).join("");
    const fx = o.weather === "light" || o.weather === "heavy" ? `<div class="gs-rain ${o.weather}" aria-hidden="true"></div>` : o.weather === "mist" ? `<div class="gs-mist" aria-hidden="true"></div>` : "";
    return `<div class="gscene s-${o.season} w-${o.weather}${o.ready ? " ready" : ""}" role="img" aria-label="Vườn lúa ${s.name.toLowerCase()}, trời ${w.toLowerCase()}, cây lúa ở giai đoạn ${esc(o.stageName)}">
      ${skySVG(o.season, o.weather)}${decos}<div class="gs-plant${o.grow ? " grow" : ""}">${o.plant}</div>${fx}
      <div class="gs-tags"><span class="tag">${s.name}</span><span class="tag">${w}</span></div></div>`;
  }

  function collectionHTML(S, ctx) {
    const g = S.garden, own = g.coll || {};
    const n = COLLECTION.filter(it => own[it.id]).length;
    const cards = COLLECTION.map(it => {
      const got = own[it.id], pr = progress(it, ctx);
      return `<button class="ccard r-${it.rarity}${got ? "" : " locked"}" data-act="coll-view" data-id="${it.id}" aria-label="${esc(it.name)}, độ hiếm ${RARITY[it.rarity]}, ${got ? "đã sở hữu" : "chưa mở khóa"}">
        ${grainSVG(it, !got)}<b>${esc(it.name)}</b><span class="rar rar-${it.rarity}">${RARITY[it.rarity]}</span>
        ${got ? `<span class="small mut">Đã mở khóa</span>` : `<span class="small mut">Chưa mở · ${pr.map(p => `${p.cur}/${p.max} ${p.label}`).join(" · ")}</span>`}</button>`;
    }).join("");
    return `<section class="sec"><h2>Bộ sưu tập giống lúa <span class="tag">${n}/${COLLECTION.length}</span></h2>
      <p class="small mut">Mở khóa bằng thu hoạch và chăm học đều đặn. Mỗi giống chỉ nhận một lần và được lưu vào tài khoản của bạn.</p>
      <div class="cgrid">${cards}</div></section>`;
  }
  function itemDetailHTML(id, S, ctx, fmt) {
    const it = COLLECTION.find(x => x.id === id); if (!it) return "";
    const got = (S.garden.coll || {})[id], pr = progress(it, ctx);
    return `<div class="cdetail r-${it.rarity}">${grainSVG(it, !got, 96)}<div><h2>${esc(it.name)}</h2>
      <p><span class="tag rar-${it.rarity}">${RARITY[it.rarity]}</span> <span class="tag">${got ? "Đã mở khóa" : "Chưa mở khóa"}</span></p>
      <p>${esc(it.desc)}</p>
      <p class="small"><b>Điều kiện mở khóa:</b> ${esc(it.req)}</p>
      ${pr.map(p => `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${p.max}" aria-valuenow="${p.cur}" aria-label="${p.label}"><i style="width:${Math.round(p.cur / p.max * 100)}%"></i></div><p class="small mut" style="margin:2px 0 8px">${p.cur}/${p.max} ${p.label}</p>`).join("")}
      ${got ? `<p class="small mut">Thu thập lúc: ${esc(fmt ? fmt(got) : got)}</p>` : ""}</div></div>`;
  }
  function cropHarvestSVG(seed, label) {
    if (seed === "tomato") {
      return `<svg class="plant" viewBox="0 0 120 140" role="img" aria-label="${esc(label || "Rổ cà chua chín đỏ")}">
        <ellipse cx="60" cy="128" rx="40" ry="6" fill="rgba(0,0,0,.14)"/>
        <path d="M22 96h76l-9 30H31z" fill="#c9935b" stroke="#8a5a2c" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M26 108h68M30 118h60" stroke="#8a5a2c" stroke-width="1.4" opacity=".6"/>
        <circle cx="44" cy="84" r="18" fill="#d93829" stroke="#9e1f14" stroke-width="1.6"/>
        <circle cx="76" cy="84" r="18" fill="#e04332" stroke="#9e1f14" stroke-width="1.6"/>
        <circle cx="60" cy="64" r="20" fill="#e62e21" stroke="#9e1f14" stroke-width="1.6"/>
        <circle cx="38" cy="78" r="4" fill="#fff" opacity=".32"/>
        <circle cx="53" cy="57" r="5" fill="#fff" opacity=".34"/>
        <circle cx="70" cy="78" r="4" fill="#fff" opacity=".32"/>
        <path d="M60 44l-4 7 4-3 4 3zM53 48l6 1-5 4zM67 48l-6 1 5 4z" fill="#2f7d43"/>
        <path d="M44 66l-3 6 3-2 3 2zM76 66l-3 6 3-2 3 2z" fill="#2f7d43"/>
      </svg>`;
    }
    if (seed === "sunflower") {
      let petals = "";
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        const x = 60 + Math.cos(a) * 26, y = 58 + Math.sin(a) * 26;
        petals += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="8" ry="16" fill="#ffca28" stroke="#c99500" stroke-width="1" transform="rotate(${Math.round(a * 180 / Math.PI + 90)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`;
      }
      return `<svg class="plant" viewBox="0 0 120 140" role="img" aria-label="${esc(label || "Bó hướng dương rực rỡ")}">
        <ellipse cx="60" cy="132" rx="34" ry="5" fill="rgba(0,0,0,.12)"/>
        <path d="M60 72v58" stroke="#3f8f45" stroke-width="6" stroke-linecap="round"/>
        <ellipse cx="44" cy="108" rx="16" ry="7" fill="#55ab4e" transform="rotate(-24 44 108)"/>
        <ellipse cx="76" cy="102" rx="16" ry="7" fill="#469941" transform="rotate(24 76 102)"/>
        ${petals}<circle cx="60" cy="58" r="18" fill="#6e4220" stroke="#4a2b13" stroke-width="2"/>
        <circle cx="55" cy="53" r="2.2" fill="#9c6a3c"/><circle cx="65" cy="54" r="2" fill="#9c6a3c"/><circle cx="60" cy="64" r="2.2" fill="#9c6a3c"/>
      </svg>`;
    }
    if (seed === "rose") {
      return `<svg class="plant" viewBox="0 0 120 140" role="img" aria-label="${esc(label || "Bó hoa hồng rực rỡ")}">
        <ellipse cx="60" cy="132" rx="34" ry="5" fill="rgba(0,0,0,.12)"/>
        <path d="M60 128V60M60 122L38 72M60 122L82 72" stroke="#316e3a" stroke-width="4" stroke-linecap="round"/>
        <ellipse cx="42" cy="96" rx="12" ry="6" fill="#3f8f45" transform="rotate(-30 42 96)"/>
        <ellipse cx="78" cy="96" rx="12" ry="6" fill="#3f8f45" transform="rotate(30 78 96)"/>
        <path d="M46 102 Q60 110 74 102 L72 114 Q60 120 48 114Z" fill="#d9a441"/>
        <circle cx="38" cy="68" r="16" fill="#c92e54"/><circle cx="35" cy="65" r="10" fill="#e64d72"/><circle cx="39" cy="68" r="5" fill="#ff7d9b"/>
        <circle cx="82" cy="68" r="16" fill="#c92e54"/><circle cx="79" cy="65" r="10" fill="#e64d72"/><circle cx="83" cy="68" r="5" fill="#ff7d9b"/>
        <circle cx="60" cy="52" r="20" fill="#b9224a"/><circle cx="56" cy="48" r="13" fill="#e64d72"/><circle cx="61" cy="52" r="7" fill="#ff8ca6"/>
      </svg>`;
    }
    return sheafSVG(label || "Bó lúa vừa thu hoạch");
  }
  const HARVEST_REWARD = {
    rice: "1 bó lúa",
    tomato: "1 rổ cà chua chín đỏ",
    sunflower: "1 bó hướng dương rực rỡ",
    rose: "1 bó hoa hồng rực rỡ"
  };
  function harvestDialogHTML(entry, fresh, total) {
    const sk = entry && HARVEST_REWARD[entry.seed] ? entry.seed : "rice";
    const reward = `${HARVEST_REWARD[sk]} vụ ${entry.cycle}`;
    const s = SEASONS[entry.season] ? SEASONS[entry.season].name : "", w = WEATHER[entry.weather] || "";
    return `<div class="harvest-anim">${cropHarvestSVG(sk)}<span class="spark s1"></span><span class="spark s2"></span><span class="spark s3"></span></div>
      <h2>Thu hoạch thành công!</h2>
      <p>Bạn nhận được <b>${esc(reward)}</b>${s ? ` (${s.toLowerCase()}${w ? `, trời ${w.toLowerCase()}` : ""})` : ""}. Tổng cộng ${total} vụ đã thu hoạch.</p>
      ${fresh.length ? `<div class="note"><p><b>Giống lúa mới trong bộ sưu tập:</b></p>${fresh.map(it => `<div class="row">${grainSVG(it, false, 34)}<div class="grow"><b>${esc(it.name)}</b> <span class="tag rar-${it.rarity}">${RARITY[it.rarity]}</span></div></div>`).join("")}</div>` : `<p class="small mut">Tiếp tục chăm học và thu hoạch để mở khóa thêm vật phẩm sưu tập.</p>`}
      <p class="small mut">Vụ mới đã được gieo. Tiến độ dư của vụ trước vẫn được giữ nguyên.</p>
      <div class="btns"><button class="btn" data-act="mlater">Tuyệt vời</button></div>`;
  }

  const API = { STAGE_NAMES, SEASONS, WEATHER, RARITY, COLLECTION, seasonOf, weatherOf, progress, unlockedBy, syncCollection, grainSVG, sheafSVG, cropHarvestSVG, decoSVG, sceneHTML, collectionHTML, itemDetailHTML, harvestDialogHTML };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.BloomiGarden = API;
})(typeof window !== "undefined" ? window : this);
