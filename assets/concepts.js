/* 知識面（概念網絡）與解題缺陷診斷：純計算模組，不碰 DOM，可在 Node 測試（tools/test_concepts.js）。
 *
 * 名詞（節點）來自 D.glossary.terms，關係（邊）來自每個名詞的
 *   broader 上位概念、prereq 先備概念、related 相關、contrast 易混淆。
 * 作答紀錄來自 localStorage 的 attempts：{ 題號: { n 作答次數, c 全對次數, last 最近一次得分率 0～1 } }。
 */
(function (root) {
  "use strict";

  const EDGE_TYPES = ["broader", "prereq", "contrast", "related"];
  // 掌握度分級（最近一次作答的平均得分率）
  const LEVELS = [
    { key: "none", name: "未作答", min: -1 },
    { key: "weak", name: "待加強", min: 0 },
    { key: "fair", name: "尚可", min: 0.6 },
    { key: "good", name: "熟練", min: 0.85 },
  ];

  // ---------- 概念網絡 ----------
  function buildGraph(terms) {
    const byId = {};
    terms.forEach((t) => (byId[t.id] = t));
    const edges = [];
    const seen = new Set();
    terms.forEach((t) => EDGE_TYPES.forEach((type) => (t[type] || []).forEach((to) => {
      if (!byId[to]) return;
      // related／contrast 是對稱關係，只保留一條
      const sym = type === "related" || type === "contrast";
      const key = sym ? [type, ...[t.id, to].sort()].join("|") : [type, t.id, to].join("|");
      if (seen.has(key)) return;
      seen.add(key);
      edges.push({ from: t.id, to, type });
    })));
    const out = {}, inn = {};
    edges.forEach((e) => {
      (out[e.from] = out[e.from] || []).push(e);
      (inn[e.to] = inn[e.to] || []).push(e);
    });
    const neighbors = (id) => [...(out[id] || []).map((e) => e.to), ...(inn[id] || []).map((e) => e.from)];
    // 依 prereq 反向：以 id 為先備的名詞（下游）
    const dependents = (id) => (inn[id] || []).filter((e) => e.type === "prereq").map((e) => e.from);
    return { byId, edges, out, inn, neighbors, dependents };
  }

  // 以 center 為中心，取 hops 步以內的鄰居
  function egoNodes(graph, center, hops) {
    const set = new Set([center]);
    let frontier = [center];
    for (let h = 0; h < hops; h++) {
      const next = [];
      frontier.forEach((id) => graph.neighbors(id).forEach((n) => { if (!set.has(n)) { set.add(n); next.push(n); } }));
      frontier = next;
    }
    return set;
  }

  // ---------- 掌握度 ----------
  // 每個名詞：作答過的題數、平均得分率（最近一次）、答錯的題號
  function mastery(terms, attempts) {
    const M = {};
    terms.forEach((t) => {
      let done = 0, sum = 0, tries = 0;
      const wrong = [];
      t.q.forEach((qid) => {
        const a = attempts[qid];
        if (!a || typeof a.last !== "number") return;
        done++;
        sum += a.last;
        tries += a.n || 1;
        if (a.last < 1) wrong.push(qid);
      });
      const score = done ? sum / done : null;
      M[t.id] = { done, total: t.q.length, tries, score, wrong, level: levelOf(score) };
    });
    return M;
  }
  function levelOf(score) {
    if (score === null || score === undefined) return "none";
    let k = "weak";
    LEVELS.forEach((l) => { if (l.min >= 0 && score >= l.min) k = l.key; });
    return k;
  }

  // ---------- 缺陷診斷 ----------
  // 對每個「待加強」的名詞：
  //  1. 沿 prereq（與 broader）往上追溯最多 depth 層，找出也待加強的先備名詞 → 根本缺口；
  //     沒作答過的先備名詞 → 尚未檢驗的先備（建議先練）；已熟練的先備 → 排除，問題在本身。
  //  2. 易混淆（contrast）的名詞也待加強 → 可能把兩者搞混。
  //  3. 依「缺口大小 × 證據量 × 影響範圍（有多少名詞以它為先備）」排序。
  function diagnose(graph, M, opt) {
    opt = opt || {};
    const depth = opt.depth || 3;
    const minDone = opt.minDone || 1;
    const isWeak = (id) => M[id] && M[id].done >= minDone && M[id].level === "weak";
    const upstream = (id) => (graph.out[id] || []).filter((e) => e.type === "prereq" || e.type === "broader").map((e) => e.to);
    const reach = {};
    const reachCount = (id, seen) => {
      if (reach[id] !== undefined) return reach[id];
      seen = seen || new Set();
      let n = 0;
      graph.dependents(id).forEach((d) => { if (!seen.has(d)) { seen.add(d); n += 1 + reachCount(d, seen); } });
      return (reach[id] = n);
    };

    const items = Object.keys(M).filter(isWeak).map((id) => {
      const roots = [], untested = [], solid = [];
      const seen = new Set([id]);
      let frontier = [{ id, path: [id] }];
      for (let d = 0; d < depth && frontier.length; d++) {
        const next = [];
        frontier.forEach(({ id: cur, path }) => upstream(cur).forEach((p) => {
          if (seen.has(p)) return;
          seen.add(p);
          const m = M[p];
          const entry = { id: p, via: path.slice(1), depth: d + 1 };
          if (!m) return;
          if (isWeak(p)) { roots.push(entry); next.push({ id: p, path: path.concat(p) }); }
          else if (m.done === 0) { untested.push(entry); next.push({ id: p, path: path.concat(p) }); }
          else solid.push(entry);
        }));
        frontier = next;
      }
      const confusions = (graph.out[id] || []).concat(graph.inn[id] || [])
        .filter((e) => e.type === "contrast").map((e) => (e.from === id ? e.to : e.from))
        .filter((x, i, a) => a.indexOf(x) === i && M[x] && M[x].done >= minDone && M[x].level !== "good");
      const m = M[id];
      const gap = 1 - m.score;
      const impact = reachCount(id);
      const priority = gap * Math.log2(1 + m.done) * (1 + Math.log2(1 + impact));
      return { id, score: m.score, done: m.done, wrong: m.wrong, roots, untested, solid, confusions, impact, priority };
    });
    // 是其他待加強名詞的根本缺口者，排序加權
    const rootHits = {};
    items.forEach((it) => it.roots.forEach((r) => (rootHits[r.id] = (rootHits[r.id] || 0) + 1)));
    items.forEach((it) => { it.rootOf = rootHits[it.id] || 0; it.priority *= 1 + it.rootOf; });
    items.sort((a, b) => b.priority - a.priority || a.score - b.score);
    return items;
  }

  // 依診斷結果產生建議的練習順序：先補根本缺口（最上游），再練本身
  function studyPlan(items, limit) {
    const order = [], seen = new Set();
    const push = (id, why) => { if (!seen.has(id)) { seen.add(id); order.push({ id, why }); } };
    items.slice(0, limit || 5).forEach((it) => {
      it.roots.slice().sort((a, b) => b.depth - a.depth).forEach((r) => push(r.id, { type: "root", of: it.id }));
      push(it.id, { type: "self" });
    });
    return order;
  }

  // ---------- 版面配置：力導向（固定亂數種子，同一組節點每次畫出來都一樣） ----------
  function layout(ids, edges, opt) {
    opt = opt || {};
    const W = opt.width || 1000, H = opt.height || 700, iters = opt.iterations || 300;
    const n = ids.length;
    const idx = {};
    ids.forEach((id, i) => (idx[id] = i));
    let seed = 1234567;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pos = ids.map((id, i) => {
      if (opt.groups && opt.groups[id] !== undefined) {
        // 同一群（例如同一單元）的節點起始位置放在一起
        const g = opt.groups[id], G = opt.groupCount || 1;
        const a = (2 * Math.PI * g) / G;
        return { x: W / 2 + Math.cos(a) * W * 0.3 + (rnd() - 0.5) * 80, y: H / 2 + Math.sin(a) * H * 0.3 + (rnd() - 0.5) * 80 };
      }
      return { x: W / 2 + (rnd() - 0.5) * W * 0.6, y: H / 2 + (rnd() - 0.5) * H * 0.6 };
    });
    const E = edges.filter((e) => idx[e.from] !== undefined && idx[e.to] !== undefined).map((e) => [idx[e.from], idx[e.to], e.type]);
    const k = Math.sqrt((W * H) / Math.max(n, 1)) * (opt.spread || 0.75);
    const fixed = opt.center && idx[opt.center] !== undefined ? idx[opt.center] : -1;
    if (fixed >= 0) pos[fixed] = { x: W / 2, y: H / 2 };
    let temp = W / 8;
    for (let it = 0; it < iters; it++) {
      const disp = pos.map(() => ({ x: 0, y: 0 }));
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          let dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = rnd() - 0.5; dy = rnd() - 0.5; d2 = 0.01; }
          const d = Math.sqrt(d2), f = (k * k) / d;
          disp[i].x += (dx / d) * f; disp[i].y += (dy / d) * f;
          disp[j].x -= (dx / d) * f; disp[j].y -= (dy / d) * f;
        }
      }
      E.forEach(([a, b, type]) => {
        const dx = pos[a].x - pos[b].x, dy = pos[a].y - pos[b].y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const w = type === "related" ? 0.5 : 1;
        const f = ((d * d) / k) * w;
        disp[a].x -= (dx / d) * f; disp[a].y -= (dy / d) * f;
        disp[b].x += (dx / d) * f; disp[b].y += (dy / d) * f;
      });
      for (let i = 0; i < n; i++) {
        // 微弱的向心力，讓不相連的群集不要飄太遠
        disp[i].x += (W / 2 - pos[i].x) * 0.02 * k / 10;
        disp[i].y += (H / 2 - pos[i].y) * 0.02 * k / 10;
        if (i === fixed) continue;
        const d = Math.sqrt(disp[i].x * disp[i].x + disp[i].y * disp[i].y) || 0.01;
        const step = Math.min(d, temp);
        pos[i].x += (disp[i].x / d) * step;
        pos[i].y += (disp[i].y / d) * step;
      }
      temp = Math.max(1, temp * 0.97);
    }
    // 縮放到畫布內
    const pad = opt.pad || 60;
    const xs = pos.map((p) => p.x), ys = pos.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const sx = (W - 2 * pad) / Math.max(maxX - minX, 1), sy = (H - 2 * pad) / Math.max(maxY - minY, 1);
    const s = Math.min(sx, sy);
    const ox = (W - (maxX - minX) * s) / 2, oy = (H - (maxY - minY) * s) / 2;
    const out = {};
    ids.forEach((id, i) => (out[id] = { x: ox + (pos[i].x - minX) * s, y: oy + (pos[i].y - minY) * s }));
    return out;
  }

  const api = { EDGE_TYPES, LEVELS, buildGraph, egoNodes, mastery, levelOf, diagnose, studyPlan, layout };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SciConcepts = api;
})(typeof window !== "undefined" ? window : globalThis);
