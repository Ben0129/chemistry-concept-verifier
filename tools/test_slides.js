// 知識庫投影片測試：
//  A. assets/slides.js 的分頁：每個單元的內容（重點、表格、公式、迷思、考點）都出現在投影片上且只出現一次，
//     每張內文的估計高度都放得進版面，頁碼連續。
//  B. slides/*.pptx 與目前的知識庫一致（呼叫 python3 tools/build_slides.py --check）。
//  C. 瀏覽器：從知識庫進入投影片播放、鍵盤換頁、跳頁、結束；逐張檢查全部投影片內文沒有超出版面；手機寬度。
// 用法：node tools/test_slides.js [截圖資料夾]   （C 需要 Playwright）
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "assets", "data.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "assets", "slides.js"), "utf8"), ctx);
const D = ctx.window.SCI_DATA;
const S = ctx.window.SciSlides;
const units = [];
D.subjects.forEach((s) => s.knowledge.forEach((u) => units.push([s, u])));

function deckTests() {
  let n = 0;
  for (const [s, u] of units) {
    const deck = JSON.parse(JSON.stringify(S.buildDeck(u, s)));
    n += deck.length;
    assert.strictEqual(deck[0].kind, "title");
    assert.strictEqual(deck[deck.length - 1].kind, "end");
    deck.forEach((x, i) => {
      assert.strictEqual(x.index, i + 1);
      assert.strictEqual(x.total, deck.length);
      assert.ok(x.titlePt >= 22, `${u.id} 第 ${i + 1} 張標題字級太小`);
      if (x.bodyH != null) assert.ok(x.bodyH <= S.GEOM.body.h + 1e-9, `${u.id} 第 ${i + 1} 張內文超出版面`);
      if (x.kind === "table") assert.ok(x.pt >= 11 && Math.abs(x.widths.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    });
    // 每項內容恰好出現一次、順序不變
    const flat = (kind, pick) => deck.filter((x) => x.kind === kind && x.topicId).flatMap((x) => x.items.map((it) => x.topicId + "|" + pick(it)));
    const want = (key, pick) => JSON.parse(JSON.stringify(u.topics.flatMap((t) => (t[key] || []).map((it) => t.id + "|" + pick(it)))));
    assert.deepStrictEqual(flat("bullets", (x) => x), want("points", (x) => x), `${u.id} 重點不完整`);
    assert.deepStrictEqual(flat("formulas", (x) => x.name + x.expr), want("formulas", (x) => x.name + x.expr), `${u.id} 公式不完整`);
    assert.deepStrictEqual(flat("mis", (x) => x.wrong + x.right), want("misconceptions", (x) => x.wrong + x.right), `${u.id} 迷思不完整`);
    assert.deepStrictEqual(flat("tips", (x) => x), want("exam_tips", (x) => x), `${u.id} 考點不完整`);
    const rows = (x) => x.rows.slice(1).map((r) => r.join("|"));
    for (const t of u.topics.filter((t) => t.table)) {
      const got = deck.filter((x) => x.kind === "table" && x.topicId === t.id).flatMap(rows);
      assert.deepStrictEqual(got, JSON.parse(JSON.stringify(t.table.slice(1).map((r) => r.join("|")))), `${t.id} 表格不完整`);
    }
    assert.strictEqual(deck.filter((x) => x.kind === "agenda").flatMap((x) => x.items).length, u.topics.length);
  }
  console.log(`A. 分頁測試：通過（${units.length} 個單元、${n} 張投影片，內容完整、版面估算皆放得下）`);
  return n;
}

function pptTests() {
  const out = execFileSync("python3", [path.join(ROOT, "tools", "build_slides.py"), "--check"], { encoding: "utf8" });
  console.log("B. PPT 檔：通過（" + out.trim().split("\n").pop() + "）");
}

async function browserTests(total) {
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const URL = "file://" + path.join(ROOT, "index.html");
  const shots = process.argv[2];
  try {
    await page.goto(URL + "#/kb/chem2");
    const ppt = await page.getAttribute('a[download][href$=".pptx"]', "href");
    assert.ok(fs.existsSync(path.join(ROOT, ppt)), "下載連結指向的 PPT 檔不存在：" + ppt);
    await page.click('a[href="#/slides/chem2"]');
    await page.waitForSelector(".sl-title, .sl-cover-title");
    assert.ok(await page.evaluate(() => document.body.classList.contains("presenting")));
    assert.ok(!(await page.isVisible(".topbar")), "播放時應隱藏上方選單");

    await page.keyboard.press("ArrowRight");
    assert.ok((await page.evaluate(() => location.hash)).endsWith("/chem2/2"));
    assert.strictEqual((await page.textContent(".sl-title")).trim(), "本單元主題");
    await page.keyboard.press("End");
    const last = await page.evaluate(() => location.hash);
    assert.ok(await page.$(".sl-end"), "End 應跳到最後一張");
    await page.keyboard.press("ArrowRight");
    assert.strictEqual(await page.evaluate(() => location.hash), last, "最後一張不可再往後");
    await page.keyboard.press("Home");
    assert.ok(await page.$(".sl-cover"));
    await page.selectOption("#deckJump", "5");
    assert.ok((await page.evaluate(() => location.hash)).endsWith("/chem2/5"));
    await page.click("#deckPrev");
    assert.ok((await page.evaluate(() => location.hash)).endsWith("/chem2/4"));
    // 重新整理後停在同一張
    await page.reload();
    await page.waitForSelector(".sl");
    assert.strictEqual(await page.textContent("#deckCount"), "4 / 18");
    if (shots) await page.screenshot({ path: path.join(shots, "slides-table.png") });

    await page.keyboard.press("Escape");
    await page.waitForSelector(".kb-layout");
    assert.ok((await page.evaluate(() => location.hash)) === "#/kb/chem2", "Esc 應回到知識庫");
    assert.ok(await page.isVisible(".topbar"), "結束播放後應恢復選單");

    // 逐張檢查：在網頁字型下，內文不超出版面（自動縮小的比例 --k 不低於 0.85）
    let checked = 0, shrunk = [];
    for (const [, u] of units) {
      await page.goto(URL + `#/slides/${u.id}/1`);
      await page.waitForSelector(".sl");
      const n = await page.evaluate(() => +document.getElementById("deckCount").textContent.split("/")[1]);
      for (let i = 1; i <= n; i++) {
        if (i > 1) await page.keyboard.press("ArrowRight");
        const r = await page.evaluate(() => {
          const b = document.querySelector(".sl-body");
          const t = document.querySelector(".sl-title");
          return { k: b ? +(b.style.getPropertyValue("--k") || 1) : 1, over: b ? b.scrollHeight > b.clientHeight + 1 : false,
            titleOver: t ? t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1 : false };
        });
        assert.ok(!r.over, `${u.id} 第 ${i} 張縮小後仍超出版面`);
        assert.ok(!r.titleOver, `${u.id} 第 ${i} 張標題超出版面`);
        if (r.k < 1) shrunk.push(`${u.id}#${i}(${r.k})`);
        assert.ok(r.k >= 0.85, `${u.id} 第 ${i} 張需要縮小到 ${r.k}，請調整 slides.js 的估算`);
        checked++;
      }
    }
    assert.strictEqual(checked, total);

    // 手機寬度：投影片縮放到螢幕內，無水平捲動
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(URL + "#/slides/int3/3");
    await page.waitForSelector(".sl");
    const box = await page.evaluate(() => { const r = document.getElementById("deckSlide").getBoundingClientRect(); return { w: r.width, h: r.height, right: r.right }; });
    assert.ok(box.right <= 391 && Math.abs(box.w / box.h - 16 / 9) < 0.02, "手機上投影片應維持 16:9 並在畫面內");
    assert.ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "手機寬度出現水平捲動");
    if (shots) await page.screenshot({ path: path.join(shots, "slides-mobile.png") });

    assert.deepStrictEqual(errors, [], "不應有 JS 錯誤");
    console.log(`C. 瀏覽器測試：通過（進入／換頁／跳頁／重新整理／結束；全部 ${checked} 張內文不超出版面${shrunk.length ? `，${shrunk.length} 張微縮：${shrunk.join(" ")}` : ""}；手機版）`);
  } finally {
    await browser.close();
  }
}

const total = deckTests();
pptTests();
browserTests(total).catch((e) => { console.error("失敗：", e.message); process.exit(1); });
