// 題目分析測試：
//  A. assets/analyze.js 的標註、表格趨勢分析與讀題提示（含：對全部題目執行標註，確認不改動原文、不破壞 HTML）。
//  B. 瀏覽器：螢光筆與讀題提示出現、開關可切換、考試作答中不顯示表格趨勢分析、交卷後才顯示。
// 用法：node tools/test_analyze.js [截圖資料夾]   （需要 Playwright）
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..");
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "assets", "analyze.js"), "utf8"), ctx);
const A = ctx.window.SciAnalyze;
vm.runInContext(fs.readFileSync(path.join(ROOT, "assets", "data.js"), "utf8"), ctx);
const D = ctx.window.SCI_DATA;

// 與網站相同的標記轉換（簡化版）
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const md = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/_\{([^}]*)\}/g, "<sub>$1</sub>").replace(/\^\{([^}]*)\}/g, "<sup>$1</sup>");
const unmark = (h) => h.replace(/<mark class="hl hl-\w+" title="[^"]*">/g, "").replace(/<\/mark>/g, "");
const tags = (h) => (unmark(h).match(/<[^>]+>/g) || []).join("");
const marks = (h) => [...h.matchAll(/<mark class="hl hl-(\w+)"[^>]*>(.*?)<\/mark>/g)].map((m) => [m[1], m[2]]);

function unitTests() {
  let h = A.annotate(md("依反應式 2H_{2} ＋ O_{2} → 2H_{2}O，將 1.0 g 氫氣與 16 g 氧氣混合並完全反應，最多可生成多少克水？（原子量：H ＝ 1，O ＝ 16）"), "stem");
  assert.deepStrictEqual(marks(h).map((m) => m[0]), ["data", "data", "cond", "ask", "given"]);
  assert.ok(h.includes("2H<sub>2</sub>"), "化學式的下標不可被破壞");

  h = A.annotate(md("下列何者「不是」主要的溫室氣體？"), "stem");
  assert.ok(marks(h).some(([k, t]) => k === "neg" && t === "不是"));

  h = A.annotate(md("定溫下，將一定量的氣體由 2.0 L、1.0 atm 壓縮"), "stem");
  assert.deepStrictEqual(marks(h).map((m) => m[1]).slice(0, 2), ["定溫", "一定量"], "「一定量」應整個標為條件");

  h = A.annotate(md("某溶液 1.0 × 10^{−4} M 與 5 mol 的比較"), "stem");
  assert.ok(marks(h).some(([k, t]) => k === "data" && t === "1.0 × 10"));
  assert.ok(marks(h).some(([k, t]) => k === "data" && t === "5 mol"), "mol 不可被拆成 m");

  h = A.annotate(md("兩者的物理性質完全相同，所有同位素都一樣，也錯誤"), "option");
  assert.deepStrictEqual(marks(h).map((m) => m[0]), ["abs", "abs"], "選項只標絕對詞");

  h = A.annotate(md('名稱 <b> & "引號" 不是 3 g'), "stem");
  assert.strictEqual(unmark(h), md('名稱 <b> & "引號" 不是 3 g'), "跳脫字元與文字不可被改動");

  // 表格趨勢分析
  const ins = A.tableInsights([["時間（s）", "0", "30", "60", "120"], ["甲（mL）", "0", "40", "75", "130"], ["乙（mL）", "0", "150", "224", "224"]]);
  assert.ok(ins[0].includes("持續增加") && ins[1].includes("趨於定值 224"));
  assert.ok(A.tableInsights([["濃度（M）", "0", "0.2", "0.4", "0.6"], ["質量變化", "＋12%", "＋4%", "−3%", "−10%"]])[0].includes("由正變負"));
  assert.ok(A.tableInsights([["次數", "讀數"], ["1", "20.1"], ["2", "19.9"], ["3", "20.0"]])[0].includes("重複測量"));
  assert.ok(A.tableInsights([["物質", "20 °C", "40 °C", "60 °C"], ["NaCl", "36", "36.6", "37.3"]])[0].includes("變化幅度很小"));
  assert.deepStrictEqual(Array.from(A.tableInsights([["樣本", "Ct"], ["甲", "25"], ["乙", "35"]])), [], "少於 3 個數據不分析");

  // 讀題提示
  const tips = Array.from(A.tipsFor({ type: "多選", stem: "下列敘述何者錯誤？距離 7200 km，速度 200 m/s", options: ["一定", "b", "c", "d", "e"] }));
  assert.ok(tips.some((t) => t.includes("否定問法")) && tips.some((t) => t.includes("多選題")) && tips.some((t) => t.includes("km、m")) && tips.some((t) => t.includes("絕對詞")));

  // 對全站所有題目執行：不改動原文、不破壞 HTML、標記成對、表格分析不出錯
  let n = 0, nMarks = 0;
  const check = (s, mode) => {
    const raw = md(s), out = A.annotate(raw, mode);
    assert.strictEqual(unmark(out), raw, "標註改動了原文：" + s.slice(0, 40));
    assert.strictEqual(tags(out), tags(raw));
    assert.strictEqual((out.match(/<mark /g) || []).length, (out.match(/<\/mark>/g) || []).length);
    n++; nMarks += marks(out).length;
  };
  D.subjects.forEach((sub) => sub.questions.forEach((f) => f.banks.forEach((b) => {
    (b.groups || []).forEach((g) => { check(g.intro, "stem"); A.tableInsights(g.table); A.tipsFor(g); });
    b.questions.forEach((q) => { check(q.stem, "stem"); q.options.forEach((o) => check(o, "option")); A.tableInsights(q.table); A.tipsFor(q); });
    if (b.mixed) { check(b.mixed.intro, "stem"); b.mixed.parts.forEach((p) => check(p.q, "stem")); A.tableInsights(b.mixed.table); A.tipsFor(b.mixed); }
  })));
  // 全真模擬試題：第貳部分的小題可能是選擇題或非選擇題
  D.subjects.forEach((sub) => (sub.mocks || []).forEach((mk) => {
    const choice = (q) => { check(q.stem, "stem"); q.options.forEach((o) => check(o, "option")); A.tableInsights(q.table); A.tipsFor(q); };
    [...mk.groups, ...mk.mixeds].forEach((g) => { check(g.intro, "stem"); A.tableInsights(g.table); A.tipsFor(g); });
    mk.questions.forEach(choice);
    mk.mixeds.forEach((m) => m.parts.forEach((p) => (p.options ? choice(p) : check(p.q, "stem"))));
  }));
  console.log(`A. 分析模組單元測試：通過（全站 ${n} 段文字、${nMarks} 個標註，原文與 HTML 結構皆未改動）`);
}

async function browserTests() {
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  const URL = "file://" + path.join(ROOT, "index.html");
  try {
    // 化學三難卷第 6 題附有反應速率的表格
    await page.goto(URL + "#/exam/chem3/H");
    await page.waitForSelector("#submitExam");
    assert.ok(await page.$("mark.hl-neg, mark.hl-ask"), "題幹應有螢光標註");
    assert.ok(await page.$(".hl-legend"), "應顯示顏色說明");
    assert.ok(await page.$(".tips"), "應顯示讀題提示");
    assert.strictEqual(await page.$(".insights"), null, "考試作答中不應顯示表格趨勢分析");
    if (process.argv[2]) await page.screenshot({ path: path.join(process.argv[2], "analysis-exam.png") });

    await page.click("[data-hl-toggle]");
    assert.strictEqual(await page.$("mark.hl"), null, "關閉後不應有標註");
    assert.strictEqual(await page.$(".tips"), null);
    await page.click("[data-hl-toggle]");
    assert.ok(await page.$("mark.hl"), "重新開啟後應有標註");

    for (const o of await page.$$(".opts")) await (await o.$(".opt")).click();
    await page.click("#submitExam");
    await page.waitForSelector(".score-big");
    assert.ok(await page.$(".insights"), "交卷後應顯示表格趨勢分析");
    const allIns = (await page.$$eval(".insights", (els) => els.map((e) => e.textContent))).join(" ");
    assert.ok(allIns.includes("趨於定值"), "反應速率表應被分析出「趨於定值」");

    // 練習頁與錯題本也有工具列
    await page.goto(URL + "#/practice");
    await page.click("#pf button[type=submit]");
    await page.waitForSelector(".hl-bar");
    await page.goto(URL + "#/review");
    await page.waitForSelector(".hl-bar");

    // 知識庫說明頁
    await page.goto(URL + "#/kb/int3/int3-t6");
    assert.ok((await page.textContent("#int3-t6")).includes("看刻度"));

    // 手機寬度無水平捲動
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL + "#/exam/chem3/H");
    await page.waitForSelector("#submitExam");
    assert.ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "手機寬度出現水平捲動");
    if (process.argv[2]) await page.screenshot({ path: path.join(process.argv[2], "analysis-mobile.png") });

    assert.deepStrictEqual(errors, [], "不應有 JS 錯誤");
    console.log("B. 瀏覽器測試：通過（標註、開關、考試中隱藏趨勢分析、交卷後顯示、手機版）");
  } finally {
    await browser.close();
  }
}

unitTests();
browserTests().catch((e) => { console.error("失敗：", e.message); process.exit(1); });
