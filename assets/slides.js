/* 知識庫投影片：把一個知識庫單元切成一張張投影片。
 * 網站的投影片播放（app.js）與 PPT 檔產生（tools/build_slides.py）共用這份規則，兩邊的分頁與字級一致。
 *
 * 版面以 16:9（13.333 × 7.5 英吋）設計，所有尺寸以英吋與點（pt）表示：
 *   標題區在上方，內文區 GEOM.body，頁尾顯示單元名稱與頁碼。
 * 內文太長時自動拆成「（續）」；每張投影片依內容量選字級（盡量大，放不下才縮小）。
 *
 * 對外介面：window.SciSlides.buildDeck(unit, subject, opts) → 投影片陣列
 *   每張：{ kind, title, titlePt, pt, label, index, total, color, ... }
 *   kind：title／agenda／bullets／table／formulas／mis／tips／end
 */
(function () {
  "use strict";

  const GEOM = {
    w: 13.333, h: 7.5,
    margin: 0.75,
    titleY: 0.62, titleH: 0.95,
    body: { x: 0.75, y: 1.75, w: 11.83, h: 4.9 },
    footY: 6.92,
    indent: 0.42,       // 項目符號縮排
    lineH: 1.3,         // 行高＝字級 × 1.3（PPT 以固定點數設定行高，網站以 line-height 設定，兩邊相同）
    paraGap: 0.42,      // 段落間距（以字級的倍數）
  };
  const SIZES = {
    title: [32, 28, 24, 22],
    bullets: [22, 20, 18, 16],
    tips: [22, 20, 18, 16],
    formulas: [22, 20, 18, 16],
    mis: [20, 18, 16, 15],
    agenda: [24, 22, 20],
    table: [18, 16, 15, 14, 13, 12, 11],
  };
  const MAX_AGENDA = 8;

  const plain = (s) => String(s).replace(/\*\*/g, "").replace(/[_^]\{([^}]*)\}/g, "$1");

  // 文字寬度（以「一個中文字寬」為單位）：英數字與半形符號約 0.55 字寬
  function textWidth(s) {
    let w = 0;
    for (const ch of plain(s)) w += /[\x00-\x7f½]/.test(ch) ? 0.6 : 1;
    return w;
  }
  // 在 widthIn 英吋寬、字級 pt 下，這段文字佔幾行（保留 8% 餘裕）
  function lineCount(s, pt, widthIn) {
    const perLine = Math.max(1, Math.floor((widthIn * 72 * 0.92) / pt));
    return String(s).split("\n").reduce((n, seg) => n + Math.max(1, Math.ceil(textWidth(seg) / perLine)), 0);
  }
  const lineIn = (pt) => (pt * GEOM.lineH) / 72;
  // 一組段落的高度（英吋）
  function parasHeight(paras, pt, widthIn) {
    return paras.reduce((h, p) => h + lineCount(p, pt, widthIn) * lineIn(pt), 0) + Math.max(0, paras.length - 1) * (pt * GEOM.paraGap) / 72;
  }

  // 各種投影片的「內文段落」：用來估高度（網站與 PPT 的排版方式相同）
  const bodyParas = {
    bullets: (s) => s.items,
    tips: (s) => s.items,
    formulas: (s) => s.items.map((f) => `${f.name}：${f.expr}`),
    mis: (s) => s.items.flatMap((m) => ["✗ " + m.wrong, "✓ " + m.right]),
    agenda: (s) => s.items,
  };
  const bodyWidth = (kind) => GEOM.body.w - (kind === "agenda" ? 0 : GEOM.indent);
  // 內文高度（英吋）
  function bodyHeight(kind, items, pt) {
    const paras = bodyParas[kind]({ items });
    let h = parasHeight(paras, pt, bodyWidth(kind));
    if (kind === "mis") h += (items.length - 1) * (pt * 0.5) / 72; // 每組迷思之間多空一點
    return h;
  }
  const fits = (kind, items, pt, limit) => bodyHeight(kind, items, pt) <= (limit || GEOM.body.h);
  function pickPt(kind, items) {
    const sizes = SIZES[kind];
    return sizes.find((pt) => fits(kind, items, pt)) || sizes[sizes.length - 1];
  }
  // 以最大字級為準把項目分組，每組放得進一張投影片；需要拆成多張時，盡量讓每張的份量平均
  // 縮小到這個字級就能放進一張的話，就不拆頁（投影片上 18pt 仍清楚易讀）
  const KEEP_PT = { bullets: 18, tips: 18, formulas: 18, mis: 16 };
  function chunk(kind, items) {
    if (fits(kind, items, KEEP_PT[kind])) return [items];
    const pt = SIZES[kind][0];
    const greedy = (limit) => {
      const out = [];
      let cur = [];
      items.forEach((it) => {
        if (cur.length && !fits(kind, cur.concat([it]), pt, limit)) { out.push(cur); cur = []; }
        cur.push(it);
      });
      if (cur.length) out.push(cur);
      return out;
    };
    const best = greedy();
    if (best.length < 2) return best;
    let lo = 0, hi = GEOM.body.h;
    for (let k = 0; k < 20; k++) {
      const mid = (lo + hi) / 2;
      if (greedy(mid).length <= best.length) hi = mid; else lo = mid;
    }
    return greedy(hi);
  }

  // 表格：依內容決定欄寬比例，再找放得下的最大字級；放不下就把資料列拆到下一張（重複表頭）
  function tableLayout(rows) {
    const cols = rows[0].length;
    const want = [];
    for (let c = 0; c < cols; c++) {
      const w = Math.max(...rows.map((r) => textWidth(r[c] == null ? "" : r[c])));
      want.push(Math.min(Math.max(w, 3), 30));
    }
    const sum = want.reduce((a, b) => a + b, 0);
    const widths = want.map((w) => w / sum);
    const pad = 0.2; // 每格左右內距合計（英吋）
    const heightAt = (pt) => rows.reduce((h, r) => h + Math.max(...r.map((cell, c) =>
      lineCount(cell == null ? "" : cell, pt, widths[c] * GEOM.body.w - pad))) * lineIn(pt) * 0.96 + 0.14, 0);
    const pt = SIZES.table.find((p) => heightAt(p) <= GEOM.body.h);
    return { widths, pt: pt || null };
  }
  function tableSlides(title, rows) {
    const lay = tableLayout(rows);
    if (lay.pt || rows.length <= 3) return [{ kind: "table", title, rows, widths: lay.widths, pt: lay.pt || SIZES.table[SIZES.table.length - 1] }];
    const mid = Math.ceil((rows.length - 1) / 2) + 1;
    return tableSlides(title, rows.slice(0, mid)).concat(tableSlides(`${title}（續）`, [rows[0]].concat(rows.slice(mid))));
  }

  function titlePt(title) {
    return SIZES.title.find((pt) => lineCount(title, pt, GEOM.body.w) === 1) || SIZES.title[SIZES.title.length - 1];
  }

  function buildDeck(unit, subject, opts) {
    opts = opts || {};
    const deck = [];
    const kicker = `${subject.name}・第 ${unit.order} 單元`;
    deck.push({ kind: "title", title: unit.title, subtitle: unit.subunits || "", summary: unit.summary || "" });

    const agenda = unit.topics.map((t, i) => `${i + 1}. ${t.title}`);
    const ag = [];
    for (let i = 0; i < agenda.length; i += MAX_AGENDA) ag.push(agenda.slice(i, i + MAX_AGENDA));
    ag.forEach((g, i) => deck.push({ kind: "agenda", title: ag.length > 1 ? `本單元主題（${i + 1}/${ag.length}）` : "本單元主題", items: g }));

    unit.topics.forEach((t) => {
      const codes = (t.codes || []).join("、");
      const add = (s) => deck.push(Object.assign({ topicId: t.id, codes }, s));
      const groups = chunk("bullets", t.points);
      groups.forEach((g, i) => add({ kind: "bullets", title: i ? `${t.title}（續）` : t.title, items: g }));
      if (t.table && t.table.length) tableSlides(`${t.title}：整理表`, t.table).forEach(add);
      if (t.formulas && t.formulas.length) {
        const fg = chunk("formulas", t.formulas);
        fg.forEach((g, i) => add({ kind: "formulas", title: `${t.title}：公式${fg.length > 1 ? `（${i + 1}/${fg.length}）` : ""}`, items: g }));
      }
      if (t.misconceptions && t.misconceptions.length) {
        const mg = chunk("mis", t.misconceptions);
        mg.forEach((g, i) => add({ kind: "mis", title: `${t.title}：常見迷思${mg.length > 1 ? `（${i + 1}/${mg.length}）` : ""}`, items: g }));
      }
      if (t.exam_tips && t.exam_tips.length) {
        const tg = chunk("tips", t.exam_tips);
        tg.forEach((g, i) => add({ kind: "tips", title: `${t.title}：${subject.exam === "ast" ? "分科考點" : "學測考點"}${tg.length > 1 ? `（${i + 1}/${tg.length}）` : ""}`, items: g }));
      }
    });

    deck.push({ kind: "end", title: "本單元複習完畢", items: [
      `本單元共 ${unit.topics.length} 個主題。回到網站的知識庫可以搜尋與複習每個主題。`,
      opts.questionCount ? `到「刷題練習」選擇本單元，共有 ${opts.questionCount} 題可以練習。` : "到「刷題練習」與「模擬試題」選擇本單元作答。",
      opts.siteUrl ? `網站：${opts.siteUrl}` : "",
    ].filter(Boolean) });

    const label = `${subject.name}・第 ${unit.order} 單元 ${unit.title}`;
    deck.forEach((s, i) => {
      s.label = label;
      s.kicker = kicker + (s.codes ? `｜${s.codes}` : "");
      s.index = i + 1;
      s.total = deck.length;
      s.color = subject.color;
      s.titlePt = s.kind === "title" ? 44 : titlePt(s.title);
      if (bodyParas[s.kind]) { s.pt = pickPt(s.kind, s.items); s.bodyH = bodyHeight(s.kind, s.items, s.pt); }
      if (s.kind === "end") s.pt = 22;
    });
    return deck;
  }

  window.SciSlides = { buildDeck, GEOM, SIZES, textWidth, lineCount, bodyHeight };
})();
