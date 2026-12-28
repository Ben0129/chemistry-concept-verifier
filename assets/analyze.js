/* 題目分析：讀題螢光筆、讀題提示與表格趨勢分析。
 * - annotate(html, mode)：在已轉成 HTML 的題幹（或選項）上，依規則用不同顏色標註要注意的文字。
 * - tipsFor(item)：依題目內容產生讀題提示（否定問法、多選、單位換算、題幹給的規則、表格趨勢……）。
 * - tableInsights(rows)：自動描述表格中各組數據的變化趨勢。
 * 只處理 HTML 標籤之間的文字，不會改動標籤本身。對外介面：window.SciAnalyze
 */
(function () {
  "use strict";

  const UNITS = ["kWh", "kJ/mol", "g/mol", "g/cm^3", "mol/L", "km/h", "m/s", "cmHg", "mmHg", "atm", "hPa", "ppm", "ppb", "MHz", "kHz", "mol",
    "mL", "kg", "mg", "km", "cm", "mm", "nm", "μm", "ms", "min", "Hz", "eV", "kW", "MW", "kJ", "°C", "K", "J", "W", "V", "A", "Ω", "L", "g", "m", "s", "h", "M", "%", "‰",
    "公尺", "公里", "公分", "公斤", "公克", "公噸", "億噸", "噸", "克", "秒", "分鐘", "小時", "天", "年", "倍", "莫耳", "個", "度"];
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const UNIT_ALT = UNITS.map(reEsc).join("|");
  // 數字＋單位（單位後不可緊接英文字母，避免把 mol 拆成 m）；或「× 10」接著上標的科學記號
  const NUM_UNIT = new RegExp(`(?:約\\s?)?[−-]?\\d+(?:\\.\\d+)?\\s?(?:${UNIT_ALT})(?![A-Za-z])|\\d+(?:\\.\\d+)?\\s?×\\s?10$`, "g");

  const RULES = [
    { key: "given", label: "題幹給的規則／資料", re: /【規則】|（原子量[^）]{0,80}）|（[^（）]{0,40}＝[^（）]{0,40}）|已知[^，。；]{0,30}＝[^，。；]{0,30}/g },
    { key: "neg", label: "否定／例外", re: /錯誤|不正確|不合理|不屬於|不是|不可能|無法|不能|最不|除外|例外/g },
    { key: "ask", label: "題目要求", re: /哪些正確|何者正確|最合理|最可能|最適合|最恰當|最接近|約為|約有|約需|約可|多少|幾倍|幾秒|幾年|幾天|幾個|哪一|哪種|何種|為何|何者|依序|由大到小|由小到大|寫出計算過程|說明理由|說明原因|依「主張、證據、推論」/g },
    { key: "cond", label: "條件／前提", re: /一定量|定溫|定壓|定量|同溫同壓|常溫常壓|忽略[^，。；、）]{0,10}|視為[^，。；、）]{0,12}|假設|足量|過量|完全反應|完全燃燒|完全解離|完全中和|恰好|只含|不計[^，。；、）]{0,10}|若|已知|在[^，。；]{0,8}下/g },
    { key: "abs", label: "絕對詞", re: /一定|必定|必然|絕對|完全相同|所有|全部|只有|唯一|永遠|任何|從未/g },
    { key: "data", label: "數據與單位", re: NUM_UNIT },
  ];
  const LABEL = Object.fromEntries(RULES.map((r) => [r.key, r.label]));
  const LEGEND = [
    ["neg", "否定／例外：小心題目要你選「錯」的"],
    ["ask", "題目要求：真正要回答的東西"],
    ["cond", "條件／前提：解題不能忽略的限制"],
    ["given", "題幹給的規則或資料：直接套用"],
    ["data", "數據與單位：計算前先統一單位"],
    ["abs", "絕對詞：一定、所有、只有……常是陷阱"],
  ];

  /** 在 HTML 的文字片段上標註。mode：'stem'（全部規則）或 'option'（只標絕對詞）。 */
  function annotate(html, mode) {
    const rules = mode === "option" ? RULES.filter((r) => r.key === "abs") : RULES;
    return String(html).split(/(<[^>]+>)/).map((part) => {
      if (!part || part[0] === "<") return part;
      let segs = [{ t: part, k: null }];
      for (const r of rules) {
        const out = [];
        for (const s of segs) {
          if (s.k) { out.push(s); continue; }
          let last = 0, m;
          r.re.lastIndex = 0;
          while ((m = r.re.exec(s.t))) {
            if (!m[0]) { r.re.lastIndex++; continue; }
            if (m.index > last) out.push({ t: s.t.slice(last, m.index), k: null });
            out.push({ t: m[0], k: r.key });
            last = m.index + m[0].length;
          }
          if (last < s.t.length) out.push({ t: s.t.slice(last), k: null });
        }
        segs = out;
      }
      return segs.map((s) => (s.k ? `<mark class="hl hl-${s.k}" title="${LABEL[s.k]}">${s.t}</mark>` : s.t)).join("");
    }).join("");
  }

  /** 表頭中括號裡的單位，例如「時間（s）」的（s）。 */
  function annotateHeader(html) {
    return String(html).split(/(<[^>]+>)/).map((part) => (!part || part[0] === "<" ? part
      : part.replace(/（[^（）]{1,20}）|\([^()]{1,20}\)/g, (x) => `<mark class="hl hl-data" title="${LABEL.data}">${x}</mark>`))).join("");
  }

  // ---------- 表格趨勢分析 ----------
  const plain = (s) => String(s).replace(/\*\*/g, "").replace(/[_^]\{([^}]*)\}/g, "$1");
  function num(cell) {
    const c = plain(cell).replace(/[約～~\s＋+]/g, "").replace(/[−–]/g, "-");
    return /^-?\d+(\.\d+)?%?$/.test(c) ? parseFloat(c) : NaN;
  }
  const fmt = (v) => (Math.abs(v) >= 1000 || Number.isInteger(v) ? String(v) : String(+v.toPrecision(3)));

  function describe(vals, xs) {
    const d = vals.slice(1).map((v, i) => v - vals[i]);
    const first = vals[0], lastV = vals[vals.length - 1];
    if (d.every((x) => x === 0)) return `維持不變（${fmt(first)}）`;
    const inc = d.every((x) => x >= 0), dec = d.every((x) => x <= 0);
    let text;
    if (inc || dec) {
      const word = inc ? "增加" : "減少";
      const tail = d.slice(-1)[0] === 0;
      if (tail) {
        const k = d.length - [...d].reverse().findIndex((x) => x !== 0);
        text = `先${word}，之後趨於定值 ${fmt(lastV)}（自第 ${k + 1} 個數據起不再改變）`;
      } else {
        text = `持續${word}（${fmt(first)} → ${fmt(lastV)}）`;
        const dd = d.map(Math.abs);
        if (dd.length >= 3 && d.every((x) => x !== 0)) {
          if (dd.slice(1).every((x, i) => x > dd[i] * 1.05)) text += `，而且${word}得越來越快`;
          else if (dd.slice(1).every((x, i) => x < dd[i] * 0.95)) text += `，而且${word}得越來越慢`;
        }
      }
      const lo = Math.min(...vals), hi = Math.max(...vals);
      if (hi > 0 && lo > 0 && (hi - lo) / hi < 0.1) text += `，但變化幅度很小（約 ${Math.round((hi - lo) / hi * 100)}%）`;
      const cross = vals.findIndex((v, i) => i < vals.length - 1 && Math.sign(v) * Math.sign(vals[i + 1]) < 0);
      if (cross >= 0) text += `，在${xs ? `「${fmt(xs[cross])}」與「${fmt(xs[cross + 1])}」` : `第 ${cross + 1} 與第 ${cross + 2} 個數據`}之間由${vals[cross] > 0 ? "正變負" : "負變正"}`;
      // 與 x 成正比？（x、y 都大於 0，y/x 大致相同）
      if (xs && xs.length === vals.length && xs.every((x) => x > 0) && vals.every((y) => y > 0)) {
        const r = vals.map((y, i) => y / xs[i]);
        const avg = r.reduce((a, b) => a + b, 0) / r.length;
        if (r.every((x) => Math.abs(x - avg) / avg < 0.03)) text += "，大致與橫軸的量成正比";
      }
      return text;
    }
    const iMax = vals.indexOf(Math.max(...vals)), iMin = vals.indexOf(Math.min(...vals));
    const up = (a, b) => vals.slice(a, b + 1).every((v, i, arr) => i === 0 || v >= arr[i - 1]);
    const down = (a, b) => vals.slice(a, b + 1).every((v, i, arr) => i === 0 || v <= arr[i - 1]);
    const at = (i) => (xs ? `（在 ${fmt(xs[i])} 處）` : "");
    if (iMax > 0 && iMax < vals.length - 1 && up(0, iMax) && down(iMax, vals.length - 1)) return `先增加後減少，最大值 ${fmt(vals[iMax])}${at(iMax)}`;
    if (iMin > 0 && iMin < vals.length - 1 && down(0, iMin) && up(iMin, vals.length - 1)) return `先減少後增加，最小值 ${fmt(vals[iMin])}${at(iMin)}`;
    return `有起伏，最大 ${fmt(vals[iMax])}、最小 ${fmt(vals[iMin])}`;
  }

  function tableInsights(rows) {
    if (!rows || rows.length < 2) return [];
    const H = rows[0], body = rows.slice(1);
    const out = [];
    // 以「列」為一組數據：第一格是名稱，其餘是數值（例如：時間、甲、乙）
    const rowSeries = rows.map((r) => ({ label: plain(r[0]), vals: r.slice(1).map(num) })).filter((s) => s.vals.length >= 3 && s.vals.every((v) => !isNaN(v)));
    if (rowSeries.length) {
      let xLabel = plain(H[0]), xs = null;
      const headerNums = H.slice(1).map((c) => { const m = plain(c).replace(/−/g, "-").match(/-?\d+(?:\.\d+)?/); return m ? +m[0] : NaN; });
      if (rowSeries[0].label === plain(H[0])) { xs = rowSeries[0].vals; xLabel = rowSeries[0].label; rowSeries.shift(); }
      else if (headerNums.every((v) => !isNaN(v))) { xs = headerNums; xLabel = `${plain(H[1])} → ${plain(H[H.length - 1])}`; }
      rowSeries.slice(0, 4).forEach((s) => out.push(`「${s.label}」${xs ? `隨「${xLabel}」` : ""}：${describe(s.vals, xs)}`));
      return out;
    }
    // 以「欄」為一組數據
    const firstCol = body.map((r) => num(r[0]));
    const xs = firstCol.every((v) => !isNaN(v)) ? firstCol : null;
    const isTrial = xs && xs.every((v, i) => v === i + 1); // 第一欄是 1、2、3…：重複測量，不是趨勢
    for (let c = 1; c < H.length && out.length < 4; c++) {
      const vals = body.map((r) => num(r[c]));
      if (!(vals.length >= 3 && vals.every((v) => !isNaN(v)))) continue;
      if (isTrial) {
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        out.push(`「${plain(H[c])}」是 ${vals.length} 次重複測量：平均約 ${fmt(avg)}，範圍 ${fmt(Math.min(...vals))}～${fmt(Math.max(...vals))}`);
      } else out.push(`「${plain(H[c])}」${xs ? `隨「${plain(H[0])}」` : "（由上往下）"}：${describe(vals, xs)}`);
    }
    if (isTrial && out.length) out.push("若是同一個量的重複測量，先看各次數據是否接近再取平均；差異很大的那一次要先檢查是否操作失誤。");
    return out;
  }

  // ---------- 讀題提示 ----------
  const UNIT_GROUPS = [
    ["長度", ["km", "m", "cm", "mm", "nm", "μm", "公里", "公尺", "公分"]],
    ["質量", ["kg", "g", "mg", "公斤", "公克", "克", "噸", "公噸", "億噸"]],
    ["體積", ["L", "mL"]],
    ["能量", ["kJ", "J", "eV", "kWh"]],
    ["時間", ["h", "min", "s", "ms", "小時", "分鐘", "秒", "天", "年"]],
    ["溫度", ["°C", "K"]],
    ["壓力", ["atm", "hPa", "cmHg", "mmHg"]],
    ["功率", ["W", "kW", "MW"]],
  ];
  function unitsIn(text) {
    const found = new Set();
    const re = new RegExp(`\\d\\s?(${UNIT_ALT})(?![A-Za-z])`, "g");
    let m;
    while ((m = re.exec(text))) {
      found.add(m[1]);
      // 複合單位拆開：m/s → m、s；km/h → km、h；g/mol → g、mol
      if (m[1].includes("/")) m[1].replace(/\^3$/, "").split("/").forEach((u) => found.add(u));
    }
    (text.match(/（([^（）]{1,10})）|\(([^()]{1,10})\)/g) || []).forEach((p) => { const u = p.slice(1, -1).trim(); if (UNITS.includes(u)) found.add(u); });
    return found;
  }

  /** item：選擇題（stem、options、type、table）或混合題（intro、parts、table）。回傳提示字串陣列。 */
  function tipsFor(item) {
    const stem = plain(item.stem || item.intro || "");
    const parts = (item.parts || []).map((p) => plain(p.q)).join(" ");
    const opts = (item.options || []).map(plain).join(" ");
    const header = (item.table && item.table[0] ? item.table[0] : []).map(plain).join(" ");
    const all = [stem, parts, opts, header].join(" ");
    const tips = [];
    if (/錯誤|不正確|不合理|不屬於|不是|最不/.test(stem)) tips.push("⚠ 否定問法：這題要找「錯誤、不正確」的敘述。先把題目問的方向圈起來，再逐一檢查選項。");
    if (item.type === "多選") {
      const n = (item.options || []).length || 5;
      const pct = Math.round(((n - 2) / n) * 100);
      tips.push(`多選題：${n} 個選項各自獨立判斷，錯 1 個選項仍有 ${pct}% 的分數，不確定的選項也要用證據判斷，不要整題放棄。`);
    }
    if (/【規則】|（原子量|（[^（）]{0,40}＝[^（）]{0,40}）|已知[^，。；]{0,30}＝/.test(stem + parts)) tips.push("題幹提供了公式、規則或常數（紫色）：直接套用即可。若是課本沒教過的規則，就是「選修下放」，題目只考你會不會用。");
    const us = unitsIn(all);
    UNIT_GROUPS.forEach(([name, g]) => {
      const hit = g.filter((u) => us.has(u));
      if (hit.length >= 2) tips.push(`單位換算：題目同時出現 ${hit.join("、")}（${name}），計算前先換成同一種單位。`);
    });
    if (/約|最接近|估/.test(stem) && (item.options || []).some((o) => /\d/.test(plain(o)))) tips.push("選項是概數：先用科學記號估算數量級，就能排除差很多的選項，再精算確認。");
    if (/一定|所有|只有|全部|永遠|絕對|任何|從未/.test(opts)) tips.push("選項中有絕對詞（橘色）：只要找到一個反例，該選項就是錯的。");
    if (/多少|幾|計算/.test(stem + parts) && /\d/.test(stem + parts)) tips.push("計算題：① 圈出已知量與單位 ② 找出關係式 ③ 代入計算 ④ 檢查答案的單位與大小是否合理。");
    if (/主張/.test(parts)) tips.push("論證題：主張要明確表態；證據要引用題目中的具體數據；推論要連結課本的原理。");
    return tips;
  }

  function legendHtml() {
    return `<div class="hl-legend">${LEGEND.map(([k, t]) => `<span class="hl-chip"><mark class="hl hl-${k}">${t.split("：")[0]}</mark><span class="muted small">${t.split("：")[1]}</span></span>`).join("")}</div>`;
  }

  window.SciAnalyze = { annotate, annotateHeader, tableInsights, tipsFor, legendHtml, LEGEND };
})();
