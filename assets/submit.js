/* 學生成績回傳：把考試與練習結果送到老師的 Google 試算表（經由 Google Apps Script 網頁應用程式）。
 * - 學生資料（班級、座號、姓名、班級代碼）只存在學生自己的瀏覽器。
 * - 每筆回傳先放進「待回傳」佇列，送出成功才移除；離線或失敗時保留，之後自動重送。
 * - 每筆有固定的回傳編號，接收端用它避免重複寫入（考試重送時會更新分數）。
 * 對外介面：window.SciSubmit
 */
(function () {
  "use strict";

  const PROFILE_KEY = "sci-profile-v1";
  const OUTBOX_KEY = "sci-outbox-v1";
  const LOG_KEY = "sci-sentlog-v1";
  const MAX_OUTBOX = 50;
  const MAX_LOG = 100;

  const ls = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null || v === undefined ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 私密模式等：只保留在記憶體 */ } },
  };

  const url = () => String((window.SCI_CONFIG || {}).submitUrl || "").trim();
  // 正式環境應為 https://script.google.com/.../exec；本機測試允許 localhost
  const enabled = () => /^https:\/\//.test(url()) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url());

  const EMPTY_PROFILE = { className: "", seat: "", name: "", token: "" };
  function profile() { return Object.assign({}, EMPTY_PROFILE, ls.get(PROFILE_KEY, {})); }
  function saveProfile(p) {
    const clip = (v, n) => String(v || "").trim().slice(0, n);
    ls.set(PROFILE_KEY, { className: clip(p.className, 20), seat: clip(p.seat, 10), name: clip(p.name, 30), token: clip(p.token, 40) });
    flush();
  }
  const profileComplete = () => { const p = profile(); return !!(p.className && p.seat && p.name); };
  const ready = () => enabled() && profileComplete();

  function newId() {
    const raw = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    return raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  }

  // ---------- 紀錄 ----------
  function log(id, patch) {
    const all = ls.get(LOG_KEY, {});
    all[id] = Object.assign({}, all[id] || {}, patch, { at: Date.now() });
    const ids = Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(0, MAX_LOG);
    ls.set(LOG_KEY, Object.fromEntries(ids.map((k) => [k, all[k]])));
  }
  const status = (id) => (ls.get(LOG_KEY, {})[id] || null);
  const history = () => Object.entries(ls.get(LOG_KEY, {})).map(([id, v]) => Object.assign({ id }, v)).sort((a, b) => b.at - a.at);
  const outboxCount = () => ls.get(OUTBOX_KEY, []).length;
  const notify = () => window.dispatchEvent(new CustomEvent("sci-submit-change"));

  // ---------- 送出 ----------
  async function post(payload) {
    // 以 text/plain 送出（不觸發 CORS 預檢），Apps Script 以 e.postData.contents 讀取
    const res = await fetch(url(), { method: "POST", body: JSON.stringify(payload) });
    let body;
    try { body = await res.json(); } catch (e) { throw new Error("接收端沒有回應正確的資料（請老師確認部署設定）"); }
    if (!body.ok) { const err = new Error(body.error || "回傳失敗"); err.rejected = true; throw err; }
    return body;
  }

  /** 放進佇列並嘗試送出。kind：'exam' | 'practice'；data 需含 id 與 title。 */
  function submit(kind, data) {
    if (!enabled()) return Promise.resolve();
    const ob = ls.get(OUTBOX_KEY, []);
    const i = ob.findIndex((x) => x.id === data.id);
    const item = { id: data.id, kind, title: data.title, data };
    if (i >= 0) {
      // 尚未送出的舊版本若含作答明細，新版本（例如只改自評分數）要保留明細
      const old = ob[i].data;
      if (old.details && old.details.length && !(data.details && data.details.length)) item.data = Object.assign({}, data, { details: old.details });
      ob[i] = item;
    } else ob.push(item);
    ls.set(OUTBOX_KEY, ob.slice(-MAX_OUTBOX));
    log(data.id, { title: data.title, kind, status: profileComplete() ? "pending" : "waiting", msg: "" });
    notify();
    return flush();
  }

  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      if (!enabled()) return;
      if (!profileComplete()) {
        ls.get(OUTBOX_KEY, []).forEach((it) => log(it.id, { title: it.title, kind: it.kind, status: "waiting", msg: "" }));
        return;
      }
      const p = profile();
      let again;
      do {
      again = false;
      for (const it of ls.get(OUTBOX_KEY, [])) {
        try {
          await post(Object.assign({}, it.data, { type: it.kind, token: p.token, student: { className: p.className, seat: p.seat, name: p.name } }));
          // 移除剛送出的版本；若送出期間又有同一編號的新版本（例如改了自評分數），保留新版本待下次送出
          const sentJson = JSON.stringify(it.data);
          const rest = ls.get(OUTBOX_KEY, []).filter((x) => !(x.id === it.id && JSON.stringify(x.data) === sentJson));
          ls.set(OUTBOX_KEY, rest);
          const newer = rest.some((x) => x.id === it.id);
          log(it.id, { title: it.title, kind: it.kind, status: newer ? "pending" : "sent", msg: "" });
          if (newer) again = true;
        } catch (e) {
          log(it.id, { title: it.title, kind: it.kind, status: "error", msg: e.rejected ? e.message : "無法連線，稍後會自動重送" });
        }
        notify();
      }
      } while (again);
    })().finally(() => { flushing = null; notify(); });
    return flushing;
  }

  async function test() {
    if (!enabled()) throw new Error("老師尚未設定回傳網址");
    const res = await fetch(url(), { method: "GET" });
    const body = await res.json();
    if (!body.ok) throw new Error("接收端回應異常");
    return body;
  }

  window.SciSubmit = { enabled, profile, saveProfile, profileComplete, ready, newId, submit, flush, status, history, outboxCount, test };

  // 開啟網頁、恢復網路、每 2 分鐘時，自動重送尚未成功的資料
  window.addEventListener("online", () => flush());
  if (enabled()) {
    setTimeout(() => flush(), 500);
    setInterval(() => { if (outboxCount()) flush(); }, 120000);
  }
})();
