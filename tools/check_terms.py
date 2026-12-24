"""專有名詞辭庫的用詞校準檢查。

用法：
  python3 tools/check_terms.py            檢查辭庫格式，並列出題庫與知識庫中的不建議用詞
  python3 tools/check_terms.py --unused   另外列出沒有任何題目用到的名詞（找出題庫沒有覆蓋的概念）
  python3 tools/check_terms.py --strict   有不建議用詞時以非零代碼結束（可放進 CI）

辭庫在 data/<科目>/glossary.json，格式見 tools/terms_lib.py。
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import terms_lib as TL  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")


def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def load_subjects():
    meta = load(os.path.join(DATA, "subjects.json"))
    out = []
    for sub in meta["subjects"]:
        d = os.path.join(DATA, sub["dir"])
        if not os.path.exists(os.path.join(d, "curriculum.json")):
            continue
        s = {**sub, "knowledge": [], "questions": []}
        for p in sorted(glob.glob(os.path.join(d, "knowledge", "*.json"))):
            s["knowledge"].append(load(p))
        s["knowledge"].sort(key=lambda u: u["order"])
        for p in sorted(glob.glob(os.path.join(d, "questions", "*.json"))):
            s["questions"].append(load(p))
        for p in sorted(glob.glob(os.path.join(d, "mocks", "*.json"))):
            s.setdefault("mocks", []).append(load(p))
        out.append(s)
    return meta["subjects"], out


def main():
    args = set(sys.argv[1:])
    meta, subjects = load_subjects()
    terms, allow, errors = TL.load_glossaries(DATA, meta)
    topic_ids = {t["id"] for s in subjects for u in s["knowledge"] for t in u["topics"]}
    errors += TL.validate(terms, topic_ids, allow)
    for e in errors:
        print("ERROR", e)
    if errors:
        sys.exit(1)
    q_of, t_of, issues, by_id = TL.index(terms, allow, subjects)

    names = {s["id"]: s["name"] for s in meta}
    print(f"辭庫：{len(terms)} 個名詞（" + "、".join(f"{names[sid]} {sum(1 for t in terms if t['subject'] == sid)}" for sid in names if any(t['subject'] == sid for t in terms)) + "）")
    covered = sum(1 for t in terms if q_of[t["id"]])
    print(f"題目索引：{covered} 個名詞至少出現在 1 題（{round(covered * 100 / len(terms))}%）")

    if issues:
        print(f"\n不建議用詞：{len(issues)} 處")
        for i in issues:
            print(f"WARN  {i['kind']} {i['id']} {i['field']}：「{i['found']}」→ 建議改為「{i['suggest']}」　…{i['context']}…")
    else:
        print("\n不建議用詞：0 處")

    if "--unused" in args:
        unused = [t for t in terms if not q_of[t["id"]]]
        print(f"\n沒有題目用到的名詞：{len(unused)} 個")
        for t in unused:
            print(f"  {names[t['subject']]}  {t['topics'][0]}  {t['term']}")

    if issues and "--strict" in args:
        sys.exit(2)


if __name__ == "__main__":
    main()
