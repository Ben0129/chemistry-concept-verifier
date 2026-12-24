"""專有名詞辭庫的共用程式：讀取各科 glossary.json、檢查格式、建立「名詞 ↔ 題目／知識點」索引、找出不建議用詞。

被 tools/build_data.py（打包）與 tools/check_terms.py（用詞校準報告）使用。

辭庫格式（data/<科目>/glossary.json）：
{
  "note": "說明",
  "allow": ["電離層"],            # 選用：含有不建議用詞、但本身正確的詞（校準時略過）
  "terms": [
    {
      "id": "chem-mole",           # 全站唯一，建議「科目-英文」
      "term": "莫耳",              # 標準用詞（題目與知識庫應使用的寫法）
      "en": "mole",                # 英文
      "sym": "mol",                # 選用：符號或單位
      "topics": ["chem3-t2"],      # 所屬知識庫主題（第一個為主要出處，決定在目錄頁中的位置）
      "def": "標準定義",
      "aliases": ["…"],            # 選用：可接受的同義寫法（題目使用不算錯，也會被索引）
      "avoid": ["摩爾"],           # 選用：不建議用詞（大陸用語、舊譯、錯字），校準檢查會標出
      "keys": ["…"],               # 選用：額外的比對字串（只用於題目索引，不顯示）
      "nomatch": true,             # 選用：不要自動比對題目（例如單字名詞「功」「波」）
      "broader": ["id"],           # 選用：上位概念（A 是 B 的一種）——概念網絡
      "prereq": ["id"],            # 選用：先備概念（理解 A 之前要先懂 B）——解題缺陷診斷
      "related": ["id"],           # 選用：相關概念
      "contrast": ["id"],          # 選用：易混淆、需要對比的概念
      "note": "選用：易錯提醒"
    }
  ]
}
題目可另外加 "terms": ["id", …] 手動指定對應名詞（與自動比對的結果合併）。
"""
import json
import os
import re

REL_KEYS = ("broader", "prereq", "related", "contrast")
MARKUP = re.compile(r"[_^]\{([^}]*)\}")


def plain(s):
    """去掉 **粗體** 與 _{下標}、^{上標} 標記，得到用來比對的純文字。"""
    return MARKUP.sub(r"\1", str(s).replace("**", ""))


def load_glossaries(data_dir, subjects):
    """回傳 (terms, allow, errors)。terms 每筆多一個 subject 欄位。"""
    terms, allow, errors = [], [], []
    for sub in subjects:
        p = os.path.join(data_dir, sub["dir"], "glossary.json")
        if not os.path.exists(p):
            continue
        with open(p, encoding="utf-8") as f:
            g = json.load(f)
        allow += g.get("allow", [])
        for t in g["terms"]:
            terms.append({**t, "subject": sub["id"]})
    return terms, allow, errors


def validate(terms, topic_ids, allow):
    errors = []
    ids = {}
    for t in terms:
        for k in ("id", "term", "en", "topics", "def"):
            if not t.get(k):
                errors.append(f"名詞 {t.get('id') or t.get('term')}: 缺少欄位 {k}")
        if t["id"] in ids:
            errors.append(f"名詞 id 重複：{t['id']}")
        ids[t["id"]] = t
        for tp in t.get("topics", []):
            if tp not in topic_ids:
                errors.append(f"名詞 {t['id']}: 找不到知識庫主題 {tp}")
    # 標準用詞與同義詞不可同時是別的名詞的不建議用詞
    standard = {}
    for t in terms:
        for w in [t["term"]] + t.get("aliases", []):
            standard.setdefault(plain(w), []).append(t["id"])
    for t in terms:
        for k in REL_KEYS:
            for r in t.get(k, []):
                if r not in ids:
                    errors.append(f"名詞 {t['id']}: {k} 指向不存在的名詞 {r}")
                if r == t["id"]:
                    errors.append(f"名詞 {t['id']}: {k} 指向自己")
        for a in t.get("avoid", []):
            if plain(a) in standard:
                errors.append(f"名詞 {t['id']}: 不建議用詞「{a}」同時是 {standard[plain(a)]} 的標準寫法或同義詞")
    # 先備（prereq）與上位（broader）關係不可形成循環，否則診斷時會無限追溯
    for key in ("prereq", "broader"):
        state = {}

        def visit(i, path):
            state[i] = 1
            for r in ids[i].get(key, []) if i in ids else []:
                if state.get(r) == 1:
                    errors.append(f"{key} 形成循環：{' → '.join(path + [r])}")
                elif r in ids and not state.get(r):
                    visit(r, path + [r])
            state[i] = 2

        for i in ids:
            if not state.get(i):
                visit(i, [i])
    # 同一科內標準用詞不可重複（不同科可以同名，例如物理與化學的「週期」）
    seen = {}
    for t in terms:
        key = (t["subject"], t["term"])
        if key in seen:
            errors.append(f"同一科的名詞重複：{t['term']}（{seen[key]} 與 {t['id']}）")
        seen[key] = t["id"]
    return errors


class Matcher:
    """以「最長優先」比對名詞：「體積莫耳濃度」不會同時算成「莫耳」。"""

    def __init__(self, terms):
        self.map = {}
        for t in terms:
            if t.get("nomatch"):
                words = t.get("keys", [])
            else:
                words = [t["term"]] + t.get("aliases", []) + t.get("keys", [])
            for w in words:
                w = plain(w)
                if len(w) < 2:
                    continue
                self.map.setdefault(w, []).append(t)
        self.words = sorted(self.map, key=len, reverse=True)
        self.re = re.compile("|".join(re.escape(w) for w in self.words)) if self.words else None

    def find(self, text, subject=None):
        """回傳文字中出現的名詞 id（同名多義時優先取同一科的名詞）。"""
        if not self.re:
            return set()
        found = set()
        for m in self.re.finditer(plain(text)):
            cands = self.map[m.group(0)]
            if len(cands) > 1 and subject:
                own = [c for c in cands if c["subject"] == subject]
                cands = own or cands
            found.update(c["id"] for c in cands)
        return found


class AvoidChecker:
    """找出不建議用詞；若該處其實是某個較長的標準用詞（例如「電離層」中的「電離」）則略過。"""

    def __init__(self, terms, allow):
        self.avoid = {}
        standard = set(allow)
        for t in terms:
            standard.update(plain(w) for w in [t["term"]] + t.get("aliases", []) + t.get("keys", []))
            for a in t.get("avoid", []):
                self.avoid.setdefault(plain(a), t)
        self.shields = {a: [s for s in standard if a in s and s != a] for a in self.avoid}
        words = sorted(self.avoid, key=len, reverse=True)
        self.re = re.compile("|".join(re.escape(w) for w in words)) if words else None

    def find(self, text):
        """回傳 [(不建議用詞, 名詞, 前後文)]。"""
        if not self.re:
            return []
        s = plain(text)
        out = []
        for m in self.re.finditer(s):
            a, p = m.group(0), m.start()
            if any(self._covered(s, p, a, sh) for sh in self.shields[a]):
                continue
            ctx = s[max(0, p - 12): p + len(a) + 12].replace("\n", " ")
            out.append((a, self.avoid[a], ctx))
        return out

    @staticmethod
    def _covered(s, p, a, shield):
        off = shield.find(a)
        while off >= 0:
            q = p - off
            if q >= 0 and s[q: q + len(shield)] == shield:
                return True
            off = shield.find(a, off + 1)
        return False


def iter_texts(subjects):
    """逐一產生 (種類, id, 科目, 欄位, 文字)，涵蓋知識庫與題庫中所有會顯示給學生的文字。"""
    for s in subjects:
        for u in s["knowledge"]:
            for k in ("title", "summary", "subunits"):
                if u.get(k):
                    yield "unit", u["id"], s["id"], k, u[k]
            for t in u["topics"]:
                yield "topic", t["id"], s["id"], "title", t["title"]
                for i, x in enumerate(t.get("points", [])):
                    yield "topic", t["id"], s["id"], f"points[{i}]", x
                for i, x in enumerate(t.get("exam_tips", [])):
                    yield "topic", t["id"], s["id"], f"exam_tips[{i}]", x
                for i, m in enumerate(t.get("misconceptions", [])):
                    yield "topic", t["id"], s["id"], f"misconceptions[{i}]", m["wrong"] + "\n" + m["right"]
                for i, f in enumerate(t.get("formulas", [])):
                    yield "topic", t["id"], s["id"], f"formulas[{i}]", f["name"] + "\n" + f["expr"]
                if t.get("table"):
                    yield "topic", t["id"], s["id"], "table", "\n".join("　".join(r) for r in t["table"])
        for f in s["questions"]:
            for b in f["banks"]:
                groups = {g["id"]: g for g in b.get("groups", [])}
                for q in b["questions"]:
                    g = groups.get(q.get("group"))
                    if g:  # 題組共用的情境也算在每一題的文字裡
                        yield "question", q["id"], s["id"], "group", "\n".join([g.get("intro", "")] + ["　".join(r) for r in g.get("table", [])])
                    yield "question", q["id"], s["id"], "stem", q["stem"]
                    yield "question", q["id"], s["id"], "options", "\n".join(q["options"])
                    yield "question", q["id"], s["id"], "explain", q.get("explain", "")
                    if q.get("table"):
                        yield "question", q["id"], s["id"], "table", "\n".join("　".join(r) for r in q["table"])
                m = b.get("mixed")
                if m:
                    yield "question", m["id"], s["id"], "title", m.get("title", "")
                    yield "question", m["id"], s["id"], "stem", "\n".join(m.get(k, "") for k in ("intro", "stem"))
                    for i, part in enumerate(m.get("parts", [])):
                        yield "question", m["id"], s["id"], f"parts[{i}].q", part.get("q", "")
                        yield "question", m["id"], s["id"], f"parts[{i}].explain", part.get("a", "") + "\n" + part.get("rubric", "")
                    if m.get("table"):
                        yield "question", m["id"], s["id"], "table", "\n".join("　".join(r) for r in m["table"])
        for mk in s.get("mocks", []):  # 分科測驗全真模擬試題
            groups = {g["id"]: g for g in mk.get("groups", [])}
            for q in mk["questions"]:
                yield from _question_texts(q, groups.get(q.get("group")), s["id"])
            for m in mk["mixeds"]:
                yield "question", m["id"], s["id"], "title", m["title"]
                yield "question", m["id"], s["id"], "stem", _context(m)
                for i, part in enumerate(m["parts"]):
                    if part.get("options"):
                        yield from _question_texts(part, None, s["id"])
                    else:
                        yield "question", m["id"], s["id"], f"parts[{i}].q", part["q"]
                        yield "question", m["id"], s["id"], f"parts[{i}].explain", part["a"] + "\n" + part["rubric"]


def _context(g):
    return "\n".join([g.get("intro", "")] + ["　".join(r) for r in g.get("table", [])])


def _question_texts(q, group, sid):
    if group:
        yield "question", q["id"], sid, "group", _context(group)
    yield "question", q["id"], sid, "stem", q["stem"]
    yield "question", q["id"], sid, "options", "\n".join(q["options"])
    yield "question", q["id"], sid, "explain", q["explain"]
    if q.get("table"):
        yield "question", q["id"], sid, "table", "\n".join("　".join(r) for r in q["table"])


def index(terms, allow, subjects):
    """回傳 (每個名詞出現的題目與主題, 不建議用詞清單)。"""
    matcher, checker = Matcher(terms), AvoidChecker(terms, allow)
    by_id = {t["id"]: t for t in terms}
    q_of = {t["id"]: set() for t in terms}
    t_of = {t["id"]: set() for t in terms}
    issues = []
    # 學測與分科測驗的題目分開索引：名詞只連到同一種考試的題目與主題
    exam = {s["id"]: s.get("exam", "gsat") for s in subjects}
    same = {(t["id"], e) for t in terms for e in set(exam.values()) if exam.get(t["subject"], "gsat") == e}
    for kind, oid, sid, field, text in iter_texts(subjects):
        # 詳解常提到干擾選項的概念、混合題標題都寫「混合題：」，只用題幹、選項、表格與混合題各小題建立題目索引
        if kind == "question" and not field.endswith("explain") and field != "title":
            for tid in matcher.find(text, sid):
                if (tid, exam[sid]) in same:
                    q_of[tid].add(oid)
        elif kind == "topic":
            for tid in matcher.find(text, sid):
                if (tid, exam[sid]) in same:
                    t_of[tid].add(oid)
        for a, t, ctx in checker.find(text):
            issues.append({"kind": kind, "id": oid, "subject": sid, "field": field, "found": a,
                           "term": t["id"], "suggest": t["term"], "context": ctx})
    # 題目手動指定的 terms
    for s in subjects:
        for f in s["questions"]:
            for b in f["banks"]:
                for item in list(b["questions"]) + ([b["mixed"]] if b.get("mixed") else []):
                    for tid in item.get("terms", []):
                        if tid in q_of:
                            q_of[tid].add(item["id"])
    # 名詞本身所屬的主題一定算在內
    for t in terms:
        t_of[t["id"]].update(t["topics"])
    return q_of, t_of, issues, by_id
