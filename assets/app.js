/* 學測自然科統整複習：單頁應用（不需框架、不需伺服器）
 * 資料來源：assets/data.js（由 tools/build_data.py 從 data/<科目>/*.json 產生）
 * 路由：#/  #/terms[?s=科目&v=toc|index|en|check&q=搜尋]  #/terms/<名詞id>
 *       #/map[?s=科目&u=單元&f=中心名詞&c=s|m]  #/diagnose[?s=科目]
 *       #/kb[?s=科目&q=搜尋]  #/kb/<unit>[/<topic>]  #/slides/<unit>[/<第幾張>]  #/code/<code>
 *       #/practice[?s=|unit=|codes=|terms=|ids=]  #/practice/run
 *       #/exam[?s=]  #/exam/<unit>/<bankKey>  #/exam/mock/<全真卷id>  #/exam/run  #/past[?c=108|old]  #/review  #/stats
 *       #/mode/<gsat|ast>  切換「學測」與「分科測驗」
 * 兩種考試的科目、單元、題目分開：進入某科的頁面會自動切到該科所屬的考試（見 setMode）。
 */
(function () {
  "use strict";

  const D = window.SCI_DATA;
  const app = document.getElementById("app");
  const LETTERS = ["A", "B", "C", "D", "E", "F"];
  const LEVELS = ["易", "中", "難"];
  const BANK_PROFILE = {
    E: { single: 6, multi: 10, mixed: [10, 10, 10] },
    M: { single: 5, multi: 10, mixed: [4, 4, 6, 6] },
    H: { single: 5, multi: 10, mixed: [4, 4, 12] },
  };

  // ---------- 文字標記 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function md(s) {
    return esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/_\{([^}]*)\}/g, "<sub>$1</sub>")
      .replace(/\^\{([^}]*)\}/g, "<sup>$1</sup>")
      .replace(/(^|[^\w])_([A-Za-z][^_<>\n]*?)_(?![\w{])/g, "$1<em>$2</em>")
      .replace(/\n/g, "<br>");
  }
  const plain = (s) => String(s).replace(/\*\*/g, "").replace(/[_^]\{([^}]*)\}/g, "$1");
  const splitCodes = (s) => String(s).split(/[、,，\s]+/).filter(Boolean);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

  // ---------- 索引 ----------
  // ALL_* 為全站資料；沒有 ALL_ 前綴的 SUBJECTS、units、questions… 只含目前考試（學測或分科測驗），由 setMode 更新
  const ALL_SUBJECTS = D.subjects;
  const examOf = (s) => (s && s.exam) || "gsat";
  const EXAMS = {
    gsat: { id: "gsat", name: "學測", title: D.title, tip: "學測考點", notTested: "學測不考（選修）" },
    ast: { id: "ast", name: "分科測驗", title: "分科測驗自然科複習", tip: "分科考點", notTested: "課綱註明不涉及的內容" },
  };
  const subjectById = Object.fromEntries(ALL_SUBJECTS.map((s) => [s.id, s]));
  const ALL_UNITS = [];
  ALL_SUBJECTS.forEach((s) => s.knowledge.forEach((u) => { u.subject = s.id; ALL_UNITS.push(u); }));
  const unitById = Object.fromEntries(ALL_UNITS.map((u) => [u.id, u]));
  const unitsOf = (sid) => ALL_UNITS.filter((u) => u.subject === sid);
  const codeInfo = {};
  ALL_SUBJECTS.forEach((s) => s.curriculum.codes.forEach((c) => (codeInfo[c.code] = { ...c, subject: s.id, official: s.curriculum.official !== false, topics: [], questions: [], mixed: [] })));
  const topicById = {};
  ALL_UNITS.forEach((u) => u.topics.forEach((t) => {
    topicById[t.id] = { ...t, unit: u };
    t.codes.forEach((c) => codeInfo[c] && codeInfo[c].topics.push(topicById[t.id]));
  }));

  const ALL_QUESTIONS = []; // 選擇題
  const ALL_MIXEDS = []; // 混合題組
  const banks = []; // 每份題庫
  const mocks = []; // 分科測驗全真模擬試題（整份考卷，題目跨單元）
  const addQuestion = (q, base, codes) => {
    Object.assign(q, base, { codes: splitCodes(codes) });
    ALL_QUESTIONS.push(q);
    q.codes.forEach((c) => codeInfo[c] && codeInfo[c].questions.push(q));
  };
  const addMixed = (m, base) => {
    Object.assign(m, base, { codes: splitCodes(m.code) });
    ALL_MIXEDS.push(m);
    m.codes.forEach((c) => codeInfo[c] && codeInfo[c].mixed.push(m));
  };
  ALL_SUBJECTS.forEach((s) => s.questions.forEach((file) => {
    file.banks.forEach((bank) => {
      const P = bank.points || BANK_PROFILE[bank.key[0]] || BANK_PROFILE.M;
      const singles = bank.questions.filter((q) => q.type === "單選");
      const multis = bank.questions.filter((q) => q.type === "多選");
      banks.push({ subject: s.id, unitId: file.unit_id, key: bank.key, name: bank.name, title: bank.title, P, singles, multis, mixed: bank.mixed || null });
      // 題組：多題共用的情境（文字＋表格），題目以 group 欄位指向題庫的 groups
      const groupById = Object.fromEntries((bank.groups || []).map((g) => [g.id, g]));
      [...singles, ...multis].forEach((q) => {
        addQuestion(q, { subject: s.id, unitId: file.unit_id, bankKey: bank.key, bankName: bank.name, ctx: groupById[q.group] || null }, q.code);
      });
      if (bank.mixed) addMixed(bank.mixed, { subject: s.id, unitId: file.unit_id, bankKey: bank.key, bankName: bank.name, points: P.mixed });
    });
  }));
  // 全真模擬試題：questions 為第壹部分；mixeds 為第貳部分，每組的 parts 可混合選擇題（有 options）與非選擇題
  ALL_SUBJECTS.forEach((s) => (s.mocks || []).forEach((mk) => {
    mocks.push(Object.assign(mk, { subject: s.id }));
    const groupById = Object.fromEntries((mk.groups || []).map((g) => [g.id, g]));
    mk.questions.forEach((q) => addQuestion(q, { subject: s.id, unitId: q.unit, mockId: mk.id, pts: q.sec ? mk.points.set : q.type === "單選" ? mk.points.single : mk.points.multi, ctx: groupById[q.group] || null }, q.code));
    mk.mixeds.forEach((m) => {
      // points 只列非選擇題的配分（自評）；選擇題小題由系統計分，記為 0
      addMixed(m, { subject: s.id, unitId: m.unit, mockId: mk.id, points: m.parts.map((p) => (p.options ? 0 : p.pts)) });
      m.parts.filter((p) => p.options).forEach((p) => addQuestion(p, { subject: s.id, unitId: p.unit || m.unit, mockId: mk.id, mixedId: m.id, ctx: m }, p.code || m.code));
    });
  }));
  const qById = Object.fromEntries(ALL_QUESTIONS.map((q) => [q.id, q]));
  const mixedById = Object.fromEntries(ALL_MIXEDS.map((m) => [m.id, m]));
  // 歷屆試題（站內作答）：依卷面題號排列的選擇題與非選擇題，不併入刷題題庫與學習紀錄
  const papers = (D.pastExams && D.pastExams.papers) || [];
  const paperById = {}, paperQ = {}, paperMx = {};
  papers.forEach((p) => {
    paperById[p.id] = p;
    const gById = Object.fromEntries(p.groups.map((g) => [g.id, g]));
    p.items.forEach((it) => {
      const common = { subject: it.subject, codes: [], paper: p.id, paperName: p.short || p.title, ctx: gById[it.group] || null };
      if (it.kind === "choice") { Object.assign(it, common); paperQ[it.id] = it; }
      else { Object.assign(it, common, { title: `第 ${it.num} 題`, intro: it.stem, points: it.parts.map((x) => x.points) }); paperMx[it.id] = it; }
    });
  });
  const Q = (id) => qById[id] || paperQ[id];
  const MX = (id) => mixedById[id] || paperMx[id];

  // ---------- 考試別（學測／分科測驗） ----------
  const MODE_KEY = "sci-mode";
  const ALL_TERMS = (D.glossary || { terms: [] }).terms;
  let MODE = "gsat", SUBJECTS, units, questions, mixeds, subjectsWithQ, TERMS;
  const inMode = (x) => !!x && examOf(subjectById[x.subject]) === MODE;
  function setMode(m) {
    MODE = EXAMS[m] && ALL_SUBJECTS.some((s) => examOf(s) === m) ? m : "gsat";
    try { localStorage.setItem(MODE_KEY, MODE); } catch (e) { /* 忽略 */ }
    SUBJECTS = ALL_SUBJECTS.filter((s) => examOf(s) === MODE);
    units = ALL_UNITS.filter(inMode);
    questions = ALL_QUESTIONS.filter(inMode);
    mixeds = ALL_MIXEDS.filter(inMode);
    TERMS = ALL_TERMS.filter(inMode);
    subjectsWithQ = SUBJECTS.filter((s) => questions.some((q) => q.subject === s.id));
    document.querySelectorAll("[data-mode]").forEach((a) => { a.classList.toggle("active", a.dataset.mode === MODE); a.setAttribute("aria-current", a.dataset.mode === MODE); });
  }
  setMode((() => { try { return localStorage.getItem(MODE_KEY); } catch (e) { return null; } })() || "gsat");
  /** 由網址判斷頁面屬於哪個考試；看不出來時回傳 null（維持目前的考試）。 */
  function modeOfRoute(parts, params) {
    const [p, a, b] = parts;
    if (p === "past") return "gsat"; // 考古題專區只有學測
    let s = subjectById[params.s] || (unitById[params.unit || params.u] && subjectById[unitById[params.unit || params.u].subject]);
    if (!s && (p === "kb" || p === "slides" || p === "exam") && unitById[a]) s = subjectById[unitById[a].subject];
    if (!s && p === "code" && codeInfo[a]) s = subjectById[codeInfo[a].subject];
    if (!s && p === "terms" && a) s = subjectById[(ALL_TERMS.find((t) => t.id === a) || {}).subject];
    if (!s && p === "exam" && a === "mock") s = subjectById[(mocks.find((m) => m.id === b) || {}).subject];
    if (!s && params.f) s = subjectById[(ALL_TERMS.find((t) => t.id === params.f) || {}).subject];
    if (!s && params.codes) s = subjectById[(codeInfo[params.codes.split(",")[0]] || {}).subject];
    if (!s && params.ids) s = subjectById[(qById[params.ids.split(",")[0]] || {}).subject];
    return s ? examOf(s) : null;
  }

  // ---------- 儲存 ----------
  const STORE_KEY = "sci-review-v1";
  const EMPTY = () => ({ attempts: {}, exams: [], wrong: {}, star: {}, past: {} });
  function normalize(s) { return { attempts: s.attempts || {}, exams: s.exams || [], wrong: s.wrong || {}, star: s.star || {}, past: s.past || {} }; }
  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalize(JSON.parse(raw));
      // 從舊版「學測化學刷題站」移轉紀錄：題號 u3-M04 → chem3-M04
      const old = localStorage.getItem("chem-gsat-v1");
      if (!old) return EMPTY();
      const o = normalize(JSON.parse(old));
      const re = (id) => id.replace(/^u([1-8])-/, "chem$1-");
      const remap = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [re(k), v]));
      const moved = { attempts: remap(o.attempts), wrong: remap(o.wrong), star: remap(o.star), exams: o.exams.map((e) => ({ ...e, id: e.id.replace(/^u([1-8])\//, "chem$1/") })) };
      localStorage.setItem(STORE_KEY, JSON.stringify(moved));
      return moved;
    } catch (e) {
      return EMPTY();
    }
  }
  let store = loadStore();
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* 私密模式等情況：只保留在記憶體 */ }
  }
  function recordAttempt(q, ratio) {
    const a = store.attempts[q.id] || { n: 0, c: 0 };
    a.n += 1;
    if (ratio === 1) a.c += 1;
    a.last = ratio;
    a.t = Date.now();
    store.attempts[q.id] = a;
    if (ratio === 1) delete store.wrong[q.id];
    else store.wrong[q.id] = Date.now();
    save();
  }
  const sessionGet = (k) => { try { return JSON.parse(sessionStorage.getItem(k) || "null"); } catch (e) { return null; } };
  const sessionSet = (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 忽略 */ } };

  // ---------- 評分 ----------
  // 單選：對 1、錯 0；多選：依大考中心規則（學測、分科測驗相同），錯 1 個選項 0.6、錯 2 個 0.2、更多或未作答 0
  function grade(q, picked) {
    const sel = new Set(picked || []);
    if (q.type === "單選") return sel.size === 1 && sel.has(q.answer) ? 1 : 0;
    if (sel.size === 0) return 0;
    const n = q.options.length;
    let wrong = 0;
    LETTERS.slice(0, n).forEach((L) => { if (sel.has(L) !== q.answer.includes(L)) wrong++; });
    return Math.max(0, (n - 2 * wrong) / n);
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ---------- 共用元件 ----------
  const subjChip = (sid) => (subjectById[sid] ? `<span class="chip subj" style="--sc:${subjectById[sid].color}">${esc(subjectById[sid].name)}</span>` : "");
  const levelChip = (lv) => `<span class="chip lv-${lv}">${lv}</span>`;
  const codeChips = (codes) => codes.map((c) => `<a class="chip" href="#/code/${encodeURIComponent(c)}" title="${esc(codeInfo[c] ? codeInfo[c].text : "")}">${esc(c)}</a>`).join(" ");
  function dataTable(rows, ann) {
    if (!rows || !rows.length) return "";
    const [head, ...body] = rows;
    const th = (h) => (ann && AN ? AN.annotateHeader(md(h)) : md(h));
    return `<div class="tbl-wrap"><table class="data"><thead><tr>${head.map((h) => `<th>${th(h)}</th>`).join("")}</tr></thead>
      <tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${md(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  // ---------- 題目分析（見 assets/analyze.js） ----------
  const AN = window.SciAnalyze || null;
  const HL_KEY = "sci-hl";
  const hlOn = () => { if (!AN) return false; try { return localStorage.getItem(HL_KEY) !== "0"; } catch (e) { return true; } };
  const setHl = (v) => { try { localStorage.setItem(HL_KEY, v ? "1" : "0"); } catch (e) { /* 忽略 */ } };
  const stemHtml = (s) => (hlOn() ? AN.annotate(md(s), "stem") : md(s));
  const optHtml = (s) => (hlOn() ? AN.annotate(md(s), "option") : md(s));
  function hlBar() {
    if (!AN) return "";
    const on = hlOn();
    return `<div class="hl-bar"><div class="row"><button type="button" class="btn sm ${on ? "primary" : ""}" data-hl-toggle aria-pressed="${on}">🖍 題目分析：${on ? "開" : "關"}</button>
      <a class="small" href="#/kb/int3/int3-t5">顏色怎麼看</a><a class="small" href="#/kb/int3/int3-t6">陌生圖表判讀法</a></div>${on ? AN.legendHtml() : ""}</div>`;
  }
  // hideInsights：考試作答中不顯示表格趨勢分析（避免直接透露答案）
  function tipsHtml(item, hideInsights) {
    if (!hlOn()) return "";
    const tips = AN.tipsFor(item);
    const ins = item.table?.length && !hideInsights ? AN.tableInsights(item.table) : [];
    if (!tips.length && !item.table?.length) return "";
    return `<div class="tips"><div class="tips-title">讀題提示</div>
      ${tips.length ? `<ul>${tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      ${item.table?.length ? `<div class="small">附有表格：先看表頭每一欄的物理量與單位（藍色），再找數據的變化趨勢。<a href="#/kb/int3/int3-t6">陌生圖表判讀步驟</a></div>` : ""}
      ${ins.length ? `<details class="insights"><summary>看表格趨勢分析（建議先自己讀過表格再打開）</summary><ul>${ins.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></details>` : ""}
    </div>`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-hl-toggle]");
    if (!b) return;
    setHl(!hlOn());
    const y = window.scrollY;
    route();
    window.scrollTo(0, y);
  });
  const imgTag = (src, w, alt) => `<a class="q-img-link" href="data/img/${esc(src)}" target="_blank" rel="noopener" title="點圖放大"><img class="q-img" src="data/img/${esc(src)}" alt="${alt || "題目附圖"}" style="width:${w || 240}px"></a>`;
  const qImage = (q) => {
    if (!q.image) return "";
    const list = Array.isArray(q.image) ? q.image : [q.image];
    const ws = Array.isArray(q.imgw) ? q.imgw : list.map(() => q.imgw);
    return list.map((src, i) => imgTag(src, ws[i])).join("");
  };
  const tables = (item) => dataTable(item.table, hlOn()) + dataTable(item.table2, hlOn());
  function relatedTopicsHtml(codes) {
    const seen = new Set(), links = [];
    codes.forEach((c) => (codeInfo[c] ? codeInfo[c].topics : []).forEach((t) => {
      if (seen.has(t.id)) return;
      seen.add(t.id);
      links.push(`<a href="#/kb/${t.unit.id}/${t.id}">${esc(subjectById[t.unit.subject].name)}・${esc(t.unit.title)}：${esc(t.title)}</a>`);
    }));
    return links.length ? `<div class="small muted" style="margin-top:8px">相關知識點：${links.join("、")}</div>` : "";
  }
  function accuracyOf(qs) {
    let done = 0, correct = 0;
    qs.forEach((q) => { const a = store.attempts[q.id]; if (a) { done++; if (a.last === 1) correct++; } });
    return { done, correct, total: qs.length };
  }
  // 科目分頁：base 為路由（如 "#/kb"），cur 為目前科目 id（空字串為全部）
  function subjectTabs(base, cur, list) {
    const items = [{ id: "", name: "全部" }, ...(list || SUBJECTS)];
    return `<nav class="subj-tabs" aria-label="科目">${items.map((s) =>
      `<a href="${base}${s.id ? "?s=" + s.id : ""}" class="${s.id === (cur || "") ? "active" : ""}" ${s.color ? `style="--sc:${s.color}"` : ""}>${esc(s.name)}</a>`).join("")}</nav>`;
  }
  const unitLabel = (u) => `${subjectById[u.subject].name}・${u.title}`;

  // ---------- 成績回傳（見 assets/submit.js） ----------
  const SUB = window.SciSubmit || null;
  const submitOn = () => !!(SUB && SUB.enabled());
  function detailOf(q, picked) {
    if (!q) return null;
    return { qid: q.id, subject: subjectById[q.subject].name, unit: unitById[q.unitId] ? unitById[q.unitId].title : "", code: q.code,
      level: q.level, type: q.type, picked: (picked || []).join(""), answer: q.answer, ratio: grade(q, picked) };
  }
  function examPayload(ex, withDetails) {
    const auto = ex.items.reduce((a, it) => a + (Q(it.id) ? grade(Q(it.id), ex.answers[it.id]) * it.pts : 0), 0);
    const self = Object.values(ex.selfScore || {}).reduce((a, b) => a + (+b || 0), 0);
    const mixedMax = ex.mixed.map((id) => MX(id)).filter(Boolean).reduce((a, m) => a + m.points.reduce((x, y) => x + y, 0), 0);
    return { id: ex.submitId, examId: ex.id, title: ex.title, autoScore: +auto.toFixed(1), selfScore: self,
      max: ex.items.reduce((a, it) => a + it.pts, 0) + mixedMax, durationSec: Math.round((ex.end - ex.start) / 1000),
      details: withDetails ? ex.items.map((it) => detailOf(Q(it.id), ex.answers[it.id])).filter(Boolean) : [] };
  }
  function submitStatusHtml(id) {
    if (!submitOn() || !id) return "";
    const st = SUB.status(id) || { status: "pending" };
    if (!SUB.profileComplete()) return `<div class="submit-status warn" data-sid="${esc(id)}">尚未填寫學生資料，成績還沒有回傳給老師。<a href="#/me">前往填寫</a>，填好後會自動補傳。</div>`;
    const map = { pending: ["", "正在回傳到老師的試算表…"], waiting: ["warn", "等待回傳…"], sent: ["ok", "✓ 已回傳到老師的試算表"],
      error: ["bad", `✗ 回傳失敗：${esc(st.msg || "")}`] };
    const [cls, text] = map[st.status] || map.pending;
    return `<div class="submit-status ${cls}" data-sid="${esc(id)}">${text}${st.status === "error" ? `（<a href="#/me">查看回傳狀態</a>）` : ""}</div>`;
  }
  function refreshSubmitStatus() {
    app.querySelectorAll(".submit-status[data-sid]").forEach((el) => { el.outerHTML = submitStatusHtml(el.dataset.sid) || "<span></span>"; });
    const list = document.getElementById("sendList");
    if (list) renderSendList(list);
  }
  window.addEventListener("sci-submit-change", refreshSubmitStatus);

  // ---------- 我的資料 ----------
  function viewMe() {
    if (!SUB) { notFound(); return; }
    const p = SUB.profile(), on = SUB.enabled();
    app.innerHTML = `
      <h1>我的資料</h1>
      ${on ? `<p class="muted">填寫後，你的考試與練習結果會自動回傳到老師的 Google 試算表。</p>`
        : `<div class="card notice">老師尚未設定成績回傳，你的作答紀錄只存在這台裝置的瀏覽器中。</div>`}
      <form class="card" id="mef" autocomplete="off">
        <div class="form-grid">
          <label>班級<input name="className" maxlength="20" value="${esc(p.className)}" placeholder="例如 301" required></label>
          <label>座號<input name="seat" maxlength="10" inputmode="numeric" value="${esc(p.seat)}" placeholder="例如 12" required></label>
          <label>姓名<input name="name" maxlength="30" value="${esc(p.name)}" required></label>
          <label>班級代碼<input name="token" maxlength="40" value="${esc(p.token)}" placeholder="老師提供的代碼"></label>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn primary" type="submit">儲存</button>
          ${on ? `<button type="button" class="btn" id="testConn">測試連線</button>` : ""}<span class="small muted" id="meMsg"></span></div>
        <p class="small muted" style="margin-top:12px">回傳的內容：班級、座號、姓名、試卷或練習名稱、分數、作答時間，以及每一題的作答與對錯；班級代碼只用來驗證，不會寫入試算表。資料只會送到老師設定的試算表，以上欄位也只存在這台裝置的瀏覽器中。</p>
      </form>
      ${on ? `<h2>回傳狀態</h2><div class="card" id="sendList"></div>` : ""}`;
    const f = document.getElementById("mef"), msg = document.getElementById("meMsg");
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      SUB.saveProfile({ className: fd.get("className"), seat: fd.get("seat"), name: fd.get("name"), token: fd.get("token") });
      msg.textContent = on ? "已儲存，正在補傳尚未回傳的資料…" : "已儲存。";
    });
    const t = document.getElementById("testConn");
    if (t) t.addEventListener("click", async () => {
      msg.textContent = "連線測試中…";
      try { await SUB.test(); msg.textContent = "✓ 可以連到老師的試算表。"; } catch (err) { msg.textContent = "✗ 無法連線：" + err.message; }
    });
    const list = document.getElementById("sendList");
    if (list) renderSendList(list);
  }
  function renderSendList(el) {
    const n = SUB.outboxCount(), h = SUB.history().slice(0, 20);
    const label = { pending: "回傳中", waiting: "等待回傳", sent: "✓ 已回傳", error: "✗ 失敗" };
    el.innerHTML = `<div class="row"><span>${n ? `尚有 ${n} 筆待回傳` : "沒有待回傳的資料"}</span><span class="spacer"></span>
        ${n ? `<button class="btn sm" id="resend">立即重送</button>` : ""}</div>
      ${h.length ? `<table class="list" style="margin-top:10px"><thead><tr><th>時間</th><th>內容</th><th>狀態</th></tr></thead><tbody>${h.map((x) =>
        `<tr><td>${new Date(x.at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td><td>${x.kind === "exam" ? "考試" : "練習"}：${esc(x.title || "")}</td>
         <td>${label[x.status] || ""}${x.status === "error" && x.msg ? `<div class="small muted">${esc(x.msg)}</div>` : ""}</td></tr>`).join("")}</tbody></table>`
        : `<p class="small muted">還沒有回傳紀錄。</p>`}`;
    const b = el.querySelector("#resend");
    if (b) b.addEventListener("click", () => SUB.flush());
  }

  // ---------- 首頁 ----------
  function viewHome() {
    const acc = accuracyOf(questions);
    const wrongN = Object.keys(store.wrong).filter((id) => inMode(qById[id])).length;
    const nTopics = units.reduce((a, u) => a + u.topics.length, 0);
    app.innerHTML = `
      <section class="card hero">
        <h1>${esc(EXAMS[MODE].title)}</h1>
        <p class="muted">${MODE === "ast" ? "依 108 課綱加深加廣選修物理、化學、生物編寫，知識庫以選修課程分單元，並對照課綱官方代碼。先讀知識庫，再分單元刷題，最後用 80 分鐘、滿分 100 分的全真模擬試題檢驗。分科測驗也考部定必修，必修內容請切換到「學測」複習。"
          : "依 108 課綱部定必修物理、化學、生物、地球科學編寫，並附跨科統整與探究實作。先讀知識庫建立觀念，再分科刷題，最後用跨科模擬試題檢驗。每題都標註學習內容，答錯可直接跳回相關知識點。"}</p>
        <div class="row" style="margin-top:12px">
          <a class="btn primary" href="#/practice">開始刷題</a>
          <a class="btn" href="#/kb">讀知識庫</a>
          <a class="btn" href="#/terms">查名詞辭庫</a>
          <a class="btn" href="#/diagnose">弱點診斷</a>
          <a class="btn" href="#/exam">做一份模擬試題</a>
          <a class="btn" href="#/past">學測考古題</a>
        </div>
      </section>
      ${submitOn() && !SUB.profileComplete() ? `<div class="card notice">老師已開啟成績回傳。請先到 <a href="#/me">我的資料</a> 填寫班級、座號與姓名，你的考試與練習結果才會回傳給老師。</div>` : ""}
      <div class="stat-row">
        <div class="stat"><div class="num">${units.length}</div><div class="lbl">知識庫單元（${nTopics} 個主題）</div></div>
        <div class="stat"><div class="num">${TERMS.length}</div><div class="lbl">專有名詞</div></div>
        <div class="stat"><div class="num">${questions.length}</div><div class="lbl">選擇題</div></div>
        <div class="stat"><div class="num">${mixeds.length}</div><div class="lbl">混合題組</div></div>
        <div class="stat"><div class="num">${acc.done}</div><div class="lbl">已作答題數</div></div>
        <div class="stat"><div class="num">${acc.done ? pct(acc.correct, acc.done) + "%" : "—"}</div><div class="lbl">正確率（最近一次作答）</div></div>
        <div class="stat"><div class="num">${wrongN}</div><div class="lbl">錯題本</div></div>
      </div>
      <h2>科目</h2>
      <div class="grid">${SUBJECTS.map((s) => {
        const us = unitsOf(s.id), qs = questions.filter((q) => q.subject === s.id), a = accuracyOf(qs);
        return `<div class="card subj-card" style="--sc:${s.color}">
          <h3 style="margin:0 0 4px"><a href="#/kb?s=${s.id}">${esc(s.name)}</a></h3>
          <div class="small muted">${us.length} 單元・${us.reduce((x, u) => x + u.topics.length, 0)} 主題・${qs.length} 題</div>
          <div class="progress-mini" style="margin:8px 0" title="已作答 ${a.done}/${a.total}"><span style="width:${pct(a.done, a.total)}%"></span></div>
          <ul class="small" style="padding-left:1.2em;margin:4px 0 10px">${us.map((u) => `<li><a href="#/kb/${u.id}">${esc(u.title)}</a></li>`).join("")}</ul>
          <div class="row"><a class="btn sm" href="#/kb?s=${s.id}">知識庫</a>${qs.length ? `<a class="btn sm" href="#/practice?s=${s.id}">刷題</a><a class="btn sm" href="#/exam?s=${s.id}">試卷</a>` : ""}</div>
        </div>`;
      }).join("")}</div>`;
  }

  // ---------- 知識庫 ----------
  function topicHtml(t, query) {
    const hi = (html) => (query ? highlight(html, query) : html);
    const qs = [...new Set(t.codes.flatMap((c) => (codeInfo[c] ? codeInfo[c].questions : [])))];
    const a = accuracyOf(qs);
    return `<section class="card topic" id="${t.id}">
      <h2>${esc(t.title)}</h2>
      <div class="chips" style="margin-bottom:8px">${codeChips(t.codes)}</div>
      <ul class="points">${t.points.map((p) => `<li>${hi(md(p))}</li>`).join("")}</ul>
      ${t.table ? dataTable(t.table) : ""}
      ${t.formulas && t.formulas.length ? `<div class="box formula"><h4>公式</h4>${t.formulas.map((f) => `<div><strong>${md(f.name)}</strong>：${md(f.expr)}</div>`).join("")}</div>` : ""}
      ${t.misconceptions && t.misconceptions.length ? `<div class="box mis"><h4>常見迷思</h4>${t.misconceptions.map((m) => `<div class="mis-item"><div class="w">✗ ${hi(md(m.wrong))}</div><div class="r">✓ ${hi(md(m.right))}</div></div>`).join("")}</div>` : ""}
      ${termsOfTopic[t.id] ? `<div class="gl-intopic small"><span class="muted">本主題名詞：</span>${termChips(termsOfTopic[t.id])}</div>` : ""}
      ${t.exam_tips && t.exam_tips.length ? `<div class="box tip"><h4>${EXAMS[examOf(subjectById[t.unit.subject])].tip}</h4>${t.exam_tips.map((x) => `<div>${hi(md(x))}</div>`).join("")}</div>` : ""}
      ${qs.length ? `<div class="row small" style="margin-top:10px"><span class="muted">相關題目 ${qs.length} 題，已作答 ${a.done} 題${a.done ? `，正確 ${a.correct} 題` : ""}</span><span class="spacer"></span>
        <a class="btn sm" href="#/practice?codes=${encodeURIComponent(t.codes.join(","))}">練習這個主題</a></div>` : ""}
    </section>`;
  }
  function highlight(html, query) {
    const q = esc(query).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return html.replace(/(^|>)([^<]+)/g, (m, p, text) => p + text.replace(new RegExp(q, "g"), (x) => `<mark>${x}</mark>`));
  }
  function topicText(t) {
    return plain([t.title, ...t.points, ...(t.exam_tips || []), ...(t.misconceptions || []).flatMap((m) => [m.wrong, m.right]),
      ...(t.formulas || []).flatMap((f) => [f.name, f.expr]), ...(t.table || []).flat(), ...t.codes].join(" "));
  }
  function viewKbIndex(params) {
    const sid = subjectById[params.s] ? params.s : "";
    const query = (params.q || "").trim();
    const shown = sid ? [subjectById[sid]] : SUBJECTS;
    let body;
    if (query) {
      const hits = Object.values(topicById).filter((t) => (sid ? t.unit.subject === sid : inMode(t.unit)) && topicText(t).includes(query));
      body = `<h2>搜尋「${esc(query)}」：${hits.length} 個主題</h2>` +
        (hits.length ? hits.map((t) => `<div class="muted small">${esc(unitLabel(t.unit))}</div>${topicHtml(t, query)}`).join("") : `<div class="empty">找不到相關內容，試試其他關鍵字（例如：加速度、莫耳、DNA、板塊）。</div>`);
    } else {
      body = shown.map((s) => `
        <h2 class="subj-head" style="--sc:${s.color}">${esc(s.name)}</h2>
        <div class="grid">${unitsOf(s.id).map((u) => `<div class="card">
          <div class="muted small">第 ${u.order} 單元</div>
          <h3 style="margin:2px 0 6px"><a href="#/kb/${u.id}">${esc(u.title)}</a></h3>
          <p class="small muted">${md(u.summary)}</p>
          <ul class="small" style="padding-left:1.2em;margin:6px 0 0">${u.topics.map((t) => `<li><a href="#/kb/${u.id}/${t.id}">${esc(t.title)}</a></li>`).join("")}</ul>
          <div class="row small" style="margin-top:8px"><a class="btn sm" href="#/slides/${u.id}">▶ 投影片</a><a class="btn sm" href="${pptHref(u.id)}" download>下載 PPT</a></div>
        </div>`).join("")}</div>`).join("") +
        (sid ? `<h2>學習內容總覽</h2><div class="card">${codeIndexHtml(subjectById[sid])}</div>
          ${subjectById[sid].curriculum.not_tested ? `<h2>${EXAMS[MODE].notTested}</h2><div class="card small"><ul style="padding-left:1.2em;margin:0">${subjectById[sid].curriculum.not_tested.map((x) => `<li>${md(x)}</li>`).join("")}</ul></div>` : ""}`
          : `<p class="small muted" style="margin-top:20px">選擇上方的科目，可看到該科的學習內容總覽與「${EXAMS[MODE].notTested}」清單。</p>`);
    }
    app.innerHTML = `
      <h1>知識庫</h1>
      <p class="muted">依科目與單元整理的重點、公式、常見迷思與${EXAMS[MODE].tip}。每個單元都可以「投影片播放」，或下載 PPT 檔上課使用。</p>
      ${subjectTabs("#/kb", sid)}
      ${sid && subjectById[sid].base && subjectById[subjectById[sid].base] ? `<p class="small">分科測驗也考部定必修，必修內容請看 <a href="#/kb?s=${subjectById[sid].base}">學測「${esc(subjectById[subjectById[sid].base].name)}」知識庫</a>。</p>` : ""}
      <div class="card"><input type="search" id="kbSearch" placeholder="搜尋${sid ? subjectById[sid].name : "全部科目"}的知識點" value="${esc(query)}" aria-label="搜尋知識庫"></div>
      ${body}`;
    const input = document.getElementById("kbSearch");
    let timer;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const q = input.value.trim();
        const qs = [sid && "s=" + sid, q && "q=" + encodeURIComponent(q)].filter(Boolean).join("&");
        history.replaceState(null, "", "#/kb" + (qs ? "?" + qs : ""));
        viewKbIndex({ s: sid, q: input.value });
        const el = document.getElementById("kbSearch");
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 250);
    });
  }
  function codeIndexHtml(s) {
    const cur = s.curriculum;
    const note = cur.official === false ? `<p class="small muted">${md(cur.note || "")}</p>` : `<p class="small muted">${md(cur.note || "")}</p>`;
    return note + (cur.themes || [{ id: null, name: "" }]).map((th) => {
      const cs = cur.codes.filter((c) => !th.id || c.theme === th.id);
      if (!cs.length) return "";
      return `${th.name ? `<h3 style="margin-top:12px">${esc(th.name)}</h3>` : ""}
        <table class="list"><tbody>${cs.map((c) => {
          const info = codeInfo[c.code];
          return `<tr><td style="width:110px"><a href="#/code/${encodeURIComponent(c.code)}">${c.code}</a></td><td>${md(c.text)}</td>
            <td class="muted small" style="width:110px;text-align:right">${info.topics.length} 主題・${info.questions.length + info.mixed.length} 題</td></tr>`;
        }).join("")}</tbody></table>`;
    }).join("");
  }
  function viewKbUnit(uid, tid) {
    const u = unitById[uid];
    if (!u) return notFound();
    const s = subjectById[u.subject], sibs = unitsOf(u.subject), i = sibs.indexOf(u);
    const qs = questions.filter((q) => q.unitId === uid);
    app.innerHTML = `
      <div class="small"><a href="#/kb">知識庫</a> ／ <a href="#/kb?s=${s.id}">${esc(s.name)}</a> ／ 第 ${u.order} 單元</div>
      <h1>${esc(u.title)}</h1>
      <p class="muted">${esc(u.subunits || "")}</p>
      <p>${md(u.summary)}</p>
      <div class="row" style="margin-bottom:16px">
        <a class="btn" href="#/slides/${uid}">▶ 投影片播放</a><a class="btn" href="${pptHref(uid)}" download>下載 PPT</a>
        ${qs.length ? `<a class="btn primary" href="#/practice?unit=${uid}">刷本單元 ${qs.length} 題</a><a class="btn" href="#/exam?s=${s.id}">${esc(s.name)}試卷</a>`
          : banks.some((b) => b.unitId === uid) ? `<a class="btn primary" href="#/exam?s=${s.id}">做本單元的混合題組試卷</a>` : `<span class="muted small">本單元題庫建置中。</span>`}
      </div>
      <div class="kb-layout">
        <nav class="toc card" aria-label="主題目錄">${u.topics.map((t, k) => `<a href="#/kb/${uid}/${t.id}">${k + 1}. ${esc(t.title)}</a>`).join("")}</nav>
        <div>${u.topics.map((t) => topicHtml(topicById[t.id])).join("")}
          <div class="row">${i > 0 ? `<a class="btn" href="#/kb/${sibs[i - 1].id}">← ${esc(sibs[i - 1].title)}</a>` : ""}<span class="spacer"></span>
          ${sibs[i + 1] ? `<a class="btn" href="#/kb/${sibs[i + 1].id}">${esc(sibs[i + 1].title)} →</a>` : ""}</div>
        </div>
      </div>`;
    if (tid) {
      const el = document.getElementById(tid);
      if (el) setTimeout(() => el.scrollIntoView({ block: "start" }), 0);
    }
  }
  // ---------- 投影片播放 ----------
  // 分頁與字級由 assets/slides.js 決定（與 slides/*.pptx 相同）；版面以英吋設計，--in 為 1 英吋的像素數。
  let deckState = null;
  const pptHref = (uid) => `slides/${uid}.pptx`;
  const IN = (x) => `calc(var(--in) * ${+x.toFixed(4)})`;
  const PT = (pt) => `calc(var(--in) * ${+(pt / 72).toFixed(4)} * var(--k, 1))`;
  function slideHtml(s) {
    const G = window.SciSlides.GEOM, b = G.body;
    const box = (x, y, w, h, cls, inner, extra) => `<div class="${cls}" style="left:${IN(x)};top:${IN(y)};width:${IN(w)};height:${IN(h)};${extra || ""}">${inner}</div>`;
    const foot = box(G.margin, G.footY, 9.5, 0.35, "sl-foot", esc(s.label)) +
      (s.kind === "end" ? "" : box(G.w - G.margin - 2, G.footY, 2, 0.35, "sl-foot r", `${s.index} / ${s.total}`));
    if (s.kind === "title") {
      return `<div class="sl sl-cover">
        ${box(1, 1.35, 11.3, 0.5, "sl-k", esc(s.kicker), `font-size:${PT(22)}`)}
        ${box(1, 1.95, 11.3, 1.3, "sl-cover-title", md(s.title), `font-size:${PT(44)}`)}
        ${s.subtitle ? box(1, 3.3, 11.3, 0.6, "sl-cover-sub", md(s.subtitle), `font-size:${PT(20)}`) : ""}
        ${s.summary ? box(1, 4.15, 11.3, 2.2, "sl-cover-sum", md(s.summary), `font-size:${PT(17)}`) : ""}
        <div class="sl-cover-band"></div></div>`;
    }
    if (s.kind === "end") {
      return `<div class="sl sl-end"><div class="sl-bar"></div>
        ${box(1, 2, 11.3, 1, "sl-end-title", esc(s.title), `font-size:${PT(40)}`)}
        ${box(1.5, 3.35, 10.3, 2.6, "sl-end-body", s.items.map((x) => `<p>${md(x)}</p>`).join(""), `font-size:${PT(22)}`)}
        ${foot}</div>`;
    }
    const pt = s.pt, gap = `margin-top:${PT(pt * G.paraGap)}`;
    const li = (cls, mark, html, style) => `<li class="${cls}" style="${style}"><span class="sl-mark">${mark}</span>${html}</li>`;
    let inner = "", cls = "", boxed = "";
    if (s.kind === "agenda") {
      inner = `<ol class="sl-agenda">${s.items.map((x, i) => { const [n, ...r] = x.split(". "); return `<li style="${i ? gap : ""}"><span class="sl-num">${n}</span>${md(r.join(". "))}</li>`; }).join("")}</ol>`;
    } else if (s.kind === "bullets") {
      inner = `<ul class="sl-list">${s.items.map((x, i) => li("", "●", md(x), i ? gap : "")).join("")}</ul>`;
    } else if (s.kind === "tips" || s.kind === "formulas") {
      cls = s.kind === "tips" ? "sl-tips" : "sl-formulas";
      boxed = box(b.x - 0.2, b.y - 0.18, b.w + 0.4, Math.min(b.h, s.bodyH + 0.1) + 0.36, "sl-boxbg " + cls, "");
      inner = `<ul class="sl-list">${s.items.map((x, i) => li("", s.kind === "tips" ? "★" : "▸", s.kind === "tips" ? md(x) : `<strong>${md(x.name)}</strong>：${md(x.expr)}`, i ? gap : "")).join("")}</ul>`;
    } else if (s.kind === "mis") {
      inner = `<ul class="sl-list">${s.items.map((m, i) => li("w", "✗", md(m.wrong), i ? `margin-top:${PT(pt * 0.92)}` : "") + li("r", "✓", md(m.right), gap)).join("")}</ul>`;
    } else if (s.kind === "table") {
      inner = `<table class="sl-table"><colgroup>${s.widths.map((w) => `<col style="width:${(w * 100).toFixed(2)}%">`).join("")}</colgroup>
        <thead><tr>${s.rows[0].map((c) => `<th>${md(c)}</th>`).join("")}</tr></thead>
        <tbody>${s.rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${md(c == null ? "" : c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    }
    return `<div class="sl sl-${s.kind}"><div class="sl-bar"></div>
      ${box(G.margin, 0.3, b.w, 0.35, "sl-k", esc(s.kicker), `font-size:${PT(13)}`)}
      ${box(G.margin, G.titleY, b.w, G.titleH, "sl-title", md(s.title), `font-size:${PT(s.titlePt)}`)}
      <div class="sl-rule" style="left:${IN(G.margin)};top:${IN(1.6)};width:${IN(b.w)}"></div>
      ${boxed}
      ${box(b.x, b.y, b.w, b.h, "sl-body", inner, `font-size:${PT(s.kind === "table" ? s.pt : pt)};--ind:${IN(G.indent)}`)}
      ${foot}</div>`;
  }
  function viewSlides(uid, n) {
    const u = unitById[uid];
    if (!u || !window.SciSlides) return notFound();
    const s = subjectById[u.subject];
    const deck = window.SciSlides.buildDeck(u, s, { questionCount: questions.filter((q) => q.unitId === uid).length });
    const cur = Math.min(Math.max(parseInt(n, 10) || 1, 1), deck.length);
    deckState = { uid, deck, cur };
    document.body.classList.add("presenting");
    app.innerHTML = `
      <div class="deck" id="deck" style="--sc:${s.color}">
        <div class="deck-stage" id="deckStage"><div class="deck-slide" id="deckSlide" aria-live="polite"></div></div>
        <div class="deck-progress"><div id="deckProg"></div></div>
        <div class="deck-bar">
          <a class="btn sm" href="#/kb/${uid}" title="結束播放（Esc）">✕ 結束</a>
          <select id="deckJump" aria-label="跳到投影片">${deck.map((x) => `<option value="${x.index}">${x.index}. ${esc(plain(x.title))}</option>`).join("")}</select>
          <span class="spacer"></span>
          <button class="btn sm" id="deckPrev" aria-label="上一張">←</button>
          <span class="deck-count" id="deckCount"></span>
          <button class="btn sm" id="deckNext" aria-label="下一張">→</button>
          <span class="spacer"></span>
          <a class="btn sm" href="${pptHref(uid)}" download>下載 PPT</a>
          <button class="btn sm" id="deckFull" title="全螢幕（F）">⛶ 全螢幕</button>
        </div>
      </div>`;
    document.getElementById("deckPrev").addEventListener("click", () => goSlide(deckState.cur - 1));
    document.getElementById("deckNext").addEventListener("click", () => goSlide(deckState.cur + 1));
    document.getElementById("deckJump").addEventListener("change", (e) => goSlide(+e.target.value));
    document.getElementById("deckFull").addEventListener("click", toggleFull);
    const stage = document.getElementById("deckStage");
    let tx = null, ty = null;
    stage.addEventListener("touchstart", (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      if (tx == null) return;
      const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) goSlide(deckState.cur + (dx < 0 ? 1 : -1));
      tx = null;
    });
    renderSlide();
  }
  function goSlide(n) {
    if (!deckState) return;
    const m = Math.min(Math.max(n, 1), deckState.deck.length);
    if (m === deckState.cur) return;
    deckState.cur = m;
    history.replaceState(null, "", `#/slides/${deckState.uid}/${m}`);
    renderSlide();
  }
  function renderSlide() {
    const { deck, cur } = deckState;
    const el = document.getElementById("deckSlide");
    if (!el) return;
    el.innerHTML = slideHtml(deck[cur - 1]);
    document.getElementById("deckCount").textContent = `${cur} / ${deck.length}`;
    document.getElementById("deckJump").value = String(cur);
    document.getElementById("deckProg").style.width = `${(cur / deck.length) * 100}%`;
    document.getElementById("deckPrev").disabled = cur === 1;
    document.getElementById("deckNext").disabled = cur === deck.length;
    fitSlide();
  }
  // 依視窗大小縮放投影片（保持 16:9）；內文萬一超出版面（字型與估算不同時），自動縮小字級
  function fitSlide() {
    const stage = document.getElementById("deckStage"), el = document.getElementById("deckSlide");
    if (!stage || !el) return;
    const G = window.SciSlides.GEOM;
    const cs = getComputedStyle(stage);
    const sw = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const sh = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const w = Math.max(100, Math.min(sw, (sh * G.w) / G.h));
    el.style.width = w + "px";
    el.style.height = (w * G.h) / G.w + "px";
    el.style.setProperty("--in", w / G.w + "px");
    const body = el.querySelector(".sl-body");
    if (!body) return;
    let k = 1;
    body.style.setProperty("--k", 1);
    while (body.scrollHeight > body.clientHeight + 1 && k > 0.6) {
      k -= 0.04;
      body.style.setProperty("--k", k.toFixed(2));
    }
  }
  function toggleFull() {
    const d = document.getElementById("deck");
    if (!d) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (d.requestFullscreen) d.requestFullscreen().catch(() => {});
  }
  document.addEventListener("keydown", (e) => {
    if (!deckState || !document.getElementById("deck") || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target && /^(SELECT|INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    const k = e.key;
    if (k === "ArrowRight" || k === "PageDown" || k === " " || k === "Enter") goSlide(deckState.cur + 1);
    else if (k === "ArrowLeft" || k === "PageUp" || k === "Backspace") goSlide(deckState.cur - 1);
    else if (k === "Home") goSlide(1);
    else if (k === "End") goSlide(deckState.deck.length);
    else if (k === "f" || k === "F") toggleFull();
    else if (k === "Escape" && !document.fullscreenElement) location.hash = `#/kb/${deckState.uid}`;
    else return;
    e.preventDefault();
  });
  window.addEventListener("resize", () => { if (deckState) fitSlide(); });
  document.addEventListener("fullscreenchange", () => { if (deckState) setTimeout(fitSlide, 50); });

  function viewCode(code) {
    const info = codeInfo[code];
    if (!info) return notFound();
    const s = subjectById[info.subject];
    const a = accuracyOf(info.questions);
    app.innerHTML = `
      <div class="small"><a href="#/kb">知識庫</a> ／ <a href="#/kb?s=${s.id}">${esc(s.name)}</a> ／ 學習內容</div>
      <h1>${esc(code)}</h1>
      <p>${md(info.text)}</p>
      ${info.official ? "" : `<p class="small muted">此為本站依課綱主題整理的條目代碼，非課綱官方代碼。</p>`}
      <div class="row" style="margin-bottom:12px">
        ${info.questions.length ? `<a class="btn primary" href="#/practice?codes=${encodeURIComponent(code)}">練習相關的 ${info.questions.length} 題</a>` : ""}
        <span class="muted small">${info.questions.length ? `已作答 ${a.done} 題，正確 ${a.correct} 題` : "尚無相關選擇題"}${info.mixed.length ? `；另有 ${info.mixed.length} 組混合題` : ""}</span>
      </div>
      ${info.topics.map((t) => `<div class="muted small">${esc(unitLabel(t.unit))}</div>${topicHtml(t)}`).join("") || `<div class="empty">尚無知識點。</div>`}`;
  }

  // ---------- 名詞辭庫 ----------
  // 資料：D.glossary.terms（由 tools/build_data.py 從 data/<科目>/glossary.json 產生，含自動比對的題目 q 與主題 t）
  // 關係欄位 broader／prereq／related／contrast 為之後的「概念網絡」與「解題缺陷診斷」預留。
  const GL = D.glossary || { terms: [], issues: [] };
  const termById = Object.fromEntries(ALL_TERMS.map((t) => [t.id, t]));
  const SUBJ_SHORT = { phys: "物", chem: "化", bio: "生", earth: "地", int: "跨", aphys: "選物", achem: "選化", abio: "選生" };
  const termsOfTopic = {}, termsOfQ = {};
  ALL_TERMS.forEach((t) => {
    t.topics.forEach((tp) => (termsOfTopic[tp] = termsOfTopic[tp] || []).push(t));
    t.q.forEach((qid) => (termsOfQ[qid] = termsOfQ[qid] || []).push(t));
  });
  // 反向關係：A 的 broader 是 B ⇒ B 的下位概念有 A；A 的 prereq 是 B ⇒ B 是 A 的先備
  const narrowerOf = {}, nextOf = {}, relatedOf = {}, contrastOf = {};
  const addTo = (m, k, v) => { (m[k] = m[k] || new Set()).add(v); };
  ALL_TERMS.forEach((t) => {
    (t.broader || []).forEach((b) => addTo(narrowerOf, b, t.id));
    (t.prereq || []).forEach((p) => addTo(nextOf, p, t.id));
    (t.related || []).forEach((r) => { addTo(relatedOf, t.id, r); addTo(relatedOf, r, t.id); });
    (t.contrast || []).forEach((r) => { addTo(contrastOf, t.id, r); addTo(contrastOf, r, t.id); });
  });
  const collator = (() => { try { return new Intl.Collator("zh-Hant-TW-u-co-stroke"); } catch (e) { return new Intl.Collator("zh-Hant"); } })();
  const termRef = (tp) => {
    const t = topicById[tp];
    if (!t) return "";
    const k = t.unit.topics.findIndex((x) => x.id === tp);
    return `<a class="gl-ref" href="#/kb/${t.unit.id}/${tp}" title="${esc(unitLabel(t.unit))}：${esc(t.title)}">${SUBJ_SHORT[t.unit.subject] || ""}${t.unit.order}-${k + 1}</a>`;
  };
  const termLink = (t) => `<a href="#/terms/${encodeURIComponent(t.id)}">${md(t.term)}</a>`;
  const termChips = (list) => list.map((t) => `<a class="chip term" href="#/terms/${encodeURIComponent(t.id)}" title="${esc(plain(t.def))}">${md(t.term)}</a>`).join(" ");
  const termQs = (t) => t.q.map((id) => qById[id]).filter(Boolean);
  const termMixed = (t) => t.q.map((id) => mixedById[id]).filter(Boolean);
  // 截短題幹但保留上下標：在純文字長度 n 處切斷，並去掉被切斷的標記
  function shortStem(stem, n) {
    if (plain(stem).length <= n) return md(stem);
    let raw = String(stem), cut = raw.length;
    for (let k = 1; k <= raw.length; k++) if (plain(raw.slice(0, k)).length >= n) { cut = k; break; }
    raw = raw.slice(0, cut).replace(/[_^]\{[^}]*$/, "").replace(/\*+$/, "");
    if ((raw.match(/\*\*/g) || []).length % 2) raw += "**";
    return md(raw) + "…";
  }
  function termText(t) {
    return plain([t.term, t.en, t.def, t.sym || "", t.note || "", ...(t.aliases || []), ...(t.avoid || [])].join(" ")).toLowerCase();
  }
  function termRow(t, opt) {
    return `<div class="gl-row">
      <div class="gl-head">${termLink(t)}<span class="gl-en">${esc(t.en)}</span>${t.sym ? `<span class="gl-sym">${md(t.sym)}</span>` : ""}
        ${opt && opt.subj ? subjChip(t.subject) : ""}<span class="gl-refs">${t.topics.map(termRef).join("")}</span></div>
      <div class="gl-def">${md(t.def)}</div>
    </div>`;
  }
  function glossaryToc(sid) {
    return (sid ? [subjectById[sid]] : SUBJECTS).map((s) => `
      <h2 class="subj-head" style="--sc:${s.color}">${esc(s.name)}</h2>
      ${unitsOf(s.id).map((u) => {
        const blocks = u.topics.map((tp, k) => {
          const own = (termsOfTopic[tp.id] || []).filter((t) => t.topics[0] === tp.id);
          const also = (termsOfTopic[tp.id] || []).filter((t) => t.topics[0] !== tp.id);
          if (!own.length && !also.length) return "";
          return `<div class="gl-topic"><h4><span class="muted">${u.order}-${k + 1}</span> <a href="#/kb/${u.id}/${tp.id}">${esc(tp.title)}</a></h4>
            ${own.map((t) => termRow(t)).join("")}
            ${also.length ? `<div class="small muted gl-also">另見：${also.map((t) => `${termLink(t)}${t.subject !== s.id ? `（${esc(subjectById[t.subject].name)}）` : ""}`).join("、")}</div>` : ""}</div>`;
        }).join("");
        return blocks ? `<section class="card gl-unit"><h3>第 ${u.order} 單元　${esc(u.title)}</h3>${blocks}</section>` : "";
      }).join("")}`).join("");
  }
  function glossaryIndex(sid) {
    const list = TERMS.filter((t) => !sid || t.subject === sid).slice().sort((a, b) => collator.compare(plain(a.term), plain(b.term)));
    const groups = [];
    list.forEach((t) => {
      const c = plain(t.term)[0];
      const key = /[A-Za-z]/.test(c) ? c.toUpperCase() : /[0-9]/.test(c) ? "0–9" : c;
      if (!groups.length || groups[groups.length - 1].key !== key) groups.push({ key, items: [] });
      groups[groups.length - 1].items.push(t);
    });
    return `<div class="card gl-index">${groups.map((g) => `<div class="gl-group"><div class="gl-letter">${esc(g.key)}</div>
      <div>${g.items.map((t) => `<div class="gl-ientry">${termLink(t)}${sid ? "" : ` <span class="gl-subj" style="--sc:${subjectById[t.subject].color}">${SUBJ_SHORT[t.subject]}</span>`}<span class="gl-refs">${t.topics.map(termRef).join("")}</span></div>`).join("")}</div></div>`).join("")}</div>`;
  }
  function glossaryEn(sid) {
    const list = TERMS.filter((t) => !sid || t.subject === sid).slice().sort((a, b) => a.en.localeCompare(b.en, "en", { sensitivity: "base" }));
    const groups = {};
    list.forEach((t) => { const L = /[a-z]/i.test(t.en[0]) ? t.en[0].toUpperCase() : "#"; (groups[L] = groups[L] || []).push(t); });
    const keys = Object.keys(groups).sort();
    return `<nav class="gl-az">${keys.map((k) => `<a href="#gl-${k}" data-jump="gl-${k}">${k}</a>`).join("")}</nav>
      <div class="card gl-index">${keys.map((k) => `<div class="gl-group" id="gl-${k}"><div class="gl-letter">${k}</div>
      <div>${groups[k].map((t) => `<div class="gl-ientry"><a href="#/terms/${encodeURIComponent(t.id)}">${esc(t.en)}</a> <span class="muted">${md(t.term)}</span><span class="gl-refs">${t.topics.map(termRef).join("")}</span></div>`).join("")}</div></div>`).join("")}</div>`;
  }
  function glossaryCheck(sid) {
    const issues = GL.issues.filter((i) => (sid ? i.subject === sid : inMode(i)));
    const rows = TERMS.filter((t) => (!sid || t.subject === sid) && ((t.avoid && t.avoid.length) || (t.aliases && t.aliases.length)));
    const where = (i) => i.kind === "question" ? (qById[i.id] ? `<a href="#/practice?ids=${encodeURIComponent(i.id)}">${esc(i.id)}</a>` : esc(i.id))
      : i.kind === "topic" && topicById[i.id] ? `<a href="#/kb/${topicById[i.id].unit.id}/${i.id}">${esc(topicById[i.id].title)}</a>` : esc(i.id);
    return `<div class="card">
        <p>辭庫中的「標準用詞」是題目與知識庫應使用的寫法；「可接受寫法」也算正確；「不建議寫法」（大陸用語、舊譯或錯字）出現在題庫或知識庫時，建置程式會列在下方。老師新增題目後可執行 <code>python3 tools/check_terms.py</code> 取得完整報告。</p>
        <h3>題庫與知識庫中的不建議用詞（${issues.length} 處）</h3>
        ${issues.length ? `<div class="tbl-wrap"><table class="list"><thead><tr><th>位置</th><th>出現</th><th>建議</th><th>前後文</th></tr></thead><tbody>${issues.map((i) => `<tr><td>${where(i)}<div class="small muted">${esc(i.field)}</div></td><td><mark>${esc(i.found)}</mark></td><td>${termLink(termById[i.term])}</td><td class="small">…${esc(i.context)}…</td></tr>`).join("")}</tbody></table></div>`
          : `<p class="muted">目前沒有。題庫與知識庫的用詞都與辭庫一致。</p>`}
      </div>
      <h2>用詞對照表</h2>
      <div class="card tbl-wrap"><table class="list"><thead><tr><th>標準用詞</th><th>可接受寫法</th><th>不建議寫法</th></tr></thead>
        <tbody>${rows.map((t) => `<tr><td>${termLink(t)} ${sid ? "" : subjChip(t.subject)}</td><td>${(t.aliases || []).map(md).join("、")}</td><td class="gl-avoid">${(t.avoid || []).map(esc).join("、")}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function viewTerms(params) {
    const sid = subjectById[params.s] ? params.s : "";
    const v = ["toc", "index", "en", "check"].includes(params.v) ? params.v : "toc";
    const query = (params.q || "").trim();
    const shown = TERMS.filter((t) => !sid || t.subject === sid);
    const url = (o) => { const p = { s: sid, v, ...o }; const qs = [p.s && "s=" + p.s, p.v && p.v !== "toc" && "v=" + p.v, p.q && "q=" + encodeURIComponent(p.q)].filter(Boolean).join("&"); return "#/terms" + (qs ? "?" + qs : ""); };
    let body;
    if (query) {
      const ql = query.toLowerCase();
      const hits = shown.filter((t) => termText(t).includes(ql))
        .sort((a, b) => (plain(b.term).toLowerCase() === ql) - (plain(a.term).toLowerCase() === ql) || plain(a.term).length - plain(b.term).length);
      body = `<h2>搜尋「${esc(query)}」：${hits.length} 個名詞</h2>` + (hits.length ? `<div class="card">${hits.map((t) => termRow(t, { subj: !sid })).join("")}</div>`
        : `<div class="empty">找不到相關名詞，試試其他關鍵字，或到<a href="#/kb?q=${encodeURIComponent(query)}">知識庫搜尋</a>。</div>`);
    } else {
      body = v === "index" ? glossaryIndex(sid) : v === "en" ? glossaryEn(sid) : v === "check" ? glossaryCheck(sid) : glossaryToc(sid);
    }
    const tabs = [["toc", "依單元（目錄）"], ["index", "中文索引（筆畫）"], ["en", "英文索引 A–Z"], ["check", "用詞校準"]];
    app.innerHTML = `
      <h1>名詞辭庫</h1>
      <p class="muted">${shown.length} 個專有名詞的標準寫法與定義，依科目、單元整理，像課本書末的索引。題目與知識庫的用詞以本辭庫為準；每個名詞都連到出處、相關概念與用到它的題目。索引中的「化 3-2」代表化學第 3 單元第 2 個主題。</p>
      <nav class="subj-tabs" aria-label="科目">${[{ id: "", name: "全部" }, ...SUBJECTS].map((x) =>
        `<a href="${url({ s: x.id })}" class="${x.id === sid ? "active" : ""}" ${x.color ? `style="--sc:${x.color}"` : ""}>${esc(x.name)}</a>`).join("")}</nav>
      <nav class="gl-tabs" aria-label="檢視方式">${tabs.map(([k, n]) => `<a href="${url({ v: k })}" class="${!query && v === k ? "active" : ""}">${n}${k === "check" && GL.issues.length ? `<span class="badge">${GL.issues.length}</span>` : ""}</a>`).join("")}<a href="#/map${sid ? "?s=" + sid : ""}">概念圖 ↗</a></nav>
      <div class="card"><input type="search" id="glSearch" placeholder="搜尋名詞、英文或定義（例如：莫耳、enzyme、科氏力）" value="${esc(query)}" aria-label="搜尋名詞辭庫"></div>
      ${body}`;
    app.querySelectorAll("[data-jump]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const el = document.getElementById(a.dataset.jump);
      if (el) el.scrollIntoView({ block: "start" });
    }));
    const input = document.getElementById("glSearch");
    let timer;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        history.replaceState(null, "", url({ q: input.value.trim() }));
        viewTerms({ s: sid, v, q: input.value });
        const el = document.getElementById("glSearch");
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 250);
    });
  }
  function viewTerm(id) {
    const t = termById[id];
    if (!t) return notFound();
    const s = subjectById[t.subject];
    const home = topicById[t.topics[0]];
    const codes = [...new Set(t.topics.flatMap((tp) => (topicById[tp] ? topicById[tp].codes : [])))];
    const list = (ids) => [...(ids || [])].map((x) => termById[x]).filter(Boolean);
    const rel = [
      ["上位概念", "這個名詞屬於哪一類", list(t.broader)],
      ["下位概念", "屬於這個名詞的種類", list(narrowerOf[t.id])],
      ["先備概念", "理解它之前要先懂", list(t.prereq)],
      ["延伸概念", "以它為基礎的概念", list(nextOf[t.id])],
      ["易混淆", "需要對比清楚", list(contrastOf[t.id])],
      ["相關概念", "", list(relatedOf[t.id]).filter((x) => ![...(t.broader || []), ...(narrowerOf[t.id] || []), ...(t.prereq || []), ...(nextOf[t.id] || []), ...(contrastOf[t.id] || [])].includes(x.id))],
    ].filter((r) => r[2].length);
    const qs = termQs(t), ms = termMixed(t), a = accuracyOf(qs);
    const mentioned = t.t.filter((tp) => !t.topics.includes(tp) && topicById[tp]);
    const M = masteryNow();
    let egoSet = CN.egoNodes(GRAPH, t.id, 2);
    if (egoSet.size > 28) egoSet = CN.egoNodes(GRAPH, t.id, 1);
    const ego = [...egoSet], egoFar = new Set(ego.filter((x) => x !== t.id && !GRAPH.neighbors(t.id).includes(x)));
    const diag = CN.diagnose(GRAPH, M).find((it) => it.id === t.id);
    app.innerHTML = `
      <div class="small"><a href="#/terms">名詞辭庫</a> ／ <a href="#/terms?s=${s.id}">${esc(s.name)}</a>${home ? ` ／ <a href="#/kb/${home.unit.id}">${esc(home.unit.title)}</a>` : ""}</div>
      <h1 class="gl-title">${md(t.term)} <span class="gl-en">${esc(t.en)}</span></h1>
      <div class="chips" style="margin-bottom:10px">${subjChip(t.subject)}${t.sym ? `<span class="chip">符號／單位：${md(t.sym)}</span>` : ""}${codeChips(codes)}</div>
      <div class="card gl-defcard"><div class="gl-deflabel">標準定義</div><div class="gl-defbig">${md(t.def)}</div>
        ${t.note ? `<div class="box mis" style="margin-top:10px"><strong>注意</strong>：${md(t.note)}</div>` : ""}
        ${t.aliases && t.aliases.length ? `<div class="small" style="margin-top:8px">也寫作：${t.aliases.map(md).join("、")}</div>` : ""}
        ${t.avoid && t.avoid.length ? `<div class="small gl-avoid" style="margin-top:4px">不建議寫法：${t.avoid.map(esc).join("、")}</div>` : ""}
      </div>
      <h2>出處</h2>
      <div class="card"><ul style="margin:0;padding-left:1.2em">${t.topics.filter((tp) => topicById[tp]).map((tp) => { const x = topicById[tp]; return `<li>${termRef(tp)} <a href="#/kb/${x.unit.id}/${tp}">${esc(unitLabel(x.unit))}：${esc(x.title)}</a></li>`; }).join("")}</ul>
        ${mentioned.length ? `<div class="small muted" style="margin-top:6px">也出現在：${mentioned.map((tp) => `<a href="#/kb/${topicById[tp].unit.id}/${tp}">${esc(topicById[tp].title)}</a>`).join("、")}</div>` : ""}</div>
      ${rel.length ? `<h2>概念關係</h2><div class="card gl-rel">${rel.map(([n, hint, xs]) => `<div class="gl-relrow"><div class="gl-reln">${n}${hint ? `<div class="small muted">${hint}</div>` : ""}</div><div class="chips">${termChips(xs)}</div></div>`).join("")}
        ${ego.length > 1 ? `<div class="cmap-mini">${conceptSvg(ego, { width: 900, height: 380, center: t.id, color: "m", M, faded: egoFar })}</div>
        <div class="row small"><span class="muted">顏色為你的掌握度；點名詞看關係。</span><span class="spacer"></span><a href="#/map?f=${encodeURIComponent(t.id)}&c=m">開啟完整概念圖 →</a></div>` : ""}</div>` : ""}
      ${diag ? `<h2>我的掌握度</h2>${diagCard(diag, M)}` : M[t.id].done ? `<h2>我的掌握度</h2><div class="card">${lvChip(M[t.id])} <span class="small muted">做過 ${M[t.id].done} 題。</span></div>` : ""}
      <h2>用到這個名詞的題目</h2>
      <div class="card">
        <div class="row"><span class="muted small">${qs.length ? `選擇題 ${qs.length} 題，已作答 ${a.done} 題${a.done ? `，正確 ${a.correct} 題` : ""}` : "尚無選擇題"}${ms.length ? `；混合題 ${ms.length} 組` : ""}（依題幹、選項自動比對）</span><span class="spacer"></span>
          ${qs.length ? `<a class="btn sm primary" href="#/practice?terms=${encodeURIComponent(t.id)}">練習這 ${qs.length} 題</a>` : ""}</div>
        ${qs.length ? `<ul class="small gl-qlist">${qs.slice(0, 30).map((q) => { const st = store.attempts[q.id]; return `<li>${subjChip(q.subject)} ${levelChip(q.level)} ${shortStem(q.stem, 70)} <span class="muted">${esc(q.id)}${st ? (st.last === 1 ? "・✓" : "・✗") : ""}</span></li>`; }).join("")}${qs.length > 30 ? `<li class="muted">…另有 ${qs.length - 30} 題</li>` : ""}</ul>` : ""}
        ${ms.length ? `<div class="small" style="margin-top:6px">混合題：${ms.map((m) => `${esc(m.title || m.id)}（<a href="${m.mockId ? `#/exam/mock/${encodeURIComponent(m.mockId)}` : `#/exam/${m.unitId}/${encodeURIComponent(m.bankKey)}`}">${esc(m.mockId ? mocks.find((x) => x.id === m.mockId).name : m.bankName + "卷")}</a>）`).join("、")}</div>` : ""}
      </div>`;
    const svg = app.querySelector(".cmap");
    if (svg) bindConceptSvg(svg, (id) => { if (id && id !== t.id) location.hash = `#/terms/${encodeURIComponent(id)}`; });
  }

  // ---------- 知識面（概念圖）與缺陷診斷：計算見 assets/concepts.js ----------
  const CN = window.SciConcepts;
  const GRAPH = CN.buildGraph(ALL_TERMS);
  const LV_NAME = Object.fromEntries(CN.LEVELS.map((l) => [l.key, l.name]));
  const EDGE_NAME = { prereq: "先備 → 延伸", broader: "下位 → 上位", contrast: "易混淆", related: "相關" };
  const masteryNow = () => CN.mastery(ALL_TERMS, store.attempts);
  const pctStr = (x) => (x === null || x === undefined ? "—" : Math.round(x * 100) + "%");
  const lvChip = (m) => `<span class="lv-badge lv-${m.level}">${LV_NAME[m.level]}${m.done ? " " + pctStr(m.score) : ""}</span>`;
  const primaryUnit = (t) => (topicById[t.topics[0]] ? topicById[t.topics[0]].unit : null);

  // 畫一張概念圖（SVG）。ids：節點；opt：{ width, height, center, color: "m"|"s", M, faded:Set, groups }
  function conceptSvg(ids, opt) {
    const W = opt.width || 1000, H = opt.height || 680;
    const set = new Set(ids);
    const edges = GRAPH.edges.filter((e) => set.has(e.from) && set.has(e.to));
    const dense = ids.length > 80;
    const P = CN.layout(ids, edges, { width: W, height: H, center: opt.center, groups: opt.groups, groupCount: opt.groupCount, iterations: ids.length > 250 ? 160 : 300, spread: dense ? 1.05 : 0.75 });
    const r = (t) => 5 + Math.min(9, Math.sqrt(t.q.length) * 1.6);
    const fill = (t) => opt.color === "m" ? `var(--m-${opt.M[t.id].level})` : subjectById[t.subject].color;
    const line = (e) => {
      // 先備與上位畫成箭頭：由基礎指向延伸（prereq：B → A），由下位指向上位
      const [a, b] = e.type === "prereq" ? [e.to, e.from] : [e.from, e.to];
      const p = P[a], q = P[b], tq = termById[b];
      const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, rr = r(tq) + 3;
      const x2 = q.x - (dx / d) * rr, y2 = q.y - (dy / d) * rr;
      const arrow = e.type === "prereq" || e.type === "broader";
      return `<line class="ce ce-${e.type}" data-a="${a}" data-b="${b}" x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"${arrow ? ` marker-end="url(#ar-${e.type})"` : ""}/>`;
    };
    const node = (id) => {
      const t = termById[id], p = P[id];
      const cls = ["cn", opt.faded && opt.faded.has(id) ? "faded" : "", id === opt.center ? "center" : "", t.q.length >= 6 || GRAPH.neighbors(id).length >= 6 ? "hub" : ""].join(" ");
      const tip = `${plain(t.term)}：${plain(t.def)}${opt.M ? `（${LV_NAME[opt.M[id].level]}${opt.M[id].done ? " " + pctStr(opt.M[id].score) : ""}）` : ""}`;
      return `<g class="${cls}" data-id="${id}" transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})" tabindex="0" role="button" aria-label="${esc(plain(t.term))}">
        <title>${esc(tip)}</title><circle r="${r(t).toFixed(1)}" style="fill:${fill(t)}"/><text y="${(r(t) + 12).toFixed(1)}">${esc(plain(t.term))}</text></g>`;
    };
    return `<svg class="cmap${dense ? " dense" : ""}" viewBox="0 0 ${W} ${H}" data-w="${W}" data-h="${H}" preserveAspectRatio="xMidYMid meet">
      <defs>${["prereq", "broader"].map((k) => `<marker id="ar-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="ar-${k}"/></marker>`).join("")}</defs>
      <g class="cmap-vp">${edges.map(line).join("")}${ids.map(node).join("")}</g></svg>`;
  }
  // 互動：滾輪縮放、拖曳平移、點節點選取（onSelect）
  function bindConceptSvg(svg, onSelect) {
    if (!svg) return;
    const W = +svg.dataset.w, H = +svg.dataset.h;
    let vb = { x: 0, y: 0, w: W, h: H };
    const apply = () => svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    svg.addEventListener("wheel", (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const mx = vb.x + ((e.clientX - rect.left) / rect.width) * vb.w, my = vb.y + ((e.clientY - rect.top) / rect.height) * vb.h;
      const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      const nw = Math.min(W * 2, Math.max(W / 8, vb.w * k)), nh = nw * (H / W);
      vb = { x: mx - (mx - vb.x) * (nw / vb.w), y: my - (my - vb.y) * (nh / vb.h), w: nw, h: nh };
      svg.classList.toggle("zoomed", vb.w < W * 0.6);
      apply();
    }, { passive: false });
    let drag = null, moved = false;
    svg.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, vb: { ...vb } }; moved = false; });
    window.addEventListener("pointerup", () => (drag = null), { once: false });
    svg.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const rect = svg.getBoundingClientRect();
      const dx = ((e.clientX - drag.x) / rect.width) * vb.w, dy = ((e.clientY - drag.y) / rect.height) * vb.h;
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4) moved = true;
      if (moved) { vb = { ...vb, x: drag.vb.x - dx, y: drag.vb.y - dy }; apply(); }
    });
    const select = (g) => {
      const id = g.dataset.id;
      const nb = new Set([id, ...GRAPH.neighbors(id)]);
      svg.classList.add("has-sel");
      svg.querySelectorAll(".cn").forEach((n) => { n.classList.toggle("sel", n.dataset.id === id); n.classList.toggle("nb", nb.has(n.dataset.id)); });
      svg.querySelectorAll(".ce").forEach((l) => l.classList.toggle("nb", l.dataset.a === id || l.dataset.b === id));
      if (onSelect) onSelect(id);
    };
    svg.addEventListener("click", (e) => {
      if (moved) return;
      const g = e.target.closest(".cn");
      if (g) select(g);
      else { svg.classList.remove("has-sel"); svg.querySelectorAll(".sel,.nb").forEach((x) => x.classList.remove("sel", "nb")); if (onSelect) onSelect(null); }
    });
    svg.addEventListener("keydown", (e) => { const g = e.target.closest && e.target.closest(".cn"); if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select(g); } });
    return { select: (id) => { const g = svg.querySelector(`.cn[data-id="${CSS.escape(id)}"]`); if (g) select(g); } };
  }
  const mapLegend = (color) => `<div class="cmap-legend small">
      ${color === "m" ? CN.LEVELS.map((l) => `<span><i class="dot" style="background:var(--m-${l.key})"></i>${l.name}</span>`).join("")
        : SUBJECTS.map((s) => `<span><i class="dot" style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}
      <span class="sep"></span>${["prereq", "broader", "contrast", "related"].map((k) => `<span><svg width="30" height="10"><line class="ce ce-${k}" x1="2" y1="5" x2="28" y2="5"/></svg>${EDGE_NAME[k]}</span>`).join("")}
      <span class="muted">節點越大＝題目越多；滾輪縮放、拖曳移動、點名詞看關係；名詞多時只顯示主要名詞的名稱，放大後顯示全部</span></div>`;
  function mapInfoHtml(id, M) {
    if (!id) return `<div class="muted small">點圖上的名詞，可以看到定義、掌握度與相連的概念。</div>`;
    const t = termById[id], m = M[id];
    const group = (type, dir) => GRAPH.edges.filter((e) => e.type === type && (dir === "out" ? e.from === id : e.to === id)).map((e) => termById[dir === "out" ? e.to : e.from]);
    const sym = (type) => GRAPH.edges.filter((e) => e.type === type && (e.from === id || e.to === id)).map((e) => termById[e.from === id ? e.to : e.from]);
    const rows = [["先備概念", group("prereq", "out")], ["延伸概念", group("prereq", "in")], ["上位概念", group("broader", "out")], ["下位概念", group("broader", "in")], ["易混淆", sym("contrast")], ["相關", sym("related")]].filter((r) => r[1].length);
    return `<div class="row"><strong style="font-size:1.1rem">${md(t.term)}</strong><span class="gl-en">${esc(t.en)}</span>${subjChip(t.subject)}${lvChip(m)}</div>
      <div style="margin:6px 0">${md(t.def)}</div>
      ${rows.map(([n, xs]) => `<div class="small"><span class="muted">${n}：</span>${xs.map((x) => `<a href="#" data-pick="${x.id}">${md(x.term)}</a>`).join("、")}</div>`).join("")}
      <div class="row" style="margin-top:8px"><a class="btn sm" href="#/terms/${encodeURIComponent(id)}">名詞頁</a>
        <a class="btn sm" href="#/map?f=${encodeURIComponent(id)}${m.done || true ? "&c=" + (mapState.color || "s") : ""}">以它為中心</a>
        ${t.q.length ? `<a class="btn sm primary" href="#/practice?terms=${encodeURIComponent(id)}">練習 ${t.q.length} 題</a>` : ""}
        <span class="muted small">${m.done ? `做過 ${m.done}/${m.total} 題` : t.q.length ? `${t.q.length} 題，尚未作答` : "尚無題目"}</span></div>`;
  }
  const mapState = {};
  function viewMap(params) {
    const color = params.c === "m" ? "m" : "s";
    mapState.color = color;
    const M = masteryNow();
    const focus = termById[params.f] ? params.f : "";
    const sid = subjectById[params.s] ? params.s : focus ? "" : MODE === "ast" ? "achem" : "chem";
    const uid = unitById[params.u] && (!sid || unitById[params.u].subject === sid) ? params.u : "";
    let ids, faded = new Set(), groups = null, groupCount = 0, title;
    if (focus) {
      let hops = 2, set = CN.egoNodes(GRAPH, focus, hops);
      if (set.size > 70) set = CN.egoNodes(GRAPH, focus, (hops = 1));
      ids = [...set];
      ids.forEach((id) => { if (!GRAPH.neighbors(focus).includes(id) && id !== focus) faded.add(id); });
      title = `以「${plain(termById[focus].term)}」為中心（${hops} 步以內，${ids.length} 個名詞）`;
    } else if (uid) {
      const own = TERMS.filter((t) => t.topics[0] && topicById[t.topics[0]] && topicById[t.topics[0]].unit.id === uid).map((t) => t.id);
      const set = new Set(own);
      own.forEach((id) => GRAPH.neighbors(id).forEach((n) => { if (!set.has(n)) { set.add(n); faded.add(n); } }));
      ids = [...set];
      title = `${unitLabel(unitById[uid])}：${own.length} 個名詞，另有 ${faded.size} 個相連的其他單元名詞（淡色）`;
    } else {
      ids = TERMS.filter((t) => !sid || t.subject === sid).map((t) => t.id);
      const us = sid ? unitsOf(sid) : units;
      const gi = Object.fromEntries(us.map((u, i) => [u.id, i]));
      groups = {};
      ids.forEach((id) => { const u = primaryUnit(termById[id]); if (u && gi[u.id] !== undefined) groups[id] = gi[u.id]; });
      groupCount = us.length;
      title = `${sid ? subjectById[sid].name : "全部科目"}：${ids.length} 個名詞`;
    }
    const url = (o) => { const p = { s: sid, u: uid, f: focus, c: color, ...o }; return "#/map?" + ["s", "u", "f", "c"].filter((k) => p[k]).map((k) => `${k}=${encodeURIComponent(p[k])}`).join("&"); };
    const big = ids.length > 120;
    app.innerHTML = `
      <h1>概念圖</h1>
      <p class="muted">名詞辭庫中的概念與它們的關係：先備、上位／下位、易混淆、相關。切換成「依掌握度著色」可以看出哪一塊觀念還不熟。</p>
      <nav class="subj-tabs" aria-label="科目">${[{ id: "", name: "全部" }, ...SUBJECTS].map((x) =>
        `<a href="${url({ s: x.id, u: "", f: "" })}" class="${!focus && x.id === sid ? "active" : ""}" ${x.color ? `style="--sc:${x.color}"` : ""}>${esc(x.name)}</a>`).join("")}</nav>
      <div class="row cmap-tools">
        ${sid && !focus ? `<select id="mapUnit" aria-label="單元"><option value="">整科</option>${unitsOf(sid).map((u) => `<option value="${u.id}" ${u.id === uid ? "selected" : ""}>第 ${u.order} 單元 ${esc(u.title)}</option>`).join("")}</select>` : ""}
        <span class="gl-tabs" style="border:0;margin:0"><a href="${url({ c: "s" })}" class="${color === "s" ? "active" : ""}">依科目著色</a><a href="${url({ c: "m" })}" class="${color === "m" ? "active" : ""}">依掌握度著色</a></span>
        <input type="search" id="mapFind" list="mapTerms" placeholder="找名詞…" aria-label="在圖中找名詞" style="max-width:220px">
        <datalist id="mapTerms">${ids.map((id) => `<option value="${esc(plain(termById[id].term))}">`).join("")}</datalist>
        ${focus ? `<a class="btn sm" href="${url({ f: "", s: termById[focus].subject })}">回到整科</a>` : ""}
      </div>
      <div class="small muted" style="margin:4px 0">${esc(title)}${big ? "。名詞很多時，建議選一個單元或點名詞「以它為中心」。" : ""}</div>
      ${mapLegend(color)}
      <div class="card cmap-wrap ${big ? "big" : ""}">${conceptSvg(ids, { width: big ? 1400 : 1000, height: big ? 1000 : 680, center: focus, color, M, faded, groups, groupCount })}</div>
      <div class="card" id="mapInfo">${mapInfoHtml(focus || null, M)}</div>`;
    const info = document.getElementById("mapInfo");
    const ctl = bindConceptSvg(app.querySelector(".cmap"), (id) => { info.innerHTML = mapInfoHtml(id, M); });
    info.addEventListener("click", (e) => { const a = e.target.closest("[data-pick]"); if (a) { e.preventDefault(); ctl.select(a.dataset.pick); } });
    if (focus) ctl.select(focus);
    const us = document.getElementById("mapUnit");
    if (us) us.addEventListener("change", () => (location.hash = url({ u: us.value })));
    const find = document.getElementById("mapFind");
    find.addEventListener("change", () => {
      const t = ids.map((id) => termById[id]).find((x) => plain(x.term) === find.value.trim());
      if (t) ctl.select(t.id);
    });
  }

  // ---------- 弱點診斷 ----------
  function diagCard(it, M) {
    const t = termById[it.id];
    const chip = (x) => `<a class="chip term" href="#/terms/${encodeURIComponent(x.id)}" title="${esc(plain(termById[x.id].def))}">${md(termById[x.id].term)} <span class="lv-${M[x.id].level}-txt">${M[x.id].done ? pctStr(M[x.id].score) : "未作答"}</span></a>`;
    const via = (r) => (r.via.length ? `<span class="muted small">（經由 ${r.via.map((v) => plain(termById[v].term)).join(" → ")}）</span>` : "");
    const rootIds = it.roots.map((r) => r.id).concat(it.untested.map((r) => r.id)).filter((id) => termById[id].q.length);
    let verdict;
    if (it.roots.length) verdict = `先備觀念也不熟：問題可能不在「${plain(t.term)}」本身，而是更基礎的觀念。建議<strong>先補先備，再回來練</strong>。`;
    else if (it.untested.length) verdict = `先備觀念還沒做過題目，無法確定是不是基礎沒打好。建議先做先備觀念的題目確認。`;
    else if (it.solid.length) verdict = `先備觀念都已掌握，問題在「${plain(t.term)}」本身：重讀定義與常見迷思，再練相關題目。`;
    else verdict = `重讀定義與知識庫中的常見迷思，再練相關題目。`;
    return `<div class="card diag-card">
      <div class="row"><a href="#/terms/${encodeURIComponent(t.id)}" class="diag-term">${md(t.term)}</a>${subjChip(t.subject)}${lvChip(M[t.id])}
        <span class="muted small">做過 ${it.done} 題、沒有全對 ${it.wrong.length} 題${it.impact ? `・有 ${it.impact} 個概念以它為基礎` : ""}${it.rootOf ? `・是另外 ${it.rootOf} 個弱點的先備` : ""}</span></div>
      <div class="bar"><span style="width:${Math.round(it.score * 100)}%;background:var(--m-${M[t.id].level})"></span></div>
      <div class="small">${verdict}</div>
      ${it.roots.length ? `<div class="diag-row"><span class="diag-lbl">根本缺口</span><div>${it.roots.map((r) => chip(r) + via(r)).join(" ")}</div></div>` : ""}
      ${it.untested.length ? `<div class="diag-row"><span class="diag-lbl">未檢驗的先備</span><div class="chips">${it.untested.map(chip).join("")}</div></div>` : ""}
      ${it.solid.length && !it.roots.length ? `<div class="diag-row"><span class="diag-lbl">已掌握的先備</span><div class="chips">${it.solid.map(chip).join("")}</div></div>` : ""}
      ${it.confusions.length ? `<div class="diag-row"><span class="diag-lbl">可能混淆</span><div>${it.confusions.map((c) => chip({ id: c })).join(" ")} <span class="small muted">易混淆的概念也答不好，建議對照兩者的定義。</span></div></div>` : ""}
      <div class="row" style="margin-top:8px">
        ${rootIds.length ? `<a class="btn sm primary" href="#/practice?terms=${rootIds.map(encodeURIComponent).join(",")}">先練先備觀念</a>` : ""}
        <a class="btn sm ${rootIds.length ? "" : "primary"}" href="#/practice?terms=${encodeURIComponent(t.id)}">練「${esc(plain(t.term))}」</a>
        ${it.confusions.length ? `<a class="btn sm" href="#/practice?terms=${[t.id, ...it.confusions].map(encodeURIComponent).join(",")}">混合練習對照</a>` : ""}
        <a class="btn sm" href="#/map?f=${encodeURIComponent(t.id)}&c=m">概念圖</a>
        ${topicById[t.topics[0]] ? `<a class="btn sm" href="#/kb/${topicById[t.topics[0]].unit.id}/${t.topics[0]}">讀知識庫</a>` : ""}
      </div></div>`;
  }
  function viewDiagnose(params) {
    const sid = subjectById[params.s] ? params.s : "";
    const M = masteryNow();
    const inSub = (id) => (sid ? termById[id].subject === sid : inMode(termById[id]));
    const items = CN.diagnose(GRAPH, M).filter((it) => inSub(it.id));
    const practiced = TERMS.filter((t) => inSub(t.id) && M[t.id].done);
    const count = (k) => TERMS.filter((t) => inSub(t.id) && M[t.id].level === k).length;
    const totalTerms = TERMS.filter((t) => inSub(t.id) && t.q.length).length;
    const plan = CN.studyPlan(items, 5).filter((p) => termById[p.id].q.length);
    const byUnit = (sid ? unitsOf(sid) : units).map((u) => {
      const ts = TERMS.filter((t) => primaryUnit(t) === u && M[t.id].done);
      const avg = ts.length ? ts.reduce((a, t) => a + M[t.id].score, 0) / ts.length : null;
      return { u, n: ts.length, avg, weak: ts.filter((t) => M[t.id].level === "weak").length };
    }).filter((x) => x.n);
    const tabs = `<nav class="subj-tabs" aria-label="科目">${[{ id: "", name: "全部" }, ...SUBJECTS].map((x) =>
      `<a href="#/diagnose${x.id ? "?s=" + x.id : ""}" class="${x.id === sid ? "active" : ""}" ${x.color ? `style="--sc:${x.color}"` : ""}>${esc(x.name)}</a>`).join("")}</nav>`;
    const head = `<h1>弱點診斷</h1>
      <p class="muted">把你做過的題目對應到名詞辭庫，算出每個名詞的掌握度；答不好的名詞，再沿著「先備概念」往回找，判斷是本身沒弄懂、基礎沒打好，還是和相似概念搞混。題目越多，診斷越準。</p>${tabs}`;
    if (!practiced.length) {
      app.innerHTML = head + `<div class="empty card">還沒有作答紀錄。先去<a href="#/practice">刷題</a>或做一份<a href="#/exam">模擬試題</a>，回來就能看到診斷。</div>`;
      return;
    }
    app.innerHTML = head + `
      <div class="stat-row">
        <div class="stat"><div class="num">${practiced.length}<span class="small muted"> / ${totalTerms}</span></div><div class="lbl">做過題目的名詞</div></div>
        <div class="stat"><div class="num" style="color:var(--m-weak)">${count("weak")}</div><div class="lbl">待加強（＜60%）</div></div>
        <div class="stat"><div class="num" style="color:var(--m-fair)">${count("fair")}</div><div class="lbl">尚可（60～85%）</div></div>
        <div class="stat"><div class="num" style="color:var(--m-good)">${count("good")}</div><div class="lbl">熟練（≥85%）</div></div>
      </div>
      <div class="row" style="margin-bottom:10px"><a class="btn" href="#/map?${sid ? "s=" + sid + "&" : ""}c=m">在概念圖上看掌握度</a>
        ${plan.length ? `<a class="btn primary" href="#/practice?terms=${plan.map((p) => encodeURIComponent(p.id)).join(",")}">依建議順序練習</a>` : ""}</div>
      ${plan.length ? `<h2>建議練習順序</h2><div class="card"><ol class="diag-plan">${plan.map((p) => `<li>${termLink(termById[p.id])} ${lvChip(M[p.id])}
        <span class="small muted">${p.why.type === "root" ? `「${esc(plain(termById[p.why.of].term))}」的先備觀念` : "本身待加強"}</span></li>`).join("")}</ol>
        <div class="small muted">先補最基礎的觀念，再練以它為基礎的名詞。</div></div>` : ""}
      <h2>優先補強（${items.length}）</h2>
      ${items.length ? items.slice(0, 12).map((it) => diagCard(it, M)).join("") + (items.length > 12 ? `<details class="card"><summary>其他 ${items.length - 12} 個待加強名詞</summary>${items.slice(12).map((it) => diagCard(it, M)).join("")}</details>` : "")
        : `<div class="empty card">目前沒有待加強的名詞，做得很好！可以挑「尚可」的名詞再練，或嘗試難卷。</div>`}
      <h2>各單元掌握度</h2>
      <div class="card">${byUnit.map((x) => `<div class="hbar"><span>${esc(unitLabel(x.u))}</span>
        <div class="bar" style="margin:0"><span style="width:${Math.round(x.avg * 100)}%;background:var(--m-${CN.levelOf(x.avg)})"></span></div>
        <span class="small">${pctStr(x.avg)}${x.weak ? `・<a href="#/map?u=${x.u.id}&s=${x.u.subject}&c=m">${x.weak} 弱</a>` : ""}</span></div>`).join("")}
        <div class="small muted">各單元做過題目的名詞的平均掌握度。</div></div>`;
  }
  // 練習結果頁：本次答錯題目相關的名詞診斷（最多 3 個）
  function sessionDiagHtml(wrongIds) {
    if (!wrongIds.length) return "";
    const M = masteryNow();
    const touched = new Set(wrongIds.flatMap((id) => (termsOfQ[id] || []).map((t) => t.id)));
    const items = CN.diagnose(GRAPH, M).filter((it) => touched.has(it.id)).slice(0, 3);
    if (!items.length) return "";
    return `<h3 style="margin-top:14px">名詞診斷</h3><ul class="small">${items.map((it) => {
      const t = termById[it.id];
      const why = it.roots.length ? `先備觀念「${it.roots.map((r) => plain(termById[r.id].term)).join("、")}」也不熟，建議先補` :
        it.confusions.length ? `可能和「${it.confusions.map((c) => plain(termById[c].term)).join("、")}」搞混` :
        it.untested.length ? `先備觀念「${it.untested.filter((r) => r.depth === 1).concat(it.untested).filter((r, i, a) => a.indexOf(r) === i).slice(0, 3).map((r) => plain(termById[r.id].term)).join("、")}」還沒做過題目，建議先確認` : "先備觀念已掌握，重讀定義後再練";
      return `<li>${termLink(t)} ${lvChip(M[t.id])}：${esc(why)}</li>`;
    }).join("")}</ul><a class="small" href="#/diagnose">看完整弱點診斷 →</a>`;
  }

  // ---------- 刷題 ----------
  function parseQuery(qs) {
    const out = {};
    (qs || "").split("&").filter(Boolean).forEach((kv) => {
      const [k, v] = kv.split("=");
      out[decodeURIComponent(k)] = decodeURIComponent(v || "");
    });
    return out;
  }
  function viewPracticeSetup(params) {
    if (params.terms) {
      const ts = params.terms.split(",").map((x) => termById[x]).filter(Boolean);
      const pool = [...new Set(ts.flatMap(termQs))];
      return startPractice(pool, `名詞 ${ts.map((t) => plain(t.term)).join("、")}`, { shuffle: true, replace: true });
    }
    if (params.ids) {
      const pool = params.ids.split(",").map((x) => qById[x]).filter(Boolean);
      return startPractice(pool, "指定題目", { shuffle: false, replace: true });
    }
    const codes = params.codes ? params.codes.split(",") : null;
    if (codes) {
      const pool = questions.filter((q) => q.codes.some((c) => codes.includes(c)));
      return startPractice(pool, `學習內容 ${codes.join("、")}`, { shuffle: true, replace: true });
    }
    const unitsWithQ = units.filter((u) => questions.some((q) => q.unitId === u.id));
    if (!unitsWithQ.length) {
      app.innerHTML = `<h1>刷題練習</h1><div class="empty card">題庫建置中，請先閱讀<a href="#/kb">知識庫</a>。</div>`;
      return;
    }
    const isOn = (u) => (params.unit ? u.id === params.unit : params.s ? u.subject === params.s : true);
    app.innerHTML = `
      <h1>刷題練習</h1>
      <p class="muted">一次一題，作答後立即顯示答案與詳解。多選題依大考中心規則計分：錯 1 個選項得 60%，錯 2 個得 20%。</p>
      <form class="card" id="pf">
        <fieldset><legend>單元</legend>
          ${subjectsWithQ.map((s) => `<div class="unit-group">
            <div class="row"><strong class="subj-name" style="--sc:${s.color}">${esc(s.name)}</strong>
              <button type="button" class="btn sm" data-subj="${s.id}" data-on="1">全選</button><button type="button" class="btn sm" data-subj="${s.id}" data-on="0">清除</button></div>
            ${unitsWithQ.filter((u) => u.subject === s.id).map((u) => `<label class="check"><input type="checkbox" name="unit" value="${u.id}" data-s="${s.id}" ${isOn(u) ? "checked" : ""}> ${esc(u.title)}
              <span class="muted small">（${questions.filter((q) => q.unitId === u.id).length}）</span></label>`).join("")}
          </div>`).join("")}
          <div style="margin-top:6px"><button type="button" class="btn sm" data-all="1">全部科目全選</button> <button type="button" class="btn sm" data-all="0">全部清除</button></div>
        </fieldset>
        <fieldset><legend>難度</legend>
          ${LEVELS.map((l) => `<label class="check"><input type="checkbox" name="level" value="${l}" checked> ${l}</label>`).join("")}
        </fieldset>
        <fieldset><legend>題型</legend>
          <label class="check"><input type="checkbox" name="type" value="單選" checked> 單選</label>
          <label class="check"><input type="checkbox" name="type" value="多選" checked> 多選</label>
        </fieldset>
        <fieldset><legend>範圍</legend>
          <label class="check"><input type="radio" name="scope" value="all" checked> 全部題目</label>
          <label class="check"><input type="radio" name="scope" value="new"> 只做沒做過的</label>
          <label class="check"><input type="radio" name="scope" value="wrong"> 只做錯題本</label>
        </fieldset>
        <fieldset><legend>題數與順序</legend>
          <select name="count" aria-label="題數"><option value="10">10 題</option><option value="20" selected>20 題</option><option value="40">40 題</option><option value="0">全部</option></select>
          <label class="check"><input type="checkbox" name="shuffle" checked> 隨機出題</label>
        </fieldset>
        <div class="row"><button class="btn primary" type="submit">開始練習</button><span class="muted small" id="poolInfo"></span></div>
      </form>`;
    const form = document.getElementById("pf");
    const pick = () => {
      const fd = new FormData(form);
      const us = fd.getAll("unit"), ls = fd.getAll("level"), ts = fd.getAll("type"), scope = fd.get("scope");
      return questions.filter((q) => us.includes(q.unitId) && ls.includes(q.level) && ts.includes(q.type) &&
        (scope === "all" || (scope === "new" && !store.attempts[q.id]) || (scope === "wrong" && store.wrong[q.id])));
    };
    const info = () => { document.getElementById("poolInfo").textContent = `符合條件：${pick().length} 題`; };
    form.addEventListener("change", info);
    form.addEventListener("click", (e) => {
      const t = e.target;
      if (t.dataset.subj) form.querySelectorAll(`input[name="unit"][data-s="${t.dataset.subj}"]`).forEach((i) => (i.checked = t.dataset.on === "1"));
      else if (t.dataset.all) form.querySelectorAll('input[name="unit"]').forEach((i) => (i.checked = t.dataset.all === "1"));
      else return;
      info();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const pool = pick();
      if (!pool.length) { info(); return; }
      startPractice(pool, "自選練習", { shuffle: !!fd.get("shuffle"), count: +fd.get("count") });
    });
    info();
  }
  function startPractice(pool, title, opt) {
    let ids = pool.map((q) => q.id);
    if (opt.shuffle) ids = shuffle(ids);
    if (opt.count) ids = ids.slice(0, opt.count);
    if (!ids.length) {
      app.innerHTML = `<h1>刷題練習</h1><div class="empty card">沒有符合條件的題目。<a href="#/practice">回到設定</a></div>`;
      return;
    }
    sessionSet("practice", { title, ids, i: 0, answers: {}, scores: {} });
    if (location.hash === "#/practice/run") viewPracticeRun();
    else if (opt.replace) location.replace("#/practice/run");
    else location.hash = "#/practice/run";
  }
  function viewPracticeRun() {
    const s = sessionGet("practice");
    if (!s) { location.hash = "#/practice"; return; }
    if (s.i >= s.ids.length) return practiceSummary(s);
    const q = qById[s.ids[s.i]];
    if (!q) { s.i++; sessionSet("practice", s); return viewPracticeRun(); }
    const done = s.scores[q.id] !== undefined;
    const picked = new Set(s.answers[q.id] || []);
    const answered = Object.keys(s.scores).length;
    const got = Object.values(s.scores).reduce((a, b) => a + b, 0);
    app.innerHTML = `
      <div class="row small"><a href="#/practice">← 練習設定</a><span class="spacer"></span><span class="muted">${esc(s.title)}・第 ${s.i + 1} / ${s.ids.length} 題・得分率 ${answered ? pct(got, answered) : 0}%</span></div>
      <div class="bar" role="progressbar" aria-valuenow="${s.i}" aria-valuemax="${s.ids.length}"><span style="width:${pct(s.i, s.ids.length)}%"></span></div>
      ${hlBar()}
      <article class="card">${questionHtml(q, picked, done ? q.answer : null, { num: s.i + 1, interactive: !done })}
        ${done ? resultHtml(q, s.scores[q.id]) : ""}
        <div class="row" style="margin-top:14px">
          ${s.i > 0 ? `<button class="btn" id="prev">上一題</button>` : ""}
          <span class="spacer"></span>
          <button class="btn ${store.star[q.id] ? "primary" : ""}" id="star" title="收藏到錯題本，方便日後複習">${store.star[q.id] ? "★ 已收藏" : "☆ 收藏"}</button>
          ${done ? `<button class="btn primary" id="next">${s.i + 1 < s.ids.length ? "下一題" : "看結果"}</button>` : `<button class="btn primary" id="submit" ${picked.size ? "" : "disabled"}>送出答案</button>`}
        </div>
      </article>`;
    bindOptions(q, picked, !done, () => {
      s.answers[q.id] = [...picked].sort();
      sessionSet("practice", s);
      const btn = document.getElementById("submit");
      if (btn) btn.disabled = !picked.size;
    });
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener("click", fn); };
    on("submit", () => {
      const r = grade(q, [...picked]);
      s.scores[q.id] = r;
      sessionSet("practice", s);
      recordAttempt(q, r);
      viewPracticeRun();
    });
    on("next", () => { s.i++; sessionSet("practice", s); viewPracticeRun(); window.scrollTo(0, 0); });
    on("prev", () => { s.i--; sessionSet("practice", s); viewPracticeRun(); });
    on("star", () => { if (store.star[q.id]) delete store.star[q.id]; else store.star[q.id] = Date.now(); save(); viewPracticeRun(); });
  }
  // 題組情境：第一次出現時完整顯示；同一份試卷後面的題目只顯示「見第 n 題」並可展開再看一次
  function groupHtml(q, o) {
    const g = q.ctx;
    if (!g || o.noCtx) return "";
    const body = `<p>${stemHtml(g.intro)}</p>${qImage(g)}${tables(g)}${tipsHtml(g, o.hideInsights)}`;
    if (o.groupRef) return `<details class="q-group ref"><summary>題組「${md(g.title)}」：情境與第 ${o.groupRef} 題相同（點此再看一次）</summary>${body}</details>`;
    return `<div class="q-group"><div class="q-group-title">題組｜${md(g.title.replace("混合題：", ""))}</div>${body}</div>`;
  }
  // 清單中顯示的題目摘要：題組題的題幹常只寫「依上文」，前面加上題組名稱
  const qSummary = (q, n) => (q.ctx ? `［${plain(q.ctx.title).replace("混合題：", "")}］` : "") + plain(q.stem).slice(0, n);
  function questionHtml(q, picked, reveal, o) {
    const pickedSet = picked instanceof Set ? picked : new Set(picked || []);
    return `${groupHtml(q, o)}<div class="q-head">
        ${subjChip(q.subject)}<span class="chip">${q.type}</span>${q.paper ? `<span class="chip">${esc(q.paperName)}</span>` : `${levelChip(q.level)}<span class="chip">${esc(unitById[q.unitId] ? unitById[q.unitId].title : q.unitId)}</span>`}
        ${codeChips(q.codes)}<span class="muted small">${esc(q.id)}</span>
      </div>
      <div class="q-stem">${o.num ? `<span class="q-num">${o.num}.</span>` : ""}${stemHtml(q.stem)}${o.pts ? `<span class="muted">（${o.pts} 分）</span>` : ""}</div>
      ${qImage(q)}${tables(q)}${tipsHtml(q, o.hideInsights)}
      ${q.type === "多選" && !reveal ? `<div class="small muted" style="margin-bottom:6px">多選題：可選一個或多個選項。</div>` : ""}
      <div class="opts" data-q="${esc(q.id)}">${q.options.map((op, i) => {
        const L = LETTERS[i];
        let cls = pickedSet.has(L) ? "sel" : "";
        if (reveal) cls = q.answer.includes(L) ? "right" : pickedSet.has(L) ? "wrong" : "";
        return `<button type="button" class="opt ${cls}" data-l="${L}" ${o.interactive ? "" : "disabled"} aria-pressed="${pickedSet.has(L)}">
          <span class="lt">${L}</span><span>${optHtml(op)}</span></button>`;
      }).join("")}</div>`;
  }
  function bindOptions(q, picked, interactive, onChange) {
    if (!interactive) return;
    app.querySelectorAll(`.opts[data-q="${CSS.escape(q.id)}"] .opt`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const L = btn.dataset.l;
        if (q.type === "單選") { picked.clear(); picked.add(L); }
        else if (picked.has(L)) picked.delete(L);
        else picked.add(L);
        btn.parentElement.querySelectorAll(".opt").forEach((b) => {
          b.classList.toggle("sel", picked.has(b.dataset.l));
          b.setAttribute("aria-pressed", picked.has(b.dataset.l));
        });
        onChange();
      });
    });
  }
  function resultHtml(q, r) {
    const cls = r === 1 ? "ok" : r > 0 ? "part" : "bad";
    const verdict = r === 1 ? "答對了！" : r > 0 ? `部分正確（得 ${Math.round(r * 100)}%）` : "答錯了";
    return `<div class="result ${cls}">
      <div class="verdict">${verdict}　正確答案：${q.answer.split("").map((x) => `(${x})`).join("")}</div>
      <div class="explain">${md(q.explain)}</div>
      ${relatedTopicsHtml(q.codes)}
      ${termsOfQ[q.id] ? `<div class="small muted" style="margin-top:6px">本題名詞：${termChips(termsOfQ[q.id].slice(0, 12))}</div>` : ""}
    </div>`;
  }
  function practiceSummary(s) {
    const ids = s.ids.filter((id) => s.scores[id] !== undefined && qById[id]);
    const got = ids.reduce((a, id) => a + s.scores[id], 0);
    const wrong = ids.filter((id) => s.scores[id] < 1);
    const byCode = {};
    wrong.forEach((id) => qById[id].codes.forEach((c) => (byCode[c] = (byCode[c] || 0) + 1)));
    const weak = Object.entries(byCode).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (submitOn() && ids.length && !s.submitId) {
      s.submitId = SUB.newId();
      sessionSet("practice", s);
      SUB.submit("practice", { id: s.submitId, title: s.title, count: ids.length, correctCount: ids.length - wrong.length,
        percent: pct(got, ids.length), details: ids.map((id) => detailOf(qById[id], s.answers[id])).filter(Boolean) });
    }
    app.innerHTML = `
      <h1>練習結果</h1>
      <div class="card">
        <div class="score-big">${pct(got, ids.length)}%</div>
        <div class="muted">${esc(s.title)}・共 ${ids.length} 題，全對 ${ids.length - wrong.length} 題</div>
        ${submitStatusHtml(s.submitId)}
        ${sessionDiagHtml(wrong)}
        ${weak.length ? `<h3 style="margin-top:14px">建議複習</h3><ul>${weak.map(([c, n]) => `<li>${codeInfo[c] ? subjChip(codeInfo[c].subject) : ""} <a href="#/code/${encodeURIComponent(c)}">${c}</a>：${md(codeInfo[c] ? codeInfo[c].text : "")}（錯 ${n} 題）</li>`).join("")}</ul>` : ""}
        <div class="row" style="margin-top:12px">
          ${wrong.length ? `<button class="btn primary" id="redo">重做這次的錯題（${wrong.length}）</button>` : ""}
          <a class="btn" href="#/practice">再練一組</a><a class="btn" href="#/review">錯題本</a>
        </div>
      </div>
      <h2>逐題回顧</h2>
      ${s.ids.map((id, i) => { const q = qById[id]; if (!q) return ""; return `<details class="card"><summary>${i + 1}. ${s.scores[id] === 1 ? "✓" : s.scores[id] > 0 ? "△" : "✗"} ${esc(qSummary(q, 60))}…</summary>
        ${questionHtml(q, s.answers[id], q.answer, { num: i + 1 })}${s.scores[id] !== undefined ? resultHtml(q, s.scores[id]) : ""}</details>`; }).join("")}`;
    const r = document.getElementById("redo");
    if (r) r.addEventListener("click", () => startPractice(wrong.map((id) => qById[id]), "重做錯題", { shuffle: false }));
  }

  // ---------- 模擬試題 ----------
  function viewExamList(params) {
    if (MODE === "ast") return viewMockList(params);
    const sid = subjectById[params.s] ? params.s : "";
    const bestOf = (id) => store.exams.filter((e) => e.id === id).reduce((m, e) => Math.max(m, pct(e.score, e.max)), -1);
    const shown = (sid ? [subjectById[sid]] : SUBJECTS).filter((s) => banks.some((b) => b.subject === s.id));
    app.innerHTML = `
      <h1>模擬試題</h1>
      <p class="muted">每份試卷比照學測題型：單選、多選與混合題（非選擇題），滿分 100 分。混合題交卷後對照參考答案與評分規準自評。</p>
      <section class="card">
        <h2 style="margin-top:0">綜合模擬卷</h2>
        <p class="small muted">從所選科目隨機抽題組卷，題目平均分配到各科，模擬學測自然的跨科作答。</p>
        <form id="mixf">
          <fieldset><legend>科目</legend>${subjectsWithQ.map((s) => `<label class="check"><input type="checkbox" name="subj" value="${s.id}" ${!sid || sid === s.id ? "checked" : ""}> ${esc(s.name)}</label>`).join("")}</fieldset>
          <fieldset><legend>難度</legend>
            <label class="check"><input type="radio" name="mode" value="basic"> 基礎（易題為主）</label>
            <label class="check"><input type="radio" name="mode" value="std" checked> 標準（接近學測）</label>
            <label class="check"><input type="radio" name="mode" value="hard"> 挑戰（中難題為主）</label>
          </fieldset>
          <div class="row"><button class="btn primary" type="submit">產生試卷（10 單選＋5 多選＋1 混合題組，滿分 100）</button></div>
        </form>
      </section>
      <h2>分科單元試卷</h2>
      ${subjectTabs("#/exam", sid, SUBJECTS.filter((s) => banks.some((b) => b.subject === s.id)))}
      ${shown.length ? shown.map((s) => `<h3 class="subj-head" style="--sc:${s.color}">${esc(s.name)}</h3>
        <div class="grid">${unitsOf(s.id).filter((u) => banks.some((b) => b.unitId === u.id)).map((u) => `<div class="card">
          <div class="muted small">第 ${u.order} 單元</div><h3 style="margin:2px 0">${esc(u.title)}</h3>
          <div class="bank-cell">${banks.filter((b) => b.unitId === u.id).map((b) => { const best = bestOf(`${u.id}/${b.key}`); return `<a class="btn sm" href="#/exam/${u.id}/${encodeURIComponent(b.key)}">${esc(b.name)}卷${best >= 0 ? `<span class="muted">（${best}）</span>` : ""}</a>`; }).join("")}</div>
        </div>`).join("")}</div>`).join("") : `<div class="empty card">題庫建置中。</div>`}
      ${store.exams.length ? `<h2>最近的考試紀錄</h2><div class="card">${examHistoryHtml(8)}</div>` : ""}`;
    const f = document.getElementById("mixf");
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const ss = fd.getAll("subj");
      if (!ss.length) return;
      buildMixExam(ss, fd.get("mode"));
    });
  }
  // 分科測驗：整份全真模擬試題（題型、題數與配分比照大考中心近年試題）
  function viewMockList(params) {
    const sid = subjectById[params.s] ? params.s : "";
    const shown = (sid ? [subjectById[sid]] : SUBJECTS).filter((s) => mocks.some((m) => m.subject === s.id));
    const best = (id) => store.exams.filter((e) => e.id === `mock/${id}`).reduce((m, e) => Math.max(m, pct(e.score, e.max)), -1);
    const partTotal = (m) => m.mixeds.reduce((a, x) => a + x.parts.reduce((b, p) => b + p.pts, 0), 0);
    app.innerHTML = `
      <h1>分科測驗模擬試題</h1>
      <p class="muted">每回都是整份考卷：考試時間 80 分鐘，滿分 100 分，題型與配分比照大考中心近年的分科測驗。選擇題自動計分；非選擇題交卷後對照參考答案與評分規準自評。題目都是本站原創，不是歷屆試題。</p>
      ${subjectTabs("#/exam", sid, SUBJECTS.filter((s) => mocks.some((m) => m.subject === s.id)))}
      ${shown.map((s) => `<h2 class="subj-head" style="--sc:${s.color}">${esc(s.name)}</h2>
        <div class="grid">${mocks.filter((m) => m.subject === s.id).map((m) => {
          const b = best(m.id), p2 = partTotal(m), nQ = m.questions.length + m.mixeds.reduce((a, x) => a + x.parts.length, 0);
          return `<div class="card"><h3 style="margin:0 0 4px">${esc(m.name)}</h3>
            <p class="small muted">${esc(m.note || "")}</p>
            <ul class="small" style="padding-left:1.2em;margin:4px 0 10px"><li>第壹部分　選擇題 ${m.questions.length} 題，${100 - p2} 分</li><li>第貳部分　混合題或非選擇題 ${m.mixeds.length} 個題組，${p2} 分</li><li>共 ${nQ} 題</li></ul>
            <div class="row"><a class="btn primary sm" href="#/exam/mock/${encodeURIComponent(m.id)}">開始作答</a>${b >= 0 ? `<span class="muted small">最佳 ${b}%</span>` : ""}</div></div>`;
        }).join("")}</div>`).join("") || `<div class="empty card">題庫建置中。</div>`}
      <p class="small muted" style="margin-top:16px">想針對單元練習，請到<a href="#/practice">刷題練習</a>，可以依選修單元、難度與題型選題。</p>
      ${store.exams.length ? `<h2>最近的考試紀錄</h2><div class="card">${examHistoryHtml(8)}</div>` : ""}`;
  }
  function startMock(id) {
    const m = mocks.find((x) => x.id === id);
    if (!m) return notFound();
    const cur = sessionGet("exam");
    if (cur && cur.id === `mock/${id}` && !cur.submitted) { location.replace("#/exam/run"); return; }
    const items = [...m.questions, ...m.mixeds.flatMap((x) => x.parts.filter((p) => p.options))].map((q) => ({ id: q.id, pts: q.pts }));
    sessionSet("exam", { id: `mock/${id}`, title: `${subjectById[m.subject].name}模擬試題（${m.name}）`, items, mixed: m.mixeds.map((x) => x.id),
      minutes: m.minutes, start: Date.now(), answers: {}, mixedText: {}, submitted: false });
    location.replace("#/exam/run");
  }
  function examHistoryHtml(n) {
    return `<table class="list"><thead><tr><th>日期</th><th>試卷</th><th>得分</th><th>用時</th></tr></thead><tbody>${store.exams.slice(-n).reverse().map((e) =>
      `<tr><td>${new Date(e.date).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td><td>${esc(e.title)}</td>
       <td>${e.score} / ${e.max}（${pct(e.score, e.max)}%）</td><td>${Math.round(e.sec / 60)} 分</td></tr>`).join("")}</tbody></table>`;
  }
  function startBankExam(uid, key) {
    const b = banks.find((x) => x.unitId === uid && x.key === key);
    if (!b) return notFound();
    const cur = sessionGet("exam");
    if (cur && cur.id === `${uid}/${key}` && !cur.submitted) { location.replace("#/exam/run"); return; }
    const items = [...b.singles.map((q) => ({ id: q.id, pts: b.P.single })), ...b.multis.map((q) => ({ id: q.id, pts: b.P.multi }))];
    const exam = { id: `${uid}/${key}`, title: `${unitLabel(unitById[uid])}（${b.name}）`, items, mixed: b.mixed ? [b.mixed.id] : [],
      minutes: 50, start: Date.now(), answers: {}, mixedText: {}, submitted: false };
    sessionSet("exam", exam);
    location.replace("#/exam/run");
  }
  function startPaperExam(pid) {
    const p = paperById[pid];
    if (!p) return notFound();
    const id = `past/${pid}`;
    const cur = sessionGet("exam");
    if (cur && cur.id === id && !cur.submitted) { location.replace("#/exam/run"); return; }
    const items = p.items.filter((x) => x.kind === "choice").map((x) => ({ id: x.id, pts: x.pts }));
    const exam = { id, paper: pid, title: p.title, items, mixed: p.items.filter((x) => x.kind !== "choice").map((x) => x.id),
      minutes: p.minutes, start: Date.now(), answers: {}, mixedText: {}, submitted: false };
    sessionSet("exam", exam);
    location.replace("#/exam/run");
  }
  function buildMixExam(ss, mode) {
    const weights = { basic: { 易: 0.6, 中: 0.35, 難: 0.05 }, std: { 易: 0.3, 中: 0.5, 難: 0.2 }, hard: { 易: 0.1, 中: 0.45, 難: 0.45 } }[mode] || { 易: 0.3, 中: 0.5, 難: 0.2 };
    const pickLevel = () => { let r = Math.random(); for (const l of LEVELS) { if (r < weights[l]) return l; r -= weights[l]; } return "中"; };
    // 每科每種難度一個洗好的題目堆，輪流從各科抽，讓題目平均分配到各科
    const piles = {};
    ss.forEach((s) => LEVELS.forEach((l) => ["單選", "多選"].forEach((t) => (piles[`${s}|${t}|${l}`] = shuffle(questions.filter((q) => q.subject === s && q.type === t && q.level === l))))));
    const drawType = (type, n) => {
      const out = [], order = shuffle(ss);
      for (let i = 0; i < n; i++) {
        const lv = pickLevel();
        const tries = [];
        for (let k = 0; k < order.length; k++) {
          const s = order[(i + k) % order.length];
          tries.push(...[lv, ...LEVELS.filter((l) => l !== lv)].map((l) => `${s}|${type}|${l}`));
        }
        const key = tries.find((k) => piles[k].length);
        if (!key) break;
        out.push(piles[key].pop());
      }
      const sOrder = SUBJECTS.map((s) => s.id);
      return out.sort((a, b) => sOrder.indexOf(a.subject) - sOrder.indexOf(b.subject) || unitById[a.unitId].order - unitById[b.unitId].order);
    };
    // 配分：單選 10 題 × 4 分；混合題保留原配分；多選 5 題平分剩下的分數，使總分為 100
    const singles = drawType("單選", 10), multis = drawType("多選", 5);
    const mxPool = mixeds.filter((m) => ss.includes(m.subject));
    const want = mode === "basic" ? "易" : mode === "hard" ? "難" : "中";
    const prefer = mxPool.filter((m) => m.level === want);
    const mx = shuffle(prefer.length ? prefer : mxPool)[0];
    const mxTotal = mx ? mx.points.reduce((a, b) => a + b, 0) : 0;
    const multiPts = multis.length ? (100 - 4 * singles.length - mxTotal) / multis.length : 0;
    const items = [...singles.map((q) => ({ id: q.id, pts: 4 })), ...multis.map((q) => ({ id: q.id, pts: multiPts }))];
    const names = ss.map((s) => subjectById[s].name).join("・");
    const exam = { id: "mix", title: `綜合模擬卷（${names}／${{ basic: "基礎", std: "標準", hard: "挑戰" }[mode]}）`, items, mixed: mx ? [mx.id] : [],
      minutes: 60, start: Date.now(), answers: {}, mixedText: {}, submitted: false };
    sessionSet("exam", exam);
    location.hash = "#/exam/run";
  }
  let timerHandle = null;
  function viewExamRun() {
    const ex = sessionGet("exam");
    if (!ex) { location.hash = "#/exam"; return; }
    const paper = ex.paper ? paperById[ex.paper] : null;
    // 第貳部分的選擇題小題跟著題組出現，不放進前面的單選、多選；sec 有值的題目自成一段（例如生物的閱讀與實驗題組）
    const known = ex.items.filter((it) => Q(it.id));
    const front = known.filter((it) => !Q(it.id).mixedId && !Q(it.id).sec);
    const singles = front.filter((it) => Q(it.id).type === "單選");
    const multis = front.filter((it) => Q(it.id).type === "多選");
    const secs = [...new Set(known.map((it) => Q(it.id).sec).filter(Boolean))].map((name) => ({ name, items: known.filter((it) => Q(it.id).sec === name) }));
    const ptsOf = Object.fromEntries(known.map((it) => [it.id, it.pts]));
    const mxs = ex.mixed.map((id) => MX(id)).filter(Boolean);
    const S = ex.submitted;
    let n = 0;
    const groupFirst = {};
    const sheet = []; // 答案卡：每個題號對應的選擇題（非選擇題為 null）
    const qBlock = (it) => {
      const q = Q(it.id);
      n = q.num || n + 1;
      sheet.push({ n, it });
      const picked = ex.answers[q.id] || [];
      const r = S ? grade(q, picked) : null;
      const groupRef = q.group && groupFirst[q.group];
      if (q.group && !groupRef) groupFirst[q.group] = n;
      return `<div class="exam-q" id="eq-${n}">
        ${questionHtml(q, picked, S ? q.answer : null, { num: n, interactive: !S, hideInsights: !S, groupRef, noCtx: !!q.mixedId, pts: q.mixedId ? it.pts : 0 })}
        ${S ? `<div class="small" style="margin-top:6px"><strong>得分 ${+(r * it.pts).toFixed(1)} / ${it.pts}</strong></div>${resultHtml(q, r)}` : ""}
      </div>`;
    };
    const mixedTotal = mxs.reduce((a, m) => a + m.points.reduce((x, y) => x + y, 0), 0);
    const partHtml = (m, p, i, label) => {
      const key = `${m.id}#${i}`, val = ex.mixedText[key] || "";
      const self = (ex.selfScore || {})[key];
      return `<div class="mixed-part" ${label ? `id="eq-${label}"` : ""}><div>${label ? `<span class="q-num">${label}.</span>` : ""}${stemHtml(p.q)}<span class="muted">（${m.points[i]} 分）</span></div>
        ${S ? `<div class="ref"><div><strong>你的作答：</strong>${val ? esc(val).replace(/\n/g, "<br>") : `<span class="muted">（未作答）</span>`}</div>
          <div style="margin-top:6px"><strong>參考答案：</strong>${md(p.a)}</div>${p.answerImage ? imgTag(p.answerImage, p.answerImgw, "參考答案圖") : ""}
          <div style="margin-top:6px"><strong>評分${m.paper ? "原則" : "規準"}：</strong>${md(p.rubric)}</div>
          ${p.explain ? `<div style="margin-top:6px"><strong>說明：</strong>${md(p.explain)}</div>` : ""}
          <div class="row" style="margin-top:8px"><label>自評得分 <input type="number" min="0" max="${m.points[i]}" step="1" data-self="${esc(key)}" value="${self ?? ""}" style="width:80px"> / ${m.points[i]}</label></div></div>`
        : `<textarea data-mx="${esc(key)}" placeholder="在此作答（交卷後對照參考答案自評）">${esc(val)}</textarea>`}
      </div>`;
    };
    const mixedMc = known.filter((it) => Q(it.id).mixedId).reduce((a, it) => a + it.pts, 0);
    let bodyHtml = "";
    if (paper) {
      // 歷屆試題：依卷面題號、分部與題組排列；非選擇題一個題號含 (a)(b) 小題
      const itemById = Object.fromEntries(ex.items.map((it) => [it.id, it]));
      bodyHtml = paper.sections.map((sec) => `<div class="exam-sec"><h2 style="margin-top:0">${esc(sec.title)}</h2><p class="small muted">${esc(sec.note)}</p>
        ${paper.items.filter((x) => x.num >= sec.from && x.num <= sec.to).map((x) => {
          if (x.kind === "choice") return qBlock(itemById[x.id]);
          n = x.num;
          sheet.push({ n, it: null });
          const groupRef = x.group && groupFirst[x.group];
          if (x.group && !groupRef) groupFirst[x.group] = n;
          return `<div class="exam-q" id="eq-${n}">${groupHtml(x, { groupRef, hideInsights: !S })}
            <div class="q-head">${subjChip(x.subject)}<span class="chip">非選擇題</span><span class="chip">${esc(x.paperName)}</span><span class="muted small">${esc(x.id)}</span></div>
            <div class="q-stem"><span class="q-num">${n}.</span>${stemHtml(x.stem)}<span class="muted">（${x.points.reduce((a, b) => a + b, 0)} 分）</span></div>
            ${qImage(x)}${tables(x)}${x.parts.map((p, i) => partHtml(x, p, i, "")).join("")}</div>`;
        }).join("")}</div>`).join("");
    } else {
      // 題號依卷面順序：單選 → 多選 →（題組）→ 混合題
      const singlesHtml = singles.map(qBlock).join("");
      const multisHtml = multis.map(qBlock).join("");
      const secsHtml = secs.map((s) => s.items.map(qBlock).join(""));
      let mixedHtml = "";
      mxs.forEach((m) => {
        mixedHtml += `<div class="exam-q"><div class="q-head">${subjChip(m.subject)}${levelChip(m.level)}${codeChips(m.codes)}<span class="muted small">${esc(m.id)}</span></div>
          <h3>${md(m.title.replace("混合題：", ""))}</h3><p>${stemHtml(m.intro)}</p>${qImage(m)}${tables(m)}${tipsHtml(m, !S)}
          ${m.parts.map((p, i) => {
            if (p.options) return `<div class="mixed-part">${qBlock({ id: p.id, pts: ptsOf[p.id] ?? p.pts })}</div>`;
            n++; sheet.push({ n, it: null });
            return partHtml(m, p, i, n);
          }).join("")}</div>`;
      });
      const singlePts = singles[0] ? singles[0].pts : 0, multiPts = multis[0] ? multis[0].pts : 0;
      let secNo = 0; // 章節編號依實際出現的部分遞增（只有混合題的試卷從「一」開始）
      const sec = () => ["一", "二", "三", "四", "五"][secNo++];
      bodyHtml = `${singles.length ? `<div class="exam-sec"><h2 style="margin-top:0">${sec()}、單選題（每題 ${singlePts} 分，共 ${singlePts * singles.length} 分）</h2>${singlesHtml}</div>` : ""}
        ${multis.length ? `<div class="exam-sec"><h2>${sec()}、多選題（每題 ${multiPts} 分，共 ${multiPts * multis.length} 分）</h2>
        <p class="small muted">每題有 5 個選項，至少有 1 個正確。所有選項均答對得全部分數；答錯 1 個選項得 60%；答錯 2 個得 20%；答錯多於 2 個或未作答得 0 分。</p>${multisHtml}</div>` : ""}
        ${secs.map((s, i) => `<div class="exam-sec"><h2>${sec()}、${esc(s.name)}（每題 ${s.items[0].pts} 分，共 ${s.items.reduce((a, it) => a + it.pts, 0)} 分）</h2><p class="small muted">題型標示在每題前面；多選題計分方式同上。</p>${secsHtml[i]}</div>`).join("")}
        ${mxs.length ? `<div class="exam-sec"><h2>${sec()}、混合題${ex.id.startsWith("mock/") ? "或非選擇題" : ""}（共 ${mixedTotal + mixedMc} 分）</h2>${mixedHtml}</div>` : ""}`;
    }
    const autoScore = () => ex.items.reduce((a, it) => a + (Q(it.id) ? grade(Q(it.id), ex.answers[it.id]) * it.pts : 0), 0);
    const auto = autoScore();
    const selfSum = Object.values(ex.selfScore || {}).reduce((a, b) => a + (+b || 0), 0);
    const max = ex.items.reduce((a, it) => a + it.pts, 0) + mixedTotal;
    app.innerHTML = `
      <div class="small">${paper ? `<a href="#/past">學測考古題</a>` : `<a href="#/exam">模擬試題</a>`}</div>
      <h1>${esc(ex.title)}</h1>
      ${hlBar()}
      ${S ? `<div class="card"><div class="score-big">${+(auto + selfSum).toFixed(1)} <span class="muted" style="font-size:1rem">/ ${max}</span></div>
        <div class="muted">選擇題 ${+auto.toFixed(1)} 分${mixedTotal ? `＋${ex.id.startsWith("mock/") ? "非選擇題" : "混合題"}自評 ${selfSum} 分（共 ${mixedTotal} 分）` : ""}・用時 ${Math.round((ex.end - ex.start) / 60000)} 分鐘</div>
        ${submitStatusHtml(ex.submitId)}
        ${paper ? `<p class="small muted" style="margin:8px 0 0">${esc(paper.note)}</p>` : ""}
        <div class="row" style="margin-top:10px"><a class="btn" href="${paper ? "#/past" : "#/exam"}">回試卷列表</a><button class="btn" id="retake">重新作答</button><a class="btn" href="#/review">錯題本</a></div></div>`
      : `<p class="muted small">${paper ? `考試時間 ${ex.minutes} 分鐘，滿分 ${max} 分。多選題每題有 n 個選項，答錯 k 個選項得該題 (n − 2k)/n 的分數。` : `建議作答時間 ${ex.minutes} 分鐘。`}作答會自動暫存，重新整理頁面不會遺失。</p>
        ${paper ? `<p class="small muted">資料來源：${esc(paper.source)}（著作權屬大考中心，僅供非營利學習使用）。</p>` : ""}`}
      <section class="card">
        ${bodyHtml}
      </section>
      <div class="sticky-bar">
        <div class="sheet">${sheet.map(({ n: k, it }) => {
          let cls = it ? "" : "open";
          if (it) {
            const a = ex.answers[it.id] || [];
            if (S) { const r = grade(Q(it.id), a); cls = r === 1 ? "r" : r > 0 ? "p" : "w"; } else if (a.length) cls = "done";
          }
          return `<a href="#eq-${k}" class="${cls}" data-jump="${k}" ${it ? `data-qid="${esc(it.id)}"` : ""}>${k}</a>`;
        }).join("")}</div>
        <span class="spacer"></span>
        ${S ? "" : `<span class="timer" id="timer"></span><button class="btn primary" id="submitExam">交卷</button>`}
      </div>`;

    if (paper) document.querySelectorAll("[data-nav]").forEach((x) => x.classList.toggle("active", x.dataset.nav === "past"));
    if (!S) {
      ex.items.forEach((it) => {
        const q = Q(it.id);
        if (!q) return;
        const picked = new Set(ex.answers[q.id] || []);
        bindOptions(q, picked, true, () => {
          ex.answers[q.id] = [...picked].sort();
          sessionSet("exam", ex);
          const a = app.querySelector(`.sheet a[data-qid="${CSS.escape(q.id)}"]`);
          if (a) a.classList.toggle("done", picked.size > 0);
        });
      });
      app.querySelectorAll("textarea[data-mx]").forEach((t) => t.addEventListener("input", () => { ex.mixedText[t.dataset.mx] = t.value; sessionSet("exam", ex); }));
      const tick = () => {
        const el = document.getElementById("timer");
        if (!el) { clearInterval(timerHandle); return; }
        const sec = Math.floor((Date.now() - ex.start) / 1000), left = ex.minutes * 60 - sec;
        const f = (x) => String(Math.floor(Math.abs(x) / 60)).padStart(2, "0") + ":" + String(Math.abs(x) % 60).padStart(2, "0");
        el.textContent = left >= 0 ? `剩餘 ${f(left)}` : `超時 ${f(left)}`;
        el.style.color = left < 300 ? "var(--bad)" : "";
      };
      clearInterval(timerHandle);
      tick();
      timerHandle = setInterval(tick, 1000);
      document.getElementById("submitExam").addEventListener("click", () => {
        const unanswered = ex.items.filter((it) => !(ex.answers[it.id] || []).length).length;
        if (unanswered && !confirm(`還有 ${unanswered} 題選擇題沒有作答，確定交卷？`)) return;
        ex.submitted = true;
        ex.end = Date.now();
        ex.selfScore = {};
        ex.items.forEach((it) => qById[it.id] && recordAttempt(qById[it.id], grade(qById[it.id], ex.answers[it.id]))); // 歷屆試題不計入學習紀錄
        store.exams.push({ id: ex.id, title: ex.title, score: +autoScore().toFixed(1), max, date: ex.end, sec: Math.round((ex.end - ex.start) / 1000) });
        ex.historyIndex = store.exams.length - 1;
        save();
        if (submitOn()) { ex.submitId = SUB.newId(); SUB.submit("exam", examPayload(ex, true)); }
        sessionSet("exam", ex);
        clearInterval(timerHandle);
        viewExamRun();
        window.scrollTo(0, 0);
      });
    } else {
      app.querySelectorAll("input[data-self]").forEach((inp) => inp.addEventListener("change", () => {
        const v = Math.max(0, Math.min(+inp.max, Math.round(+inp.value || 0)));
        ex.selfScore[inp.dataset.self] = v;
        const total = autoScore() + Object.values(ex.selfScore).reduce((a, b) => a + b, 0);
        if (store.exams[ex.historyIndex]) { store.exams[ex.historyIndex].score = +total.toFixed(1); save(); }
        if (submitOn() && ex.submitId) SUB.submit("exam", examPayload(ex, false)); // 同一編號重送，接收端會更新分數
        sessionSet("exam", ex);
        viewExamRun();
      }));
      document.getElementById("retake").addEventListener("click", () => {
        Object.assign(ex, { submitted: false, answers: {}, mixedText: {}, selfScore: {}, start: Date.now() });
        delete ex.end; delete ex.historyIndex; delete ex.submitId;
        sessionSet("exam", ex);
        viewExamRun();
        window.scrollTo(0, 0);
      });
    }
    app.querySelectorAll(".sheet a").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const el = document.getElementById("eq-" + a.dataset.jump);
      if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
    }));
  }

  // ---------- 錯題本 ----------
  function viewReview() {
    const wrongIds = Object.keys(store.wrong).filter((id) => inMode(qById[id]));
    const starIds = Object.keys(store.star).filter((id) => inMode(qById[id]) && !store.wrong[id]);
    const group = (ids) => units.map((u) => ({ u, qs: ids.map((id) => qById[id]).filter((q) => q.unitId === u.id) })).filter((g) => g.qs.length);
    const listHtml = (ids, kind) => group(ids).map(({ u, qs }) => `<h3>${subjChip(u.subject)} ${esc(u.title)}（${qs.length}）</h3>${qs.map((q) => `
      <details class="card"><summary>${levelChip(q.level)} ${esc(qSummary(q, 70))}…</summary>
        ${questionHtml(q, [], q.answer, {})}${resultHtml(q, store.attempts[q.id] ? store.attempts[q.id].last : 0)}
        <div class="row" style="margin-top:8px"><span class="muted small">作答 ${store.attempts[q.id] ? store.attempts[q.id].n : 0} 次，全對 ${store.attempts[q.id] ? store.attempts[q.id].c : 0} 次</span><span class="spacer"></span>
        <button class="btn sm" data-rm="${kind}" data-id="${esc(q.id)}">移出${kind === "wrong" ? "錯題本" : "收藏"}</button></div>
      </details>`).join("")}`).join("");
    app.innerHTML = `
      <h1>錯題本</h1>
      <p class="muted">最近一次沒有全對的題目會自動加入；之後答對就會自動移出。也可以在刷題時按「收藏」。</p>
      ${hlBar()}
      <div class="row" style="margin-bottom:14px">
        <button class="btn primary" id="redoWrong" ${wrongIds.length ? "" : "disabled"}>重做錯題（${wrongIds.length}）</button>
        <button class="btn" id="redoStar" ${starIds.length ? "" : "disabled"}>練習收藏題（${starIds.length}）</button>
      </div>
      ${wrongIds.length ? listHtml(wrongIds, "wrong") : `<div class="empty card">目前沒有錯題。</div>`}
      ${starIds.length ? `<h2>收藏題</h2>${listHtml(starIds, "star")}` : ""}`;
    document.getElementById("redoWrong").addEventListener("click", () => startPractice(wrongIds.map((id) => qById[id]), "重做錯題", { shuffle: true }));
    document.getElementById("redoStar").addEventListener("click", () => startPractice(starIds.map((id) => qById[id]), "收藏題", { shuffle: true }));
    app.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
      delete store[b.dataset.rm][b.dataset.id];
      save();
      viewReview();
    }));
  }

  // ---------- 學習紀錄 ----------
  function viewStats() {
    const acc = accuracyOf(questions);
    const codeRows = Object.values(codeInfo).filter(inMode).map((c) => ({ c, a: accuracyOf(c.questions) })).filter((x) => x.a.done)
      .sort((x, y) => x.a.correct / x.a.done - y.a.correct / y.a.done);
    const hbar = (label, a, href) => `<div class="hbar"><div>${href ? `<a href="${href}">${label}</a>` : label}</div>
      <div class="track" title="已作答 ${a.done}/${a.total}"><div class="fill" style="width:${a.done ? pct(a.correct, a.done) : 0}%"></div></div>
      <div class="val">${a.done ? pct(a.correct, a.done) + "%" : "—"}<span class="small">（${a.done}/${a.total}）</span></div></div>`;
    app.innerHTML = `
      <h1>學習紀錄</h1>
      <div class="card notice row"><span>想知道卡在哪個觀念？「弱點診斷」會依名詞找出先備缺口與容易混淆的概念。</span><span class="spacer"></span><a class="btn sm primary" href="#/diagnose">弱點診斷</a><a class="btn sm" href="#/map?c=m">概念圖</a></div>
      <div class="stat-row">
        <div class="stat"><div class="num">${acc.done} / ${acc.total}</div><div class="lbl">已作答題數</div></div>
        <div class="stat"><div class="num">${acc.done ? pct(acc.correct, acc.done) + "%" : "—"}</div><div class="lbl">正確率（以最近一次作答計）</div></div>
        <div class="stat"><div class="num">${store.exams.length}</div><div class="lbl">模擬考次數</div></div>
      </div>
      <h2>各科正確率</h2>
      <div class="card">${subjectsWithQ.map((s) => hbar(esc(s.name), accuracyOf(questions.filter((q) => q.subject === s.id)), `#/kb?s=${s.id}`)).join("")}
        <p class="small muted">長條長度＝正確率；括號內為已作答／題數。</p></div>
      <h2>各單元正確率</h2>
      <div class="card">${subjectsWithQ.map((s) => `<h3 class="subj-head" style="--sc:${s.color}">${esc(s.name)}</h3>` +
        unitsOf(s.id).map((u) => ({ u, a: accuracyOf(questions.filter((q) => q.unitId === u.id)) })).filter((x) => x.a.total)
          .map(({ u, a }) => hbar(esc(u.title), a, `#/kb/${u.id}`)).join("")).join("")}</div>
      <h2>各難度正確率</h2>
      <div class="card">${LEVELS.map((l) => hbar(l, accuracyOf(questions.filter((q) => q.level === l)))).join("")}</div>
      <h2>弱點學習內容</h2>
      <div class="card">${codeRows.length ? `<table class="list"><thead><tr><th>代碼</th><th>內容</th><th>正確率</th><th></th></tr></thead><tbody>${codeRows.slice(0, 15).map(({ c, a }) =>
        `<tr><td>${subjChip(c.subject)}<br><a href="#/code/${encodeURIComponent(c.code)}">${c.code}</a></td><td>${md(c.text)}</td><td>${pct(a.correct, a.done)}%（${a.correct}/${a.done}）</td>
         <td><a class="btn sm" href="#/practice?codes=${encodeURIComponent(c.code)}">練習</a></td></tr>`).join("")}</tbody></table>` : `<div class="empty">作答後會依學習內容找出你的弱點。</div>`}</div>
      ${store.exams.length ? `<h2>模擬考紀錄</h2><div class="card">${examHistoryHtml(30)}</div>` : ""}
      <h2>資料管理</h2>
      <div class="card row">
        <button class="btn" id="exp">匯出紀錄</button>
        <label class="btn">匯入紀錄<input type="file" id="imp" accept="application/json" hidden></label>
        <span class="spacer"></span>
        <button class="btn danger" id="reset">清除所有紀錄</button>
      </div>`;
    document.getElementById("exp").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(store, null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `自然科複習紀錄_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
    document.getElementById("imp").addEventListener("change", (e) => {
      const f = e.target.files[0];
      if (!f) return;
      f.text().then((t) => {
        try { store = normalize(JSON.parse(t)); save(); viewStats(); } catch (err) { alert("檔案格式不正確"); }
      });
    });
    document.getElementById("reset").addEventListener("click", () => {
      if (!confirm("確定清除所有作答紀錄、錯題本與考試紀錄？此動作無法復原。")) return;
      store = EMPTY();
      save();
      viewStats();
    });
  }

  // ---------- 學測考古題專區 ----------
  // 歷屆試題的著作權屬大考中心：本站只放年度索引與官網檔案連結；有站內版本（bank）的年度可直接線上作答。
  function viewPast(params) {
    const P = D.pastExams;
    if (!P) { app.innerHTML = `<h1>學測考古題</h1><div class="empty card">考古題專區建置中。</div>`; return; }
    const era = params.c === "old" ? "old" : "108";
    const list = P.exams.filter((e) => e.curriculum === era);
    const rec = (id) => store.past[id] || {};
    const done = P.exams.filter((e) => rec(e.id).done);
    const f = (href, label) => href ? `<a class="btn sm" href="${esc(href)}" target="_blank" rel="noopener">${label}</a>` : "";
    const row = (e) => {
      const r = rec(e.id);
      const [unit, key] = (e.bank || "").split("/");
      const online = e.online && paperById[e.online] ? `#/past/${encodeURIComponent(e.online)}` : e.bank ? `#/exam/${esc(unit)}/${encodeURIComponent(key)}` : "";
      return `<li class="past-item" data-pid="${esc(e.id)}">
        <strong class="past-year">${esc(e.title)}</strong>
        <div class="past-files">${online ? `<a class="btn sm primary" href="${online}">站內作答</a>` : ""}
          ${f(e.paper, "試題 PDF")}${f(e.answer, "選擇題答案")}${f(e.sheet, "答題卷")}${f(e.rubric, "非選評分原則")}</div>
        <div class="past-rec"><label class="check small"><input type="checkbox" data-done ${r.done ? "checked" : ""}> 做完了</label>
          <input class="past-score" type="number" min="0" max="100" step="0.5" inputmode="decimal" placeholder="自評分數" aria-label="${esc(e.title)} 自評分數" value="${r.score ?? ""}" data-score></div></li>`;
    };
    app.innerHTML = `
      <h1>學測考古題</h1>
      <p class="muted">大考中心公布的歷屆學測自然考科試題、答案與非選擇題評分原則，依學年度整理。點按鈕會在新分頁開啟大考中心官網的檔案。</p>
      <div class="card">
        <h2 style="margin-top:0">怎麼用</h2>
        <ol class="small" style="margin:0;padding-left:1.3em">
          <li>先做 <strong>108 課綱</strong>的年度（111 學年度起），題型與範圍和你要考的學測相同；舊課綱試題範圍與題型不同，適合單元練習時挑題。</li>
          <li>比照正式考試計時 <strong>110 分鐘</strong>，把試題印出來或另開視窗作答，答案寫在答題卷上。</li>
          <li>做完對「選擇題答案」，非選擇題對照「評分原則」自評，再把分數填進該年度的「自評分數」，本站會幫你記錄做過哪幾年。</li>
          <li>錯的題目回到<a href="#/kb">知識庫</a>找相關主題，或到<a href="#/practice">刷題練習</a>補強同一觀念。</li>
        </ol>
      </div>
      <nav class="subj-tabs" aria-label="課綱">
        <a href="#/past" class="${era === "108" ? "active" : ""}">108 課綱（111 學年度起）</a>
        <a href="#/past?c=old" class="${era === "old" ? "active" : ""}">舊課綱（110 學年度以前）</a>
      </nav>
      ${done.length ? `<p class="small">已做完 ${done.length} 個年度${done.some((e) => rec(e.id).score != null) ? `，自評平均 ${(done.filter((e) => rec(e.id).score != null).reduce((a, e) => a + rec(e.id).score, 0) / done.filter((e) => rec(e.id).score != null).length).toFixed(1)} 分` : ""}。</p>` : ""}
      <ul class="card past-list">${list.map(row).join("")}</ul>
      <p class="small muted">試題著作權屬財團法人大學入學考試中心基金會。本站不重製試題內容，只連結到<a href="${esc(P.source)}" target="_blank" rel="noopener">大考中心官網的歷年試題頁</a>（連結於 ${esc(P.checked)} 核對）；若檔案移動或連結失效，請改到該頁下載。</p>`;
    const upd = (tr, patch) => {
      const id = tr.dataset.pid;
      const cur = { ...rec(id), ...patch };
      if (!cur.done && cur.score == null) delete store.past[id]; else store.past[id] = cur;
      save();
    };
    app.querySelectorAll("[data-pid]").forEach((tr) => {
      tr.querySelector("[data-done]").addEventListener("change", (e) => upd(tr, { done: e.target.checked ? Date.now() : 0 }));
      tr.querySelector("[data-score]").addEventListener("change", (e) => {
        const v = e.target.value === "" ? null : Math.max(0, Math.min(100, +e.target.value));
        if (v != null) { e.target.value = v; tr.querySelector("[data-done]").checked = true; }
        upd(tr, v == null ? { score: null } : { score: v, done: rec(tr.dataset.pid).done || Date.now() });
      });
    });
  }

  function notFound() {
    app.innerHTML = `<div class="empty card">找不到這個頁面。<a href="#/">回首頁</a></div>`;
  }

  // ---------- 路由 ----------
  function route() {
    const raw = location.hash.replace(/^#\/?/, "");
    const [path, qs] = raw.split("?");
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
    const params = parseQuery(qs);
    if (parts[0] === "mode") { setMode(parts[1]); location.replace("#/"); return; }
    const want = modeOfRoute(parts, params);
    if (want && want !== MODE) setMode(want);
    clearInterval(timerHandle);
    document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === (parts[0] === "code" || parts[0] === "slides" ? "kb" : parts[0] === "map" ? "terms" : parts[0])));
    document.getElementById("nav").classList.remove("open");
    const keepScroll = parts[0] === "kb" && parts[2];
    deckState = null;
    document.body.classList.remove("presenting");
    if (document.fullscreenElement && parts[0] !== "slides") document.exitFullscreen().catch(() => {});
    switch (parts[0]) {
      case undefined: viewHome(); break;
      case "kb": parts[1] ? viewKbUnit(parts[1], parts[2]) : viewKbIndex(params); break;
      case "code": viewCode(parts[1]); break;
      case "terms": parts[1] ? viewTerm(parts[1]) : viewTerms(params); break;
      case "map": viewMap(params); break;
      case "diagnose": viewDiagnose(params); break;
      case "slides": viewSlides(parts[1], parts[2]); break;
      case "practice": parts[1] === "run" ? viewPracticeRun() : viewPracticeSetup(params); break;
      case "exam":
        if (parts[1] === "run") viewExamRun();
        else if (parts[1] === "mock") startMock(parts[2]);
        else if (parts[1] && parts[2]) startBankExam(parts[1], parts[2]);
        else viewExamList(params);
        break;
      case "past": parts[1] ? startPaperExam(parts[1]) : viewPast(params); break;
      case "review": viewReview(); break;
      case "stats": viewStats(); break;
      case "me": viewMe(); break;
      default: notFound();
    }
    const titles = { map: "概念圖", diagnose: "弱點診斷", terms: "名詞辭庫", kb: "知識庫", slides: "投影片", code: "學習內容", practice: "刷題練習", exam: "模擬試題", past: "學測考古題", review: "錯題本", stats: "學習紀錄", me: "我的資料" };
    document.title = (titles[parts[0]] ? titles[parts[0]] + "｜" : "") + EXAMS[MODE].title;
    if (!keepScroll) window.scrollTo(0, 0);
  }
  document.getElementById("menuBtn").addEventListener("click", (e) => {
    const nav = document.getElementById("nav");
    nav.classList.toggle("open");
    e.currentTarget.setAttribute("aria-expanded", nav.classList.contains("open"));
  });
  window.addEventListener("hashchange", route);
  route();
})();
