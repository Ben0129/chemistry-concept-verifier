"""把 data/ 下各科的 JSON 打包成 assets/data.js，讓網站可直接開啟（不需要伺服器）。

用法：python3 tools/build_data.py
資料結構：data/subjects.json 列出各科；每科資料夾內有 curriculum.json、knowledge/*.json、questions/*.json。
分科測驗的科目（subjects.json 中 "exam": "ast"）沒有 questions/，改放整份考卷 mocks/*.json。
同時做基本檢查：代碼是否存在於該科 curriculum.json、單元與題號是否全站唯一、題目所屬單元是否有知識庫。
各科的 glossary.json（專有名詞辭庫）也一併檢查並打包，並建立「名詞 ↔ 題目／知識點」索引與不建議用詞清單
（詳細報告請執行 tools/check_terms.py）。
"""
import glob
import hashlib
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import terms_lib as TL  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "assets", "data.js")


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def split_codes(s):
    return [c.strip() for c in re.split(r"[、,，\s]+", s) if c.strip()]


def main():
    errors = []
    meta = load(os.path.join(DATA, "subjects.json"))
    all_codes = {}
    subjects = []
    seen_units, seen_ids = set(), set()
    for sub in meta["subjects"]:
        d = os.path.join(DATA, sub["dir"])
        if not os.path.exists(os.path.join(d, "curriculum.json")):
            print(f"WARN  {sub['name']}：尚無資料夾 data/{sub['dir']}，略過")
            continue
        cur = load(os.path.join(d, "curriculum.json"))
        for c in cur["codes"]:
            if c["code"] in all_codes:
                errors.append(f"代碼重複：{c['code']}（{all_codes[c['code']]} 與 {sub['name']}）")
            all_codes[c["code"]] = sub["name"]
        subjects.append({**sub, "curriculum": cur, "knowledge": [], "questions": []})

    # 各科題目與知識點都可以引用任何一科的代碼（例如生物題引用化學的碳循環），方便跨科連結
    valid = set(all_codes)
    for s in subjects:
        d = os.path.join(DATA, s["dir"])
        for p in sorted(glob.glob(os.path.join(d, "knowledge", "*.json"))):
            u = load(p)
            if u["id"] in seen_units:
                errors.append(f"{p}: 單元 id 重複 {u['id']}")
            seen_units.add(u["id"])
            for t in u["topics"]:
                if t["id"] in seen_ids:
                    errors.append(f"{p}: 主題 id 重複 {t['id']}")
                seen_ids.add(t["id"])
                for c in t["codes"]:
                    if c not in valid:
                        errors.append(f"{os.path.relpath(p, ROOT)} {t['id']}: 未知代碼 {c}")
            s["knowledge"].append(u)
        s["knowledge"].sort(key=lambda u: u["order"])
        unit_ids = {u["id"] for u in s["knowledge"]}
        for p in sorted(glob.glob(os.path.join(d, "questions", "*.json"))):
            q = load(p)
            rel = os.path.relpath(p, ROOT)
            if q["unit_id"] not in unit_ids:
                errors.append(f"{rel}: unit_id {q['unit_id']} 沒有對應的知識庫")
            for bank in q["banks"]:
                items = list(bank["questions"]) + ([bank["mixed"]] if bank.get("mixed") else []) + bank.get("groups", [])
                for item in items:
                    if item["id"] in seen_ids:
                        errors.append(f"{rel}: 題號重複 {item['id']}")
                    seen_ids.add(item["id"])
                    for c in split_codes(item.get("code", "")):
                        if c not in valid:
                            errors.append(f"{rel} {item['id']}: 未知代碼 {c}")
            s["questions"].append(q)
        for p in sorted(glob.glob(os.path.join(d, "mocks", "*.json"))):
            mk = load(p)
            rel = os.path.relpath(p, ROOT)
            mc = [x for m in mk["mixeds"] for x in m["parts"] if x.get("options")]
            for item in mk["questions"] + mk["mixeds"] + mc + mk.get("groups", []):
                if item["id"] in seen_ids:
                    errors.append(f"{rel}: 題號重複 {item['id']}")
                seen_ids.add(item["id"])
                for c in split_codes(item.get("code", "")):
                    if c not in valid:
                        errors.append(f"{rel} {item['id']}: 未知代碼 {c}")
            for item in mk["questions"] + mk["mixeds"]:
                if item.get("unit") not in unit_ids:
                    errors.append(f"{rel} {item['id']}: unit「{item.get('unit')}」沒有對應的知識庫")
            s.setdefault("mocks", []).append(mk)
        order = {u["id"]: u["order"] for u in s["knowledge"]}
        s["questions"].sort(key=lambda q: order.get(q["unit_id"], 99))

    # 專有名詞辭庫
    terms, allow, g_err = TL.load_glossaries(DATA, meta["subjects"])
    topic_ids = {t["id"] for s in subjects for u in s["knowledge"] for t in u["topics"]}
    errors += g_err + TL.validate(terms, topic_ids, allow)
    term_ids = {t["id"] for t in terms}
    for s in subjects:
        for q in s["questions"]:
            for bank in q["banks"]:
                for item in list(bank["questions"]) + ([bank["mixed"]] if bank.get("mixed") else []):
                    for tid in item.get("terms", []):
                        if tid not in term_ids:
                            errors.append(f"{item['id']}: terms 指向不存在的名詞 {tid}")

    # 學測考古題專區：歷屆試題索引（連到大考中心官網），可選擇對應站內題庫（bank: "<unit_id>/<bank key>"）
    past = None
    past_path = os.path.join(DATA, "past_exams.json")
    if os.path.exists(past_path):
        past = load(past_path)
        bank_keys = {f"{q['unit_id']}/{b['key']}" for s in subjects for q in s["questions"] for b in q["banks"]}
        seen_past = set()
        for e in past["exams"]:
            if e["id"] in seen_past:
                errors.append(f"past_exams.json: id 重複 {e['id']}")
            seen_past.add(e["id"])
            for k in ("paper", "answer", "sheet", "rubric"):
                if e.get(k) and not e[k].startswith("https://www.ceec.edu.tw/"):
                    errors.append(f"past_exams.json {e['id']}: {k} 不是大考中心網址")
            if e.get("bank") and e["bank"] not in bank_keys:
                errors.append(f"past_exams.json {e['id']}: bank 指向不存在的題庫 {e['bank']}")
        # 站內作答的歷屆試題：data/past/<id>.json，依卷面題號排列（kind: choice／open）
        past["papers"] = []
        for pp in sorted(glob.glob(os.path.join(DATA, "past", "*.json"))):
            paper = load(pp)
            rel = os.path.relpath(pp, ROOT)
            gids = {g["id"] for g in paper["groups"]}
            nums = [it["num"] for it in paper["items"]]
            if nums != list(range(1, len(nums) + 1)):
                errors.append(f"{rel}: 題號不連續")
            def img_ok(where, v):
                for src in (v if isinstance(v, list) else [v]):
                    if src and not os.path.exists(os.path.join(DATA, "img", src)):
                        errors.append(f"{rel} {where}: 找不到圖檔 data/img/{src}")
            for g in paper["groups"]:
                img_ok(g["id"], g.get("image"))
            for it in paper["items"]:
                if it["id"] in seen_ids:
                    errors.append(f"{rel}: 題號重複 {it['id']}")
                seen_ids.add(it["id"])
                if it.get("group") and it["group"] not in gids:
                    errors.append(f"{rel} {it['id']}: group 不存在 {it['group']}")
                img_ok(it["id"], it.get("image"))
                if it["kind"] == "choice":
                    letters = "ABCDEF"[:len(it["options"])]
                    if it["type"] not in ("單選", "多選") or not it["answer"] or any(c not in letters for c in it["answer"]) \
                            or (it["type"] == "單選" and len(it["answer"]) != 1):
                        errors.append(f"{rel} {it['id']}: 題型或答案不正確")
                    if not it.get("explain"):
                        errors.append(f"{rel} {it['id']}: 缺少詳解")
                else:
                    for k, part in enumerate(it["parts"]):
                        if not (part.get("a") and part.get("rubric") and part.get("points")):
                            errors.append(f"{rel} {it['id']} 第 {k + 1} 小題: 缺少參考答案、評分原則或配分")
                        img_ok(it["id"], part.get("answerImage"))
            past["papers"].append(paper)
        paper_ids = {pp["id"] for pp in past["papers"]}
        for e in past["exams"]:
            if e.get("online") and e["online"] not in paper_ids:
                errors.append(f"past_exams.json {e['id']}: online 指向不存在的試卷 {e['online']}")

    for e in errors:
        print("ERROR", e)
    if errors:
        sys.exit(1)

    q_of, t_of, issues, _ = TL.index(terms, allow, subjects)
    keep = ("id", "term", "en", "sym", "subject", "topics", "def", "aliases", "avoid", "note") + TL.REL_KEYS
    glossary = {
        "terms": [{**{k: t[k] for k in keep if t.get(k)}, "q": sorted(q_of[t["id"]]), "t": sorted(t_of[t["id"]])} for t in terms],
        "issues": issues,
    }
    bundle = {"title": meta["title"], "subjects": subjects, "glossary": glossary}
    if past:
        bundle["pastExams"] = past
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// 由 tools/build_data.py 自動產生，請勿手動修改；請編輯 data/ 下的 JSON。\n")
        f.write("window.SCI_DATA = ")
        json.dump(bundle, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    for s in subjects:
        n_t = sum(len(u["topics"]) for u in s["knowledge"])
        n_q = sum(len(b["questions"]) for q in s["questions"] for b in q["banks"])
        n_m = sum(1 for q in s["questions"] for b in q["banks"] if b.get("mixed"))
        for mk in s.get("mocks", []):
            n_q += len(mk["questions"]) + sum(1 for m in mk["mixeds"] for x in m["parts"] if x.get("options"))
            n_m += len(mk["mixeds"])
        print(f"{s['name']}：{len(s['knowledge'])} 單元、{n_t} 主題；{n_q} 題選擇題、{n_m} 組混合題"
              + (f"（{len(s['mocks'])} 回全真模擬試題）" if s.get("mocks") else ""))
    if past:
        print(f"考古題專區：{len(past['exams'])} 個年度（{sum(1 for e in past['exams'] if e.get('bank') or e.get('online'))} 個可在站內作答）"
              + "".join(f"；{pp['title']} {len(pp['items'])} 題" for pp in past["papers"]))
    print(f"名詞辭庫：{len(terms)} 個名詞，{sum(1 for t in terms if q_of[t['id']])} 個有對應題目；不建議用詞 {len(issues)} 處"
          + ("（執行 python3 tools/check_terms.py 查看）" if issues else ""))
    print(f"→ {os.path.relpath(OUT, ROOT)}")
    stamp_index()


def stamp_index():
    """在 index.html 的 assets/*.js、*.css 連結加上 ?v=內容雜湊，檔案一改網址就跟著變，
    瀏覽器（以及 GitHub Pages 約 10 分鐘的快取）不會繼續用舊檔。"""
    path = os.path.join(ROOT, "index.html")
    with open(path, encoding="utf-8") as f:
        html = f.read()

    def repl(m):
        with open(os.path.join(ROOT, "assets", m.group(1)), "rb") as af:
            v = hashlib.sha1(af.read()).hexdigest()[:8]
        return f'"assets/{m.group(1)}?v={v}"'

    new = re.sub(r'"assets/([\w.-]+\.(?:js|css))(?:\?v=\w+)?"', repl, html)
    if new != html:
        with open(path, "w", encoding="utf-8") as f:
            f.write(new)
        print("→ index.html（更新資源版本號）")


if __name__ == "__main__":
    main()
