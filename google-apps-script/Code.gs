/**
 * 學測自然統整複習：學生成績回傳接收端（Google Apps Script）
 *
 * 安裝方式（詳見同資料夾的 README.md）：
 *   1. 在你的 Google 試算表中，選「擴充功能 → Apps Script」，把本檔內容全部貼上並儲存。
 *   2. 「專案設定 → 指令碼屬性」新增屬性 CLASS_CODE，值為你自訂的班級代碼（學生回傳時必須輸入相同代碼）。
 *   3. 「部署 → 新增部署作業 → 網頁應用程式」：執行身分「我」、誰可以存取「所有人」，部署後複製結尾為 /exec 的網址。
 *   4. 把網址填入網站的 assets/config.js（submitUrl）。
 *
 * 第一次收到資料時，會自動建立三個工作表：考試紀錄、練習紀錄、作答明細。
 * 同一份考試重複回傳（例如學生事後修改混合題自評分數）會更新原本那一列，不會重複新增。
 */

var SHEETS = {
  exam: {
    name: '考試紀錄',
    headers: ['回傳時間', '班級', '座號', '姓名', '試卷', '試卷代號', '選擇題得分', '混合題自評', '總分', '滿分', '得分率(%)', '作答分鐘', '回傳編號']
  },
  practice: {
    name: '練習紀錄',
    headers: ['回傳時間', '班級', '座號', '姓名', '練習名稱', '題數', '全對題數', '得分率(%)', '回傳編號']
  },
  detail: {
    name: '作答明細',
    headers: ['回傳時間', '班級', '座號', '姓名', '來源', '回傳編號', '題號', '科目', '單元', '學習內容', '難度', '題型', '學生答案', '正確答案', '得分比例']
  }
};
var MAX_DETAILS = 80; // 每次回傳最多收的作答明細筆數

/** 網站的「測試連線」會呼叫這裡。 */
function doGet(e) {
  return json_({ ok: true, app: 'sci-review', time: new Date().toISOString() });
}

/** 接收學生回傳的成績。 */
function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: '資料格式錯誤' });
  }

  var expected = PropertiesService.getScriptProperties().getProperty('CLASS_CODE');
  if (expected && String(body.token || '').trim() !== String(expected).trim()) {
    return json_({ ok: false, error: '班級代碼不正確' });
  }

  var st = body.student || {};
  var cls = clean_(st.className, 20);
  var seat = clean_(st.seat, 10);
  var name = clean_(st.name, 30);
  if (!cls || !seat || !name) return json_({ ok: false, error: '請填寫班級、座號與姓名' });

  var id = String(body.id || '');
  if (!/^[A-Za-z0-9_-]{8,60}$/.test(id)) return json_({ ok: false, error: '回傳編號格式錯誤' });

  var type = body.type;
  if (type !== 'exam' && type !== 'practice') return json_({ ok: false, error: '未知的資料類型' });

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({ ok: false, error: '系統忙碌，請稍後再試' });
  }

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var who = [new Date(), cls, seat, name];

    if (type === 'exam') {
      var esh = sheet_(ss, SHEETS.exam);
      var auto = num_(body.autoScore);
      var self = num_(body.selfScore);
      var max = num_(body.max);
      var total = auto + self;
      var row = who.concat([
        clean_(body.title, 80), clean_(body.examId, 40), auto, self, total, max,
        max ? Math.round(total / max * 1000) / 10 : 0,
        Math.round(num_(body.durationSec) / 60), id
      ]);
      var existing = findRow_(esh, id, SHEETS.exam.headers.length);
      if (existing) {
        // 同一份考試再次回傳：更新分數，不再重複寫入作答明細
        esh.getRange(existing, 1, 1, row.length).setValues([row]);
        return json_({ ok: true, updated: true });
      }
      esh.appendRow(row);
    } else {
      var psh = sheet_(ss, SHEETS.practice);
      if (findRow_(psh, id, SHEETS.practice.headers.length)) return json_({ ok: true, duplicate: true });
      psh.appendRow(who.concat([
        clean_(body.title, 80), num_(body.count), num_(body.correctCount), num_(body.percent), id
      ]));
    }

    var details = Array.isArray(body.details) ? body.details.slice(0, MAX_DETAILS) : [];
    if (details.length) {
      var dsh = sheet_(ss, SHEETS.detail);
      var source = type === 'exam' ? '考試' : '練習';
      var rows = details.map(function (d) {
        d = d || {};
        return who.concat([
          source, id, clean_(d.qid, 30), clean_(d.subject, 10), clean_(d.unit, 40), clean_(d.code, 60),
          clean_(d.level, 4), clean_(d.type, 4), clean_(d.picked, 10), clean_(d.answer, 10), num_(d.ratio)
        ]);
      });
      dsh.getRange(dsh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
    return json_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

// ---------- 工具函式 ----------

/** 取得（或建立）工作表，第一次建立時寫入標題列並凍結。 */
function sheet_(ss, def) {
  var sh = ss.getSheetByName(def.name) || ss.insertSheet(def.name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(def.headers);
    sh.setFrozenRows(1);
  }
  return sh;
}

/** 在指定欄（回傳編號）中尋找完全相同的編號，回傳列號；找不到回傳 0。 */
function findRow_(sh, id, col) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var found = sh.getRange(2, col, last - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
  return found ? found.getRow() : 0;
}

/** 轉成字串、去頭尾空白、限制長度；開頭是 = + - @ 的文字前面加上 ' ，避免被試算表當成公式執行。 */
function clean_(v, max) {
  var s = String(v === undefined || v === null ? '' : v).trim().slice(0, max);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return s;
}

/** 轉成合理範圍內的數字。 */
function num_(v) {
  var n = Number(v);
  if (!isFinite(n)) return 0;
  return Math.max(-100000, Math.min(100000, n));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
