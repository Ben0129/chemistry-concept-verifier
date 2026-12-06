/* 學測自然科統整複習：單頁應用（不需框架、不需伺服器）
 * 資料來源：assets/data.js（由 tools/build_data.py 從 data/<科目>/*.json 產生）
 * 路由：#/  #/kb[?s=科目&q=搜尋]  #/kb/<unit>[/<topic>]  #/slides/<unit>[/<第幾張>]  #/code/<code>
 *       #/practice[?s=|unit=|codes=]  #/practice/run
 *       #/exam[?s=]  #/exam/<unit>/<bankKey>  #/exam/run  #/review  #/stats
 */
(function () {
  "use strict";

  const D = window.SCI_DATA;
  const app = document.getElementById("app");
  const LETTERS = ["A", "B", "C", "D", "E"];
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
      .replace(/\n/g, "<br>");
  }
  const plain = (s) => String(s).replace(/\*\*/g, "").replace(/[_^]\{([^}]*)\}/g, "$1");
  const splitCodes = (s) => String(s).split(/[、,，\s]+/).filter(Boolean);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

  // ---------- 索引 ----------
  const SUBJECTS = D.subjects;
  const subjectById = Object.fromEntries(SUBJECTS.map((s) => [s.id, s]));
  const units = [];
  SUBJECTS.forEach((s) => s.knowledge.forEach((u) => { u.subject = s.id; units.push(u); }));
  const unitById = Object.fromEntries(units.map((u) => [u.id, u]));
  const unitsOf = (sid) => units.filter((u) => u.subject === sid);
  const codeInfo = {};
  SUBJECTS.forEach((s) => s.curriculum.codes.forEach((c) => (codeInfo[c.code] = { ...c, subject: s.id, official: s.curriculum.official !== false, topics: [], questions: [], mixed: [] })));
  const topicById = {};
  units.forEach((u) => u.topics.forEach((t) => {
    topicById[t.id] = { ...t, unit: u };
    t.codes.forEach((c) => codeInfo[c] && codeInfo[c].topics.push(topicById[t.id]));
  }));

  const questions = []; // 選擇題
  const mixeds = []; // 混合題組
  const banks = []; // 每份題庫
  SUBJECTS.forEach((s) => s.questions.forEach((file) => {
    file.banks.forEach((bank) => {
      const P = bank.points || BANK_PROFILE[bank.key[0]] || BANK_PROFILE.M;
      const singles = bank.questions.filter((q) => q.type === "單選");
      const multis = bank.questions.filter((q) => q.type === "多選");
      banks.push({ subject: s.id, unitId: file.unit_id, key: bank.key, name: bank.name, title: bank.title, P, singles, multis, mixed: bank.mixed || null });
      [...singles, ...multis].forEach((q) => {
        Object.assign(q, { subject: s.id, unitId: file.unit_id, bankKey: bank.key, bankName: bank.name, codes: splitCodes(q.code) });
        questions.push(q);
        q.codes.forEach((c) => codeInfo[c] && codeInfo[c].questions.push(q));
      });
      if (bank.mixed) {
        const m = bank.mixed;
        Object.assign(m, { subject: s.id, unitId: file.unit_id, bankKey: bank.key, bankName: bank.name, points: P.mixed, codes: splitCodes(m.code) });
        mixeds.push(m);
        m.codes.forEach((c) => codeInfo[c] && codeInfo[c].mixed.push(m));
      }
    });
  }));
  const qById = Object.fromEntries(questions.map((q) => [q.id, q]));
  const mixedById = Object.fromEntries(mixeds.map((m) => [m.id, m]));
  const subjectsWithQ = SUBJECTS.filter((s) => questions.some((q) => q.subject === s.id));

  // ---------- 儲存 ----------
  const STORE_KEY = "sci-review-v1";
  const EMPTY = () => ({ attempts: {}, exams: [], wrong: {}, star: {} });
  function normalize(s) { return { attempts: s.attempts || {}, exams: s.exams || [], wrong: s.wrong || {}, star: s.star || {} }; }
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
  // 單選：對 1、錯 0；多選：依學測規則，錯 1 個選項 0.6、錯 2 個 0.2、更多或未作答 0
  function grade(q, picked) {
    const sel = new Set(picked || []);
    if (q.type === "單選") return sel.size === 1 && sel.has(q.answer) ? 1 : 0;
    if (sel.size === 0) return 0;
    let wrong = 0;
    LETTERS.forEach((L) => { if (sel.has(L) !== q.answer.includes(L)) wrong++; });
    return [1, 0.6, 0.2][wrong] ?? 0;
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
    const ins = item.table && !hideInsights ? AN.tableInsights(item.table) : [];
    if (!tips.length && !item.table) return "";
    return `<div class="tips"><div class="tips-title">讀題提示</div>
      ${tips.length ? `<ul>${tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      ${item.table ? `<div class="small">附有表格：先看表頭每一欄的物理量與單位（藍色），再找數據的變化趨勢。<a href="#/kb/int3/int3-t6">陌生圖表判讀步驟</a></div>` : ""}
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
  const qImage = (q) => (q.image ? `<img class="q-img" src="data/img/${esc(q.image)}" alt="題目附圖" style="width:${q.imgw || 240}px">` : "");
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
    const auto = ex.items.reduce((a, it) => a + (qById[it.id] ? grade(qById[it.id], ex.answers[it.id]) * it.pts : 0), 0);
    const self = Object.values(ex.selfScore || {}).reduce((a, b) => a + (+b || 0), 0);
    const mixedMax = ex.mixed.map((id) => mixedById[id]).filter(Boolean).reduce((a, m) => a + m.points.reduce((x, y) => x + y, 0), 0);
    return { id: ex.submitId, examId: ex.id, title: ex.title, autoScore: +auto.toFixed(1), selfScore: self,
      max: ex.items.reduce((a, it) => a + it.pts, 0) + mixedMax, durationSec: Math.round((ex.end - ex.start) / 1000),
      details: withDetails ? ex.items.map((it) => detailOf(qById[it.id], ex.answers[it.id])).filter(Boolean) : [] };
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
    const wrongN = Object.keys(store.wrong).filter((id) => qById[id]).length;
    const nTopics = units.reduce((a, u) => a + u.topics.length, 0);
    app.innerHTML = `
      <section class="card hero">
        <h1>${esc(D.title)}</h1>
        <p class="muted">依 108 課綱部定必修物理、化學、生物、地球科學編寫，並附跨科統整與探究實作。先讀知識庫建立觀念，再分科刷題，最後用跨科模擬試題檢驗。每題都標註學習內容，答錯可直接跳回相關知識點。</p>
        <div class="row" style="margin-top:12px">
          <a class="btn primary" href="#/practice">開始刷題</a>
          <a class="btn" href="#/kb">讀知識庫</a>
          <a class="btn" href="#/exam">做一份模擬試題</a>
        </div>
      </section>
      ${submitOn() && !SUB.profileComplete() ? `<div class="card notice">老師已開啟成績回傳。請先到 <a href="#/me">我的資料</a> 填寫班級、座號與姓名，你的考試與練習結果才會回傳給老師。</div>` : ""}
      <div class="stat-row">
        <div class="stat"><div class="num">${units.length}</div><div class="lbl">知識庫單元（${nTopics} 個主題）</div></div>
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
      ${t.exam_tips && t.exam_tips.length ? `<div class="box tip"><h4>學測考點</h4>${t.exam_tips.map((x) => `<div>${hi(md(x))}</div>`).join("")}</div>` : ""}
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
      const hits = Object.values(topicById).filter((t) => (!sid || t.unit.subject === sid) && topicText(t).includes(query));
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
          ${subjectById[sid].curriculum.not_tested ? `<h2>學測不考（選修）</h2><div class="card small"><ul style="padding-left:1.2em;margin:0">${subjectById[sid].curriculum.not_tested.map((x) => `<li>${md(x)}</li>`).join("")}</ul></div>` : ""}`
          : `<p class="small muted" style="margin-top:20px">選擇上方的科目，可看到該科的學習內容總覽與「學測不考」清單。</p>`);
    }
    app.innerHTML = `
      <h1>知識庫</h1>
      <p class="muted">依科目與單元整理的重點、公式、常見迷思與學測考點。每個單元都可以「投影片播放」，或下載 PPT 檔上課使用。</p>
      ${subjectTabs("#/kb", sid)}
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
      <p class="muted">一次一題，作答後立即顯示答案與詳解。多選題依學測規則計分：錯 1 個選項得 60%，錯 2 個得 20%。</p>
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
  function questionHtml(q, picked, reveal, o) {
    const pickedSet = picked instanceof Set ? picked : new Set(picked || []);
    return `<div class="q-head">
        ${subjChip(q.subject)}<span class="chip">${q.type}</span>${levelChip(q.level)}<span class="chip">${esc(unitById[q.unitId] ? unitById[q.unitId].title : q.unitId)}</span>
        ${codeChips(q.codes)}<span class="muted small">${esc(q.id)}</span>
      </div>
      <div class="q-stem">${o.num ? `<span class="q-num">${o.num}.</span>` : ""}${stemHtml(q.stem)}</div>
      ${qImage(q)}${dataTable(q.table, hlOn())}${tipsHtml(q, o.hideInsights)}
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
        ${weak.length ? `<h3 style="margin-top:14px">建議複習</h3><ul>${weak.map(([c, n]) => `<li>${codeInfo[c] ? subjChip(codeInfo[c].subject) : ""} <a href="#/code/${encodeURIComponent(c)}">${c}</a>：${md(codeInfo[c] ? codeInfo[c].text : "")}（錯 ${n} 題）</li>`).join("")}</ul>` : ""}
        <div class="row" style="margin-top:12px">
          ${wrong.length ? `<button class="btn primary" id="redo">重做這次的錯題（${wrong.length}）</button>` : ""}
          <a class="btn" href="#/practice">再練一組</a><a class="btn" href="#/review">錯題本</a>
        </div>
      </div>
      <h2>逐題回顧</h2>
      ${s.ids.map((id, i) => { const q = qById[id]; if (!q) return ""; return `<details class="card"><summary>${i + 1}. ${s.scores[id] === 1 ? "✓" : s.scores[id] > 0 ? "△" : "✗"} ${esc(plain(q.stem).slice(0, 60))}…</summary>
        ${questionHtml(q, s.answers[id], q.answer, { num: i + 1 })}${s.scores[id] !== undefined ? resultHtml(q, s.scores[id]) : ""}</details>`; }).join("")}`;
    const r = document.getElementById("redo");
    if (r) r.addEventListener("click", () => startPractice(wrong.map((id) => qById[id]), "重做錯題", { shuffle: false }));
  }

  // ---------- 模擬試題 ----------
  function viewExamList(params) {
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
    const singles = ex.items.filter((it) => qById[it.id] && qById[it.id].type === "單選");
    const multis = ex.items.filter((it) => qById[it.id] && qById[it.id].type === "多選");
    const mxs = ex.mixed.map((id) => mixedById[id]).filter(Boolean);
    const S = ex.submitted;
    let n = 0;
    const qBlock = (it) => {
      const q = qById[it.id]; n++;
      const picked = ex.answers[q.id] || [];
      const r = S ? grade(q, picked) : null;
      return `<div class="exam-q" id="eq-${n}">
        ${questionHtml(q, picked, S ? q.answer : null, { num: n, interactive: !S, hideInsights: !S })}
        ${S ? `<div class="small" style="margin-top:6px"><strong>得分 ${+(r * it.pts).toFixed(1)} / ${it.pts}</strong></div>${resultHtml(q, r)}` : ""}
      </div>`;
    };
    const mixedTotal = mxs.reduce((a, m) => a + m.points.reduce((x, y) => x + y, 0), 0);
    // 題號依卷面順序：單選 → 多選 → 混合題
    const singlesHtml = singles.map(qBlock).join("");
    const multisHtml = multis.map(qBlock).join("");
    let mixedHtml = "";
    mxs.forEach((m) => {
      mixedHtml += `<div class="exam-q"><div class="q-head">${subjChip(m.subject)}${levelChip(m.level)}${codeChips(m.codes)}<span class="muted small">${esc(m.id)}</span></div>
        <h3>${md(m.title.replace("混合題：", ""))}</h3><p>${stemHtml(m.intro)}</p>${qImage(m)}${dataTable(m.table, hlOn())}${tipsHtml(m, !S)}
        ${m.parts.map((p, i) => {
          n++;
          const key = `${m.id}#${i}`, val = ex.mixedText[key] || "";
          const self = (ex.selfScore || {})[key];
          return `<div class="mixed-part" id="eq-${n}"><div><span class="q-num">${n}.</span>${stemHtml(p.q)}<span class="muted">（${m.points[i]} 分）</span></div>
            ${S ? `<div class="ref"><div><strong>你的作答：</strong>${val ? esc(val).replace(/\n/g, "<br>") : `<span class="muted">（未作答）</span>`}</div>
              <div style="margin-top:6px"><strong>參考答案：</strong>${md(p.a)}</div>
              <div style="margin-top:6px"><strong>評分規準：</strong>${md(p.rubric)}</div>
              <div class="row" style="margin-top:8px"><label>自評得分 <input type="number" min="0" max="${m.points[i]}" step="1" data-self="${esc(key)}" value="${self ?? ""}" style="width:80px"> / ${m.points[i]}</label></div></div>`
            : `<textarea data-mx="${esc(key)}" placeholder="在此作答（交卷後對照參考答案自評）">${esc(val)}</textarea>`}
          </div>`;
        }).join("")}</div>`;
    });
    const autoScore = () => ex.items.reduce((a, it) => a + (qById[it.id] ? grade(qById[it.id], ex.answers[it.id]) * it.pts : 0), 0);
    const auto = autoScore();
    const selfSum = Object.values(ex.selfScore || {}).reduce((a, b) => a + (+b || 0), 0);
    const max = ex.items.reduce((a, it) => a + it.pts, 0) + mixedTotal;
    const singlePts = singles[0] ? singles[0].pts : 0, multiPts = multis[0] ? multis[0].pts : 0;
    let secNo = 0; // 章節編號依實際出現的部分遞增（只有混合題的試卷從「一」開始）
    const sec = () => ["一", "二", "三"][secNo++];
    app.innerHTML = `
      <div class="small"><a href="#/exam">模擬試題</a></div>
      <h1>${esc(ex.title)}</h1>
      ${hlBar()}
      ${S ? `<div class="card"><div class="score-big">${+(auto + selfSum).toFixed(1)} <span class="muted" style="font-size:1rem">/ ${max}</span></div>
        <div class="muted">選擇題 ${+auto.toFixed(1)} 分${mixedTotal ? `＋混合題自評 ${selfSum} 分（共 ${mixedTotal} 分）` : ""}・用時 ${Math.round((ex.end - ex.start) / 60000)} 分鐘</div>
        ${submitStatusHtml(ex.submitId)}
        <div class="row" style="margin-top:10px"><a class="btn" href="#/exam">回試卷列表</a><button class="btn" id="retake">重新作答</button><a class="btn" href="#/review">錯題本</a></div></div>`
      : `<p class="muted small">建議作答時間 ${ex.minutes} 分鐘。作答會自動暫存，重新整理頁面不會遺失。</p>`}
      <section class="card">
        ${singles.length ? `<div class="exam-sec"><h2 style="margin-top:0">${sec()}、單選題（每題 ${singlePts} 分，共 ${singlePts * singles.length} 分）</h2>${singlesHtml}</div>` : ""}
        ${multis.length ? `<div class="exam-sec"><h2>${sec()}、多選題（每題 ${multiPts} 分，共 ${multiPts * multis.length} 分）</h2>
          <p class="small muted">每題有 5 個選項，至少有 1 個正確。所有選項均答對得全部分數；答錯 1 個選項得 60%；答錯 2 個得 20%；答錯多於 2 個或未作答得 0 分。</p>${multisHtml}</div>` : ""}
        ${mxs.length ? `<div class="exam-sec"><h2>${sec()}、混合題（共 ${mixedTotal} 分）</h2>${mixedHtml}</div>` : ""}
      </section>
      <div class="sticky-bar">
        <div class="sheet">${Array.from({ length: n }, (_, i) => {
          const it = ex.items[i];
          let cls = "";
          if (it) {
            const a = ex.answers[it.id] || [];
            if (S) { const r = grade(qById[it.id], a); cls = r === 1 ? "r" : r > 0 ? "p" : "w"; } else if (a.length) cls = "done";
          }
          return `<a href="#eq-${i + 1}" class="${cls}" data-jump="${i + 1}">${i + 1}</a>`;
        }).join("")}</div>
        <span class="spacer"></span>
        ${S ? "" : `<span class="timer" id="timer"></span><button class="btn primary" id="submitExam">交卷</button>`}
      </div>`;

    if (!S) {
      ex.items.forEach((it, idx) => {
        const q = qById[it.id];
        if (!q) return;
        const picked = new Set(ex.answers[q.id] || []);
        bindOptions(q, picked, true, () => {
          ex.answers[q.id] = [...picked].sort();
          sessionSet("exam", ex);
          const a = app.querySelector(`.sheet a[data-jump="${idx + 1}"]`);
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
        ex.items.forEach((it) => qById[it.id] && recordAttempt(qById[it.id], grade(qById[it.id], ex.answers[it.id])));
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
    const wrongIds = Object.keys(store.wrong).filter((id) => qById[id]);
    const starIds = Object.keys(store.star).filter((id) => qById[id] && !store.wrong[id]);
    const group = (ids) => units.map((u) => ({ u, qs: ids.map((id) => qById[id]).filter((q) => q.unitId === u.id) })).filter((g) => g.qs.length);
    const listHtml = (ids, kind) => group(ids).map(({ u, qs }) => `<h3>${subjChip(u.subject)} ${esc(u.title)}（${qs.length}）</h3>${qs.map((q) => `
      <details class="card"><summary>${levelChip(q.level)} ${esc(plain(q.stem).slice(0, 70))}…</summary>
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
    const codeRows = Object.values(codeInfo).map((c) => ({ c, a: accuracyOf(c.questions) })).filter((x) => x.a.done)
      .sort((x, y) => x.a.correct / x.a.done - y.a.correct / y.a.done);
    const hbar = (label, a, href) => `<div class="hbar"><div>${href ? `<a href="${href}">${label}</a>` : label}</div>
      <div class="track" title="已作答 ${a.done}/${a.total}"><div class="fill" style="width:${a.done ? pct(a.correct, a.done) : 0}%"></div></div>
      <div class="val">${a.done ? pct(a.correct, a.done) + "%" : "—"}<span class="small">（${a.done}/${a.total}）</span></div></div>`;
    app.innerHTML = `
      <h1>學習紀錄</h1>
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
      a.download = `學測自然複習紀錄_${new Date().toISOString().slice(0, 10)}.json`;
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

  function notFound() {
    app.innerHTML = `<div class="empty card">找不到這個頁面。<a href="#/">回首頁</a></div>`;
  }

  // ---------- 路由 ----------
  function route() {
    const raw = location.hash.replace(/^#\/?/, "");
    const [path, qs] = raw.split("?");
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
    const params = parseQuery(qs);
    clearInterval(timerHandle);
    document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("active", a.dataset.nav === (parts[0] === "code" || parts[0] === "slides" ? "kb" : parts[0])));
    document.getElementById("nav").classList.remove("open");
    const keepScroll = parts[0] === "kb" && parts[2];
    deckState = null;
    document.body.classList.remove("presenting");
    if (document.fullscreenElement && parts[0] !== "slides") document.exitFullscreen().catch(() => {});
    switch (parts[0]) {
      case undefined: viewHome(); break;
      case "kb": parts[1] ? viewKbUnit(parts[1], parts[2]) : viewKbIndex(params); break;
      case "code": viewCode(parts[1]); break;
      case "slides": viewSlides(parts[1], parts[2]); break;
      case "practice": parts[1] === "run" ? viewPracticeRun() : viewPracticeSetup(params); break;
      case "exam":
        if (parts[1] === "run") viewExamRun();
        else if (parts[1] && parts[2]) startBankExam(parts[1], parts[2]);
        else viewExamList(params);
        break;
      case "review": viewReview(); break;
      case "stats": viewStats(); break;
      case "me": viewMe(); break;
      default: notFound();
    }
    const titles = { kb: "知識庫", slides: "投影片", code: "學習內容", practice: "刷題練習", exam: "模擬試題", review: "錯題本", stats: "學習紀錄", me: "我的資料" };
    document.title = (titles[parts[0]] ? titles[parts[0]] + "｜" : "") + D.title;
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
