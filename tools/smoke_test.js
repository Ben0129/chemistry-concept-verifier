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
  // 學測考古題專區：兩種課綱分頁，勾選做完並記錄分數後重新整理仍保留
  if (data.pastExams) {
    await go("#/past", "past");
    await page.check("[data-pid] [data-done] >> nth=0");
    await page.fill("[data-pid] [data-score] >> nth=1", "72.5");
    await page.dispatchEvent("[data-pid] [data-score] >> nth=1", "change");
    await go("#/past");
    const kept = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("sci-review-v1")).past).length);
    if (kept !== 2) errors.push(`考古題紀錄沒有保存（${kept}）`);
    await go("#/past?c=old", "past-old");
    if ((await page.$$("li[data-pid]")).length !== data.pastExams.exams.filter((e) => e.curriculum === "old").length) errors.push("舊課綱年度數不符");
    // 站內作答的歷屆試題：題號依卷面、交卷後顯示分數與非選擇題的參考答案
    for (const pp of data.pastExams.papers || []) {
      await page.evaluate(() => sessionStorage.clear());
      await go(`#/past/${pp.id}`, "paper");
      await page.waitForSelector("#submitExam");
      const nums = await page.$$eval(".sheet a", (x) => x.map((a) => +a.textContent));
      if (nums.length !== pp.items.length || nums.some((v, i) => v !== i + 1)) errors.push(`${pp.id} 答案卡題號不符`);
      const first = pp.items.find((x) => x.kind === "choice");
      await page.click(`#eq-${first.num} .opt[data-l="${first.answer[0]}"]`);
      await page.click("#submitExam");
      await page.waitForSelector(".score-big");
      const total = pp.items.reduce((a, x) => a + (x.kind === "choice" ? x.pts : x.parts.reduce((b, y) => b + y.points, 0)), 0);
      if (!(await page.textContent(".score-big")).includes(`/ ${total}`)) errors.push(`${pp.id} 滿分不是 ${total}`);
      const nParts = pp.items.filter((x) => x.kind !== "choice").reduce((a, x) => a + x.parts.length, 0);
      if ((await page.$$("input[data-self]")).length !== nParts) errors.push(`${pp.id} 非選擇題小題數不符`);
      await page.evaluate(() => sessionStorage.clear());
    }
    await page.evaluate(() => localStorage.clear());
  }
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
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) errors.push("手機寬度出現水平捲動");

  await browser.close();
  if (errors.length) {
    console.error("失敗：\n" + errors.join("\n"));
    process.exit(1);
  }
  console.log(`通過：${data.subjects.length} 科、知識庫 ${units.length} 單元、${codes.length} 個代碼頁、${nQ} 題選擇題`);
})();
