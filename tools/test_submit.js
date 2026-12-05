// 成績回傳系統測試：
//  A. 在模擬的 Google 試算表環境中執行 google-apps-script/Code.gs，檢查寫入、更新、去重、驗證與公式注入防護。
//  B. 啟動本機伺服器（同樣執行 Code.gs），用瀏覽器實際走過：填寫學生資料、交卷、自評更新、練習、離線重送。
// 用法：node tools/test_submit.js   （需要 Playwright）
const fs = require("fs");
const http = require("http");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..");
const CODE = fs.readFileSync(path.join(ROOT, "google-apps-script", "Code.gs"), "utf8");

// ---------- 模擬 Google Apps Script 環境 ----------
function makeGas(props) {
  const sheets = new Map();
  class Sheet {
    constructor(name) { this.name = name; this.rows = []; this.frozen = 0; }
    getLastRow() { return this.rows.length; }
    appendRow(a) { this.rows.push(a.slice()); }
    get(r, c) { return (this.rows[r - 1] || [])[c - 1]; }
    set(r, c, v) { while (this.rows.length < r) this.rows.push([]); this.rows[r - 1][c - 1] = v; }
    setFrozenRows(n) { this.frozen = n; }
    getRange(r, c, nr = 1, nc = 1) {
      const sh = this;
      return {
        setValues(vals) {
          assert.strictEqual(vals.length, nr, "setValues 列數不符");
          vals.forEach((row, i) => { assert.strictEqual(row.length, nc, "setValues 欄數不符"); row.forEach((v, j) => sh.set(r + i, c + j, v)); });
        },
        createTextFinder(text) {
          let entire = false;
          return {
            matchEntireCell(b) { entire = b; return this; },
            findNext() {
              for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
                const v = String(sh.get(r + i, c + j) ?? "");
                if (entire ? v === text : v.includes(text)) return { getRow: () => r + i };
              }
              return null;
            },
          };
        },
      };
    }
  }
  const ss = { getSheetByName: (n) => sheets.get(n) || null, insertSheet: (n) => { const s = new Sheet(n); sheets.set(n, s); return s; } };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  // 以 JSON 轉回主環境的陣列（VM 內建立的陣列原型不同，deepStrictEqual 會判為不相等）
  const rows = (name) => (sheets.get(name) ? JSON.parse(JSON.stringify(sheets.get(name).rows.slice(1))) : []);
  return {
    sheets, rows,
    post: (body) => JSON.parse(ctx.doPost({ postData: { contents: typeof body === "string" ? body : JSON.stringify(body) } }).text),
    get: () => JSON.parse(ctx.doGet({}).text),
  };
}

const student = { className: "301", seat: "12", name: "王小明" };
const detail = (i, ratio) => ({ qid: "chem1-E0" + i, subject: "化學", unit: "物質的組成", code: "CAb-Vc-2", level: "易", type: "單選", picked: "B", answer: "B", ratio });

// ---------- A. 單元測試 ----------
function unitTests() {
  const g = makeGas({ CLASS_CODE: "abc123" });
  assert.strictEqual(g.get().ok, true, "doGet 應回傳 ok");
  assert.match(g.post("not json").error, /格式錯誤/);
  assert.match(g.post({ token: "wrong", student, type: "exam", id: "abcdefgh12" }).error, /班級代碼/);
  assert.match(g.post({ token: "abc123", student: { className: "301", seat: "", name: "x" }, type: "exam", id: "abcdefgh12" }).error, /請填寫/);
  assert.match(g.post({ token: "abc123", student, type: "exam", id: "bad id!" }).error, /編號/);
  assert.match(g.post({ token: "abc123", student, type: "hack", id: "abcdefgh12" }).error, /未知/);

  // 第一次交卷：一列考試紀錄＋明細
  let r = g.post({ token: "abc123", student, type: "exam", id: "exam000001", examId: "chem1/E", title: "化學・物質的組成（易）",
    autoScore: 64, selfScore: 0, max: 100, durationSec: 1500, details: [detail(1, 1), detail(2, 0), detail(3, 0.6)] });
  assert.deepStrictEqual(r, { ok: true });
  assert.strictEqual(g.rows("考試紀錄").length, 1);
  const examRow = g.rows("考試紀錄")[0];
  assert.deepStrictEqual(examRow.slice(1, 12), ["301", "12", "王小明", "化學・物質的組成（易）", "chem1/E", 64, 0, 64, 100, 64, 25]);
  assert.strictEqual(examRow[12], "exam000001");
  assert.strictEqual(g.rows("作答明細").length, 3);
  assert.strictEqual(g.sheets.get("考試紀錄").frozen, 1, "標題列應凍結");
  assert.deepStrictEqual(Array.from(g.sheets.get("考試紀錄").rows[0].slice(0, 4)), ["回傳時間", "班級", "座號", "姓名"]);

  // 同一編號重送（改了自評）：更新同一列，不新增明細
  r = g.post({ token: "abc123", student, type: "exam", id: "exam000001", examId: "chem1/E", title: "化學・物質的組成（易）",
    autoScore: 64, selfScore: 20, max: 100, durationSec: 1500, details: [] });
  assert.strictEqual(r.updated, true);
  assert.strictEqual(g.rows("考試紀錄").length, 1);
  assert.deepStrictEqual(g.rows("考試紀錄")[0].slice(7, 11), [20, 84, 100, 84]);
  assert.strictEqual(g.rows("作答明細").length, 3);

  // 練習重送：不重複
  const prac = { token: "abc123", student, type: "practice", id: "prac000001", title: "自選練習", count: 2, correctCount: 1, percent: 50, details: [detail(4, 1), detail(5, 0)] };
  assert.deepStrictEqual(g.post(prac), { ok: true });
  assert.strictEqual(g.post(prac).duplicate, true);
  assert.strictEqual(g.rows("練習紀錄").length, 1);
  assert.strictEqual(g.rows("作答明細").length, 5);

  // 公式注入防護與長度限制
  g.post({ token: "abc123", student: { className: "301", seat: "1", name: '=HYPERLINK("http://x","y")' }, type: "practice", id: "prac000002", title: "+SUM(A1)", count: 1, correctCount: 1, percent: 100 });
  const pr = g.rows("練習紀錄")[1];
  assert.ok(pr[3].startsWith("'="), "姓名開頭的 = 應被跳脫");
  assert.ok(pr[4].startsWith("'+"), "標題開頭的 + 應被跳脫");
  assert.ok(pr[3].length <= 31);

  // 明細數量上限
  const many = Array.from({ length: 200 }, (_, i) => detail(i, 1));
  g.post({ token: "abc123", student, type: "practice", id: "prac000003", title: "大量", count: 200, correctCount: 200, percent: 100, details: many });
  assert.strictEqual(g.rows("作答明細").length, 5 + 80, "明細應限制在 80 筆");

  // 未設定 CLASS_CODE 時不檢查代碼
  const open = makeGas({});
  assert.deepStrictEqual(open.post({ student, type: "practice", id: "prac000009", title: "t", count: 1, correctCount: 1, percent: 100 }), { ok: true });
  console.log("A. Apps Script 單元測試：通過");
}

// ---------- B. 端對端測試 ----------
async function e2e() {
  const { chromium } = require("playwright");
  const g = makeGas({ CLASS_CODE: "abc123" });
  let failMode = false, posts = 0;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    const cors = { "Access-Control-Allow-Origin": "*" };
    if (u.pathname === "/exec") {
      if (failMode) { res.writeHead(500, { "Content-Type": "text/html" }); res.end("<html>error</html>"); return; }
      if (req.method === "GET") { res.writeHead(200, { ...cors, "Content-Type": "application/json" }); res.end(JSON.stringify(g.get())); return; }
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => { posts++; res.writeHead(200, { ...cors, "Content-Type": "application/json" }); res.end(JSON.stringify(g.post(body))); });
      return;
    }
    if (u.pathname === "/assets/config.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" });
      res.end(`window.SCI_CONFIG = { submitUrl: "http://127.0.0.1:${server.address().port}/exec" };`);
      return;
    }
    const file = path.join(ROOT, decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" }[path.extname(file)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  const waitFor = async (fn, msg, ms = 5000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return; await page.waitForTimeout(100); } throw new Error("等待逾時：" + msg); };
  const takeExam = async (uid, key) => {
    await page.goto(base + `#/exam/${uid}/${key}`);
    await page.waitForSelector("#submitExam");
    for (const o of await page.$$(".opts")) await (await o.$(".opt")).click();
    await page.click("#submitExam");
    await page.waitForSelector(".score-big");
  };

  try {
    // 1. 未填資料：首頁提示，交卷後顯示需要填寫
    await page.goto(base + "#/");
    assert.ok((await page.textContent("#app")).includes("老師已開啟成績回傳"), "首頁應提示填寫學生資料");
    await takeExam("chem1", "E");
    assert.ok((await page.textContent(".submit-status")).includes("尚未填寫學生資料"));
    assert.strictEqual(posts, 0, "未填資料時不應送出");

    // 2. 代碼錯誤：被拒絕並顯示原因
    await page.goto(base + "#/me");
    await page.fill("input[name=className]", "301");
    await page.fill("input[name=seat]", "12");
    await page.fill("input[name=name]", "王小明");
    await page.fill("input[name=token]", "wrong");
    await page.click("#mef button[type=submit]");
    await page.waitForFunction(() => document.querySelector("#sendList").textContent.includes("班級代碼不正確"));
    assert.strictEqual(g.rows("考試紀錄").length, 0);

    // 3. 修正代碼：自動補傳
    await page.fill("input[name=token]", "abc123");
    await page.click("#mef button[type=submit]");
    await waitFor(() => g.rows("考試紀錄").length === 1, "考試紀錄寫入");
    await page.waitForFunction(() => document.querySelector("#sendList").textContent.includes("已回傳"));
    const nDetail = g.rows("作答明細").length;
    assert.strictEqual(nDetail, 11, "化學一易卷應有 11 筆作答明細");
    assert.deepStrictEqual(g.rows("考試紀錄")[0].slice(1, 4), ["301", "12", "王小明"]);
    await page.click("#testConn");
    await page.waitForFunction(() => document.querySelector("#meMsg").textContent.includes("可以連到"));

    // 4. 修改混合題自評：同一列更新
    await page.goto(base + "#/exam/run");
    await page.waitForSelector("input[data-self]");
    assert.ok((await page.textContent(".submit-status")).includes("已回傳"));
    await page.fill("input[data-self] >> nth=0", "8");
    await page.dispatchEvent("input[data-self] >> nth=0", "change");
    await waitFor(() => g.rows("考試紀錄")[0][7] === 8, "自評分數更新");
    assert.strictEqual(g.rows("考試紀錄").length, 1, "自評更新不應新增列");
    assert.strictEqual(g.rows("作答明細").length, nDetail, "自評更新不應新增明細");

    // 5. 練習：結束時回傳一次
    await page.goto(base + "#/practice");
    await page.selectOption("select[name=count]", "10");
    await page.click("#pf button[type=submit]");
    for (let i = 0; i < 10; i++) { await page.click(".opt >> nth=0"); await page.click("#submit"); await page.click("#next"); }
    await page.waitForSelector(".score-big");
    await waitFor(() => g.rows("練習紀錄").length === 1, "練習紀錄寫入");
    assert.strictEqual(g.rows("練習紀錄")[0][5], 10);
    assert.strictEqual(g.rows("作答明細").length, nDetail + 10);
    await page.reload();
    await page.waitForSelector(".score-big");
    await page.waitForTimeout(800);
    assert.strictEqual(g.rows("練習紀錄").length, 1, "重新整理結果頁不應重複回傳");

    // 6. 伺服器故障：保留在佇列，恢復後重送
    failMode = true;
    await takeExam("chem2", "E");
    await page.waitForFunction(() => document.querySelector(".submit-status").textContent.includes("回傳失敗"));
    assert.strictEqual(g.rows("考試紀錄").length, 1);
    failMode = false;
    await page.goto(base + "#/me");
    await page.click("#resend");
    await waitFor(() => g.rows("考試紀錄").length === 2, "重送後寫入");
    await page.waitForFunction(() => document.querySelector("#sendList").textContent.includes("沒有待回傳"));

    // 7. 手機寬度無水平捲動
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(base + "#/me");
    assert.ok(!(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), "手機寬度出現水平捲動");
    if (process.argv[2]) await page.screenshot({ path: path.join(process.argv[2], "me-mobile.png"), fullPage: true });

    assert.deepStrictEqual(errors, [], "不應有 JS 錯誤");
    console.log(`B. 端對端測試：通過（共 ${posts} 次回傳；考試 ${g.rows("考試紀錄").length} 列、練習 ${g.rows("練習紀錄").length} 列、明細 ${g.rows("作答明細").length} 列）`);
  } finally {
    await browser.close();
    server.close();
  }
}

unitTests();
e2e().catch((e) => { console.error("失敗：", e.message); process.exit(1); });
