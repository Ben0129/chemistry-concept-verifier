// 測試概念網絡與缺陷診斷（assets/concepts.js），並以瀏覽器走過概念圖、弱點診斷頁。
// 用法：node tools/test_concepts.js [截圖資料夾]
const path = require("path");
const fs = require("fs");
const assert = require("assert");
const CN = require("../assets/concepts.js");

const ROOT = path.resolve(__dirname, "..");
const SHOTS = process.argv[2];
const D = (() => { const w = {}; new Function("window", fs.readFileSync(path.join(ROOT, "assets/data.js"), "utf8"))(w); return w.SCI_DATA; })();
const terms = D.glossary.terms;
const byId = Object.fromEntries(terms.map((t) => [t.id, t]));

// A. 概念網絡
const G = CN.buildGraph(terms);
assert(G.edges.length > 500, "邊太少");
G.edges.forEach((e) => assert(byId[e.from] && byId[e.to], `邊指向不存在的名詞 ${e.from}→${e.to}`));
const sym = G.edges.filter((e) => e.type === "contrast").map((e) => [e.from, e.to].sort().join("|"));
assert.strictEqual(new Set(sym).size, sym.length, "易混淆的邊重複");
assert(CN.egoNodes(G, "chem-mole", 1).has("chem-molar-mass"));

// B. 掌握度
const allWrong = (id, last) => Object.fromEntries(byId[id].q.map((q) => [q, { n: 1, c: last === 1 ? 1 : 0, last }]));
let M = CN.mastery(terms, {});
assert(terms.every((t) => M[t.id].level === "none"), "沒有作答時應全部是未作答");
M = CN.mastery(terms, allWrong("chem-mole", 1));
assert.strictEqual(M["chem-mole"].level, "good");
assert.strictEqual(M["chem-mole"].score, 1);

// C. 診斷：莫耳質量答錯、先備「莫耳」也答錯 ⇒ 莫耳是根本缺口；莫耳答對 ⇒ 問題在本身
const att1 = { ...allWrong("chem-mole", 0), ...allWrong("chem-molar-mass", 0) };
let items = CN.diagnose(G, CN.mastery(terms, att1));
const mm = items.find((i) => i.id === "chem-molar-mass");
assert(mm, "莫耳質量應列為待加強");
assert(mm.roots.some((r) => r.id === "chem-mole"), "莫耳應是莫耳質量的根本缺口");
const molQs = new Set(byId["chem-mole"].q);
const att2 = { ...allWrong("chem-molar-mass", 0) };
Object.keys(att2).forEach((q) => { if (molQs.has(q)) delete att2[q]; });
Object.assign(att2, Object.fromEntries(byId["chem-mole"].q.filter((q) => !(q in att2)).map((q) => [q, { n: 1, c: 1, last: 1 }])));
items = CN.diagnose(G, CN.mastery(terms, att2));
const mm2 = items.find((i) => i.id === "chem-molar-mass");
if (mm2) assert(!mm2.roots.some((r) => r.id === "chem-mole"), "莫耳答對時不應列為根本缺口");
// 易混淆：強酸與弱酸都答錯
const att3 = { ...allWrong("chem-strong-acid", 0), ...allWrong("chem-weak-acid", 0) };
items = CN.diagnose(G, CN.mastery(terms, att3));
const sa = items.find((i) => i.id === "chem-strong-acid");
assert(sa && sa.confusions.includes("chem-weak-acid"), "強酸與弱酸都答錯時應提示可能混淆");
// 練習順序：先備在前
const plan = CN.studyPlan([mm], 1).map((p) => p.id);
assert(plan.includes("chem-mole") && plan.indexOf("chem-mole") < plan.indexOf("chem-molar-mass"), "建議順序應先練先備");

// D. 版面：固定種子、座標有限且在畫布內
const ids = terms.filter((t) => t.subject === "chem").map((t) => t.id);
const L1 = CN.layout(ids, G.edges, { width: 1000, height: 700 }), L2 = CN.layout(ids, G.edges, { width: 1000, height: 700 });
assert.deepStrictEqual(L1, L2, "版面應可重現");
Object.values(L1).forEach((p) => assert(isFinite(p.x) && isFinite(p.y) && p.x >= 0 && p.x <= 1000 && p.y >= 0 && p.y <= 700, "座標超出畫布"));
console.log(`A–D. 計算模組：通過（${terms.length} 個名詞、${G.edges.length} 條關係）`);

// E. 瀏覽器
(async () => {
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const URL = "file://" + path.join(ROOT, "index.html");
  await page.goto(URL + "#/diagnose");
  assert(await page.isVisible("text=還沒有作答紀錄"), "沒有紀錄時應顯示提示");
  // 放入模擬作答紀錄：化學計量相關答錯、其他隨機
  const att = { ...att1, ...att3 };
  terms.filter((t) => t.subject === "bio").forEach((t, i) => t.q.forEach((q) => (att[q] = att[q] || { n: 1, c: i % 3 ? 1 : 0, last: i % 3 ? 1 : 0 })));
  await page.evaluate((a) => localStorage.setItem("sci-review-v1", JSON.stringify({ attempts: a, exams: [], wrong: {}, star: {} })), att);
  await page.reload();
  const go = async (hash, shot) => { await page.goto(URL + hash); await page.waitForTimeout(200); if (SHOTS && shot) await page.screenshot({ path: path.join(SHOTS, shot + ".png") }); };
  await go("#/diagnose", "diagnose");
  assert(await page.locator(".diag-card").count() > 0, "應有診斷卡");
  assert(await page.isVisible(".diag-card >> text=根本缺口"), "應顯示根本缺口");
  await go("#/diagnose?s=chem");
  for (const s of D.subjects) await go(`#/map?s=${s.id}`, s.id === "chem" ? "map" : null);
  await go("#/map", "map-all");
  await go("#/map?s=chem&u=chem3&c=m", "map-unit");
  await page.click('.cmap .cn[data-id="chem-mole"]');
  assert(await page.isVisible("#mapInfo >> text=以它為中心"), "點節點應顯示資訊");
  await go("#/map?f=chem-molar-mass&c=m", "map-focus");
  await go("#/terms/chem-molar-mass", "term-diag");
  assert(await page.locator(".cmap-mini .cn").count() > 1, "名詞頁應有鄰近概念圖");
  for (const t of terms.slice(0, 60)) await go(`#/terms/${t.id}`);
  await go("#/stats");
  await browser.close();
  if (errors.length) { console.error("JS 錯誤：", errors.slice(0, 5)); process.exit(1); }
  console.log("E. 瀏覽器：通過（弱點診斷、概念圖各科／單元／中心、名詞頁鄰近圖）");
})().catch((e) => { console.error(e); process.exit(1); });
