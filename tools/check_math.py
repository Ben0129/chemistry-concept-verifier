"""驗算題庫詳解、參考答案與知識庫中寫出的數值算式。

用法：python3 tools/check_math.py [-v] [單元或試卷代碼開頭 ...]
做法：把文字切成「甲 ＝ 乙 ≈ 丙」的等式鏈，凡是相鄰兩側都是純數值算式（可帶單位）且至少一側含運算符號，
就計算兩側的值並比較；單位的字首（k、m、μ、n…）、%、時間單位會一併換算。
只檢查「寫出來的算式」是否算對，不能判斷題意、公式選用與答案字母是否正確，那些仍要人工審題。
不相符時回傳 1，請逐條確認是算錯，還是寫法讓程式誤判（例如省略單位換算）。
"""
import glob
import json
import math
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PREFIX = {"": 1, "k": 1e3, "M": 1e6, "G": 1e9, "c": 1e-2, "m": 1e-3, "μ": 1e-6, "n": 1e-9, "p": 1e-12, "h": 1e2}
UNITS = {p + u: f for u in ("m", "g", "s", "J", "W", "V", "A", "N", "Pa", "Hz", "eV", "mol", "T", "C", "L", "Ω", "M") for p, f in PREFIX.items()}
UNITS.update({"%": 0.01, "‰": 0.001, "ppm": 1e-6, "min": 60, "h": 3600, "小時": 3600, "分鐘": 60, "分": 60, "秒": 1, "天": 86400, "年": 3.156e7,
              "atm": 1, "mmHg": 1, "K": 1, "°C": 1, "倍": 1, "個": 1, "AU": 1, "公分": 0.01, "公尺": 1, "公里": 1000, "公斤": 1000, "公噸": 1e6, "kWh": 3.6e6})


def norm(s):
    s = s.replace("**", "").replace("（", "(").replace("）", ")")
    for a, b in (("＋", "+"), ("−", "-"), ("–", "-"), ("×", "*"), ("÷", "/"), ("·", "*"), ("½", "0.5*"), ("π", "(3.14159265)")):
        s = s.replace(a, b)
    s = re.sub(r"0\.5\*\s*\*", "0.5*", s)
    s = re.sub(r"(\d(?:\.\d+)?)\s*\*\s*10\^\{([+-]?\d+)\}", r"\1e\2", s)  # 科學記號視為一個數
    s = re.sub(r"(?<![\d.])10\^\{([+-]?\d+)\}", r"1e\1", s)
    s = re.sub(r"\^\{([^{}]*)\}", r"**(\1)", s)
    s = re.sub(r"√\s*\(", "sqrt(", s)
    s = re.sub(r"√\s*([\d.]+)", r"sqrt(\1)", s)
    return s


NUM = r"\d+(?:\.\d+)?(?:e[+-]?\d+)?"


def unit_of(u):
    """單位 → (換算倍率, 基本單位)；不認得的單位回傳 None"""
    u = re.sub(r"\*\*\([^)]*\)", "", u.strip())
    if not u:
        return 1.0, ""
    if re.fullmatch(r"[\u4e00-\u9fff]{1,3}", u) and u not in UNITS:
        return 1.0, u
    f, dim = 1.0, []
    for i, x in enumerate(u.split("/")):
        x = x.strip("()")
        if x not in UNITS and x != "rad":
            return None
        k = UNITS.get(x, 1.0)
        f = f * k if i == 0 else f / k
        dim.append({"min": "s", "h": "s", "小時": "s", "分鐘": "s", "分": "s", "秒": "s", "天": "s", "年": "s", "公尺": "m", "公分": "m", "公里": "m",
                    "公斤": "g", "公噸": "g", "‰": "%", "ppm": "%", "倍": "", "kWh": "J"}.get(x, x[-2:] if x[-2:] in ("Pa", "Hz", "eV") else "mol" if x.endswith("mol") else x if x in ("atm", "mmHg", "rad", "AU") else x[-1]))
    return f, "/".join(dim)


def value(expr):
    """回傳 dict：值、有效位數、是否含運算、單位；不是純數值算式時回傳 None"""
    s = norm(expr).strip()
    s = re.sub(r"^(?:約為|約|即|共|得|也就是|大約|淨增加)\s*", "", s)
    m = re.match(rf"^(.*?(?:{NUM}|\)))\s*((?!e[+-]?\d)[A-Za-zμΩ°%‰\u4e00-\u9fff].*)?$", s)
    if not m:
        return None
    s, u = m.group(1), re.sub(r"\s*\([^\d]*\)$", "", (m.group(2) or "").strip())
    if u[:1] in ("%", "‰") and (re.search(r"\d", u) or re.search(r"[*/]", s)):  # 算式中含百分比
        s, u = s + u, ""
    unit = unit_of(u)
    if unit is None:
        return None
    s = re.sub(rf"({NUM})\s*%", r"(\1*0.01)", s)
    s = re.sub(rf"({NUM})\s*‰", r"(\1*0.001)", s)
    if not re.fullmatch(rf"(?:sqrt|{NUM}|[\s()+\-*/])+", s) or re.search(r"\d\s+\d", s):
        return None
    s = re.sub(r"(\d|\))\s*(?=\(|sqrt)", r"\1*", s)
    try:
        v = eval(s, {"__builtins__": {}, "sqrt": math.sqrt})  # 只剩數字與運算符號
    except Exception:
        return None
    lead = re.match(r"\(*-?(\d+(?:\.\d+)?)", s)
    digits = lead.group(1) if lead else "1.00"
    sig = len((digits if "." in digits else digits.rstrip("0")).replace(".", "").lstrip("0"))  # 整數結尾的 0 不算有效位數
    return {"v": v, "f": unit[0], "dim": unit[1], "sig": sig or 1, "op": bool(re.search(r"\*|/|\+|sqrt|\d\s*-", re.sub(r"e[+-]", "e", s)))}


def tolerance(x):
    if x["op"]:
        return 0.015
    return {1: 0.34, 2: 0.055}.get(x["sig"], 0.012)


def check(text):
    """逐一產生 (左, 右, 左值, 右值, 是否相符)"""
    for seg in re.split(r"[。；，、！？＞＜≥≤→⇌]|\n|(?<!\d)：|：(?!\d)", text):
        chain = re.split(r"([＝≈])", seg)
        for a, sign, b in zip(chain[::2], chain[1::2], chain[2::2]):
            a = re.sub(r"^\s*(?:\([A-E]\))+\s*", "", a)
            if a.strip() == "π" or re.fullmatch(r"\s*\d{4} 年\s*", a):  # 滲透壓的符號、西元年
                continue
            x, y = value(a), value(b)
            if not x:  # 去掉算式前面的文字，例如「換成小時為 15000 ÷ 3600」
                a = re.sub(r"^.*[\u4e00-\u9fff]\s*(?=[\d(（√½])", "", a)
                x = value(a)
            if not x or not y or not (x["op"] or y["op"]):
                continue
            if not x["op"] and re.search(r"[\u4e00-\u9fff]{2}", x["dim"]):
                continue  # 例如「至少 1 個患者 ＝ 1 − 9/16」，左側是敘述不是算式
            if x["dim"] and y["dim"] and x["dim"] != y["dim"]:
                continue  # 單位種類不同（例如 eV 換成 J），不是單純的數值等式
            if x["dim"] and y["dim"]:
                p, q = x["v"] * x["f"], y["v"] * y["f"]
            else:  # 只有一側寫出單位：可能省略了相同單位，也可能省略了基本單位，兩種寫法都接受
                p, q = min(((x["v"], y["v"]), (x["v"] * x["f"], y["v"] * y["f"])), key=lambda t: abs(t[0] - t[1]) / (abs(t[1]) or 1))
            tol = max(tolerance(x) if y["op"] else 0, tolerance(y), 0.1 if sign == "≈" and y["op"] else 0)
            yield a.strip(), b.strip(), p, q, abs(p - q) <= tol * abs(q) or abs(p - q) < 1e-300


def texts(d):
    for b in d.get("banks", []):
        for q in b["questions"]:
            yield q["id"], q["explain"]
        if b.get("mixed"):
            for i, p in enumerate(b["mixed"]["parts"], 1):
                yield f'{b["mixed"]["id"]}-{i}', p["a"]
    for q in d.get("questions", []):
        yield q["id"], q["explain"]
    for m in d.get("mixeds", []):
        for i, p in enumerate(m["parts"], 1):
            yield f'{m["id"]}-{i}', p.get("explain") or p["a"]
    for t in d.get("topics", []):
        for s in strings({k: v for k, v in t.items() if k != "id"}):
            yield t["id"], s


def strings(x):
    if isinstance(x, str):
        yield x
    elif isinstance(x, dict):
        for v in x.values():
            yield from strings(v)
    elif isinstance(x, list):
        for v in x:
            yield from strings(v)


def main():
    verbose = "-v" in sys.argv
    only = [a for a in sys.argv[1:] if a != "-v"]
    n, ids, bad = 0, set(), []
    for f in sorted(p for k in ("questions", "mocks", "knowledge") for p in glob.glob(os.path.join(ROOT, "data", "*", k, "*.json"))):
        for qid, s in texts(json.load(open(f, encoding="utf-8"))):
            if only and not any(qid.startswith(o) for o in only):
                continue
            for a, b, x, y, hit in check(s):
                n += 1
                ids.add(qid)
                if verbose:
                    print(f"{'  ' if hit else '!!'} {qid}: {a} ＝ {b}  [{x:.4g}, {y:.4g}]")
                if not hit:
                    bad.append(f"{qid}: {a} ＝ {b}（計算得 {x:.4g} 與 {y:.4g}）")
    for b in bad:
        print("不相符", b)
    print(f"驗算 {n} 個數值等式（{len(ids)} 題或主題），不相符 {len(bad)} 個")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
