// 網站冒煙測試：以 file:// 開啟 index.html，走過每個頁面並模擬作答，有 JS 錯誤即失敗。
// 用法：node tools/smoke_test.js [截圖資料夾]
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const URL = "file://" + path.join(ROOT, "index.html");
const SHOTS = process.argv[2];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("dialog", (d) => d.accept());
  const go = async (hash, shot) => {
    await page.goto(URL + hash);
    await page.waitForTimeout(150);
    if (SHOTS && shot) await page.screenshot({ path: path.join(SHOTS, shot + ".png"), fullPage: false });
  };
  const data = await (async () => { await page.goto(URL); return page.evaluate(() => window.SCI_DATA); })();

  await go("#/", "home");
  await go("#/kb", "kb");
  await go("#/kb?q=莫耳");
  const units = data.subjects.flatMap((s) => s.knowledge);
  const codes = data.subjects.flatMap((s) => s.curriculum.codes);
  const files = data.subjects.flatMap((s) => s.questions);
  for (const s of data.subjects) { await go(`#/kb?s=${s.id}`, `kb-${s.id}`); await go(`#/exam?s=${s.id}`); await go(`#/practice?s=${s.id}`); }
  for (const u of units) await go(`#/kb/${u.id}`, u.id === "phys3" ? "kb-unit" : null);
  for (const c of codes) await go(`#/code/${encodeURIComponent(c.code)}`);
  // 名詞辭庫：各檢視方式、搜尋、每個名詞的頁面
  if (data.glossary) {
    await go("#/terms", "terms");
    for (const v of ["index", "en", "check"]) await go(`#/terms?v=${v}`, `terms-${v}`);
    for (const s of data.subjects) await go(`#/terms?s=${s.id}`);
    await go("#/terms?q=莫耳");
    for (const t of data.glossary.terms) await go(`#/terms/${encodeURIComponent(t.id)}`, t.id === "chem-mole" ? "term" : null);
    const withQ = data.glossary.terms.find((t) => t.q.length);
    if (withQ) { await go(`#/practice?terms=${withQ.id}`); await page.waitForSelector(".opt"); }
  }

  const nQ = files.reduce((a, f) => a + f.banks.reduce((b, k) => b + k.questions.length, 0), 0);
  if (nQ) {
    // 刷題：作答 5 題
    await go("#/practice", "practice-setup");
    await page.click("#pf button[type=submit]");
    for (let i = 0; i < 5; i++) {
      await page.click(".opt >> nth=0");
      await page.click("#submit");
      if (i === 0 && SHOTS) await page.screenshot({ path: path.join(SHOTS, "practice-answer.png") });
      await page.click("#next");
    }
    // 每份單元試卷：作答後交卷
    for (const f of files) {
      for (const b of f.banks) {
        await go(`#/exam/${f.unit_id}/${encodeURIComponent(b.key)}`);
        await page.waitForSelector("#submitExam");
        if (b.groups && b.groups.length) {
          // 題組：每組情境完整顯示一次，其餘題目只放「見第 n 題」的摺疊連結
          const full = await page.$$eval(".exam-q .q-group:not(.ref)", (els) => els.length);
          const refs = await page.$$eval(".exam-q .q-group.ref", (els) => els.length);
          const members = b.questions.filter((q) => q.group).length;
          if (full !== b.groups.length || refs !== members - b.groups.length) throw new Error(`${f.unit_id}/${b.key} 題組顯示錯誤：完整 ${full}、參照 ${refs}`);
        }
        const opts = await page.$$(".opts");
        for (const o of opts) await (await o.$(".opt")).click();
        await page.click("#submitExam");
        await page.waitForSelector(".score-big");
      }
    }
    // 分科測驗全真模擬試題：切換到分科測驗，逐回作答；作答區塊數、圖與滿分都要正確
    for (const s of data.subjects.filter((x) => (x.mocks || []).length)) {
      await go(`#/mode/${s.exam}`);
      await go(`#/exam?s=${s.id}`, `mock-list-${s.id}`);
      for (const mk of s.mocks) {
        await go(`#/exam/mock/${mk.id}`);
        await page.waitForSelector("#submitExam");
        const choices = mk.questions.length + mk.mixeds.reduce((a, m) => a + m.parts.filter((p) => p.options).length, 0);
        const opts = await page.$$(".opts");
        if (opts.length !== choices) throw new Error(`${mk.id} 選擇題顯示 ${opts.length} 題，應為 ${choices} 題`);
        const broken = await page.$$eval("img", (els) => els.filter((e) => !e.complete || !e.naturalWidth).map((e) => e.getAttribute("src")));
        if (broken.length) throw new Error(`${mk.id} 圖檔無法顯示：${broken.join("、")}`);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `mock-${mk.id}.png`), fullPage: true });
        const answers = [...mk.questions, ...mk.mixeds.flatMap((m) => m.parts.filter((p) => p.options))].map((q) => q.answer);
        for (let i = 0; i < opts.length; i++) for (const c of answers[i]) await (await opts[i].$$(".opt"))["ABCDE".indexOf(c)].click();
        await page.click("#submitExam");
        await page.waitForSelector(".score-big");
        const written = mk.mixeds.reduce((a, m) => a + m.parts.filter((p) => !p.options).reduce((b, p) => b + p.pts, 0), 0);
        const score = await page.textContent(".score-big");
        if (!score.includes(String(100 - written))) throw new Error(`${mk.id} 選擇題全對應得 ${100 - written} 分，畫面為 ${score}`);
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `mock-${mk.id}-result.png`) });
      }
    }
    await go("#/review", "review-ast");
    await go("#/stats", "stats-ast");
    await go("#/mode/gsat");
    await go("#/exam", "exam-list");
    await page.click("#mixf button[type=submit]");
    await page.waitForSelector("#submitExam");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "exam-mix.png") });
    await page.click("#submitExam");
    await page.waitForSelector(".score-big");
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "exam-result.png") });
    await go("#/review", "review");
    await go("#/stats", "stats");
  }
  // 手機寬度
  await page.setViewportSize({ width: 390, height: 844 });
  await go("#/kb/chem4", "mobile-kb");
  const checkWidth = async (where) => {
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) errors.push(`手機寬度出現水平捲動：${where}`);
  };
  await checkWidth("chem4 知識庫");
  for (const s of data.subjects.filter((x) => (x.mocks || []).length)) for (const mk of s.mocks) {
    await go(`#/exam/mock/${mk.id}`, mk.id === "abio-A1" ? "mobile-mock" : null);
    await checkWidth(mk.id);
  }

  await browser.close();
  if (errors.length) {
    console.error("失敗：\n" + errors.join("\n"));
    process.exit(1);
  }
  console.log(`通過：${data.subjects.length} 科、知識庫 ${units.length} 單元、${codes.length} 個代碼頁、${nQ} 題選擇題、${data.subjects.reduce((a, s) => a + (s.mocks || []).length, 0)} 回分科測驗模擬試題`);
})();
