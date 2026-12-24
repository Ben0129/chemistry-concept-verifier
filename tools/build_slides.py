#!/usr/bin/env python3
"""把知識庫轉成 PowerPoint 投影片：slides/<單元代號>.pptx（每單元一檔）。

分頁與字級由 assets/slides.js 決定（與網站的投影片播放相同），本程式只負責排版成 PPT。
需要：Node.js（執行 slides.js）與 python-pptx（pip install python-pptx）。

用法：
  python3 tools/build_data.py      # 先更新 assets/data.js
  python3 tools/build_slides.py    # 產生全部單元
  python3 tools/build_slides.py chem3 phys1   # 只產生指定單元
  python3 tools/build_slides.py --check       # 只檢查 PPT 是否與知識庫一致（不寫檔）
"""
import json
import re
import subprocess
import sys
from pathlib import Path

from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "slides"
SITE_URL = "https://ben0129.github.io/chemistry-concept-verifier/"
FONT = "Microsoft JhengHei"  # Windows／Office 內建的繁體中文字型；其他系統會自動替代

TEXT = RGBColor(0x1C, 0x24, 0x30)
MUTED = RGBColor(0x5D, 0x6B, 0x7C)
LINE = RGBColor(0xDD, 0xE2, 0xE8)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
BAD = RGBColor(0xC0, 0x39, 0x2B)
OK = RGBColor(0x1A, 0x7F, 0x4B)
TIP_BG = RGBColor(0xFF, 0xF4, 0xD6)
TIP_FG = RGBColor(0x9A, 0x67, 0x00)
MIS_BG = RGBColor(0xF0, 0xF2, 0xF5)
ROW_ALT = RGBColor(0xF6, 0xF7, 0xF9)

NODE_EXPORT = r"""
const fs = require("fs"), vm = require("vm"), path = require("path");
const root = process.argv[1];
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "assets/data.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(root, "assets/slides.js"), "utf8"), ctx);
const D = ctx.window.SCI_DATA, S = ctx.window.SciSlides, siteUrl = process.argv[2];
const out = { geom: S.GEOM, title: D.title, units: [] };
for (const s of D.subjects) for (const u of s.knowledge) {
  let n = 0;
  for (const f of s.questions) if (f.unit_id === u.id) for (const b of f.banks) n += b.questions.length;
  // 分科測驗的題目在 mocks：題目各自標註 unit，題組小題沒標時跟著題組
  for (const m of s.mocks || []) {
    n += m.questions.filter((q) => q.unit === u.id).length;
    for (const x of m.mixeds) n += x.parts.filter((p) => p.options && (p.unit || x.unit) === u.id).length;
  }
  out.units.push({ id: u.id, subject: s.name, order: u.order, title: u.title,
    deck: S.buildDeck(u, s, { questionCount: n, siteUrl }) });
}
process.stdout.write(JSON.stringify(out));
"""


def load_decks():
    res = subprocess.run(["node", "-e", NODE_EXPORT, str(ROOT), SITE_URL], capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


def rgb(hex_color):
    h = hex_color.lstrip("#")
    return RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def mix(color, ratio):
    """把顏色與白色混合（ratio＝原色比例），用於淡色底。"""
    return RGBColor(*(round(c * ratio + 255 * (1 - ratio)) for c in color))


# ---------- 文字 ----------
TOKEN = re.compile(r"\*\*(.+?)\*\*|_\{([^}]*)\}|\^\{([^}]*)\}")


def runs_of(text):
    """把 **粗體**、_{下標}、^{上標} 轉成 (文字, 樣式) 片段；粗體內可再含上下標。"""
    out = []

    def walk(s, bold):
        pos = 0
        for m in TOKEN.finditer(s):
            if m.start() > pos:
                out.append((s[pos:m.start()], bold, None))
            if m.group(1) is not None:
                walk(m.group(1), True)
            elif m.group(2) is not None:
                out.append((m.group(2), bold, "sub"))
            else:
                out.append((m.group(3), bold, "sup"))
            pos = m.end()
        if pos < len(s):
            out.append((s[pos:], bold, None))

    walk(text, False)
    return out


def style_run(run, size, color=TEXT, bold=False, baseline=None):
    f = run.font
    f.size = Pt(size)
    f.bold = bold
    f.color.rgb = color
    f.name = FONT
    rpr = run._r.get_or_add_rPr()
    for tag in ("a:ea", "a:cs"):
        el = rpr.find(qn(tag))
        if el is None:
            el = etree.SubElement(rpr, qn(tag))
        el.set("typeface", FONT)
    if baseline:
        rpr.set("baseline", "-25000" if baseline == "sub" else "30000")


def add_rich(p, text, size, color=TEXT, bold=False):
    for t, b, base in runs_of(text):
        r = p.add_run()
        r.text = t
        style_run(r, size, color, bold or b, base)


def add_plain(p, text, size, color=TEXT, bold=False):
    r = p.add_run()
    r.text = text
    style_run(r, size, color, bold)


def para_format(p, size, space_before=0, bullet=None, bullet_color=None, indent=0.0, align=None, line=1.3):
    p.line_spacing = Pt(size * line)  # 固定行高（點數），與 slides.js 的估算及網站的 line-height 一致
    p.space_before = Pt(space_before)
    p.space_after = Pt(0)
    if align is not None:
        p.alignment = align
    ppr = p._p.get_or_add_pPr()
    if bullet:
        ppr.set("marL", str(Emu(Inches(indent))))
        ppr.set("indent", str(-Emu(Inches(indent))))
        if bullet_color is not None:
            clr = etree.SubElement(ppr, qn("a:buClr"))
            etree.SubElement(clr, qn("a:srgbClr")).set("val", str(bullet_color))
        etree.SubElement(ppr, qn("a:buFont")).set("typeface", FONT)
        etree.SubElement(ppr, qn("a:buChar")).set("char", bullet)
    else:
        etree.SubElement(ppr, qn("a:buNone"))


def textbox(slide, x, y, w, h, anchor=MSO_ANCHOR.TOP, margin=0.0):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    for side in ("left", "right", "top", "bottom"):
        setattr(tf, f"margin_{side}", Inches(margin))
    return tb, tf


def rect(slide, x, y, w, h, fill, shape=MSO_SHAPE.RECTANGLE):
    s = slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
    s.fill.solid()
    s.fill.fore_color.rgb = fill
    s.line.fill.background()
    s.shadow.inherit = False
    if shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        s.adjustments[0] = 0.06
    return s


# ---------- 版面 ----------
def chrome(slide, s, G, color):
    """一般投影片的共同元素：上方色條、科目與代碼、標題、分隔線、頁尾。"""
    rect(slide, 0, 0, G["w"], 0.12, color)
    _, tf = textbox(slide, G["margin"], 0.3, G["body"]["w"], 0.35)
    add_plain(tf.paragraphs[0], s["kicker"], 13, color, True)
    _, tf = textbox(slide, G["margin"], G["titleY"], G["body"]["w"], G["titleH"], MSO_ANCHOR.MIDDLE)
    para_format(tf.paragraphs[0], s["titlePt"], line=1.2)
    add_rich(tf.paragraphs[0], s["title"], s["titlePt"], TEXT, True)
    ln = slide.shapes.add_connector(1, Inches(G["margin"]), Inches(1.6), Inches(G["margin"] + G["body"]["w"]), Inches(1.6))
    ln.line.color.rgb = LINE
    ln.line.width = Pt(1)
    _, tf = textbox(slide, G["margin"], G["footY"], 9.5, 0.35)
    add_plain(tf.paragraphs[0], s["label"], 11, MUTED)
    _, tf = textbox(slide, G["w"] - G["margin"] - 2, G["footY"], 2, 0.35)
    tf.paragraphs[0].alignment = PP_ALIGN.RIGHT
    add_plain(tf.paragraphs[0], f'{s["index"]} / {s["total"]}', 11, MUTED)


def body_box(slide, G, pad=0.0):
    b = G["body"]
    _, tf = textbox(slide, b["x"], b["y"], b["w"], b["h"], margin=pad)
    return tf


def paragraphs(tf, n):
    ps = [tf.paragraphs[0]]
    for _ in range(n - 1):
        ps.append(tf.add_paragraph())
    return ps


def slide_title(slide, s, G, color):
    rect(slide, 0, 0, G["w"], G["h"], color)
    rect(slide, 0, G["h"] - 0.5, G["w"], 0.5, mix(color, 0.8))
    _, tf = textbox(slide, 1.0, 1.35, 11.3, 0.5)
    add_plain(tf.paragraphs[0], s["kicker"], 22, mix(color, 0.25), True)
    _, tf = textbox(slide, 1.0, 1.95, 11.3, 1.3, MSO_ANCHOR.MIDDLE)
    para_format(tf.paragraphs[0], 44, line=1.2)
    add_rich(tf.paragraphs[0], s["title"], 44, WHITE, True)
    if s.get("subtitle"):
        _, tf = textbox(slide, 1.0, 3.3, 11.3, 0.6)
        add_rich(tf.paragraphs[0], s["subtitle"], 20, mix(color, 0.15))
    if s.get("summary"):
        _, tf = textbox(slide, 1.0, 4.15, 11.3, 2.2)
        para_format(tf.paragraphs[0], 17, line=1.45)
        add_rich(tf.paragraphs[0], s["summary"], 17, WHITE)


def slide_list(slide, s, G, color, bullet="●", gap_ratio=0.42):
    tf = body_box(slide, G)
    pt = s["pt"]
    for i, (p, item) in enumerate(zip(paragraphs(tf, len(s["items"])), s["items"])):
        para_format(p, pt, space_before=0 if i == 0 else pt * gap_ratio, bullet=bullet, bullet_color=color, indent=G["indent"])
        add_rich(p, item, pt)


def slide_agenda(slide, s, G, color):
    tf = body_box(slide, G)
    pt = s["pt"]
    for i, (p, item) in enumerate(zip(paragraphs(tf, len(s["items"])), s["items"])):
        para_format(p, pt, space_before=0 if i == 0 else pt * 0.42)
        num, _, rest = item.partition(". ")
        add_plain(p, f"{num}  ", pt, color, True)
        add_rich(p, rest, pt)


def slide_boxed(slide, s, G, fill, label_color, mark, texts_bold_name=False):
    b = G["body"]
    box_h = min(b["h"], s["bodyH"] + 0.1)  # 色框依內容高度
    rect(slide, b["x"] - 0.2, b["y"] - 0.18, b["w"] + 0.4, box_h + 0.36, fill, MSO_SHAPE.ROUNDED_RECTANGLE)
    tf = body_box(slide, G)
    pt = s["pt"]
    for i, (p, item) in enumerate(zip(paragraphs(tf, len(s["items"])), s["items"])):
        para_format(p, pt, space_before=0 if i == 0 else pt * 0.42, bullet=mark, bullet_color=label_color, indent=G["indent"])
        if texts_bold_name:
            add_rich(p, item["name"], pt, TEXT, True)
            add_plain(p, "：", pt)
            add_rich(p, item["expr"], pt)
        else:
            add_rich(p, item, pt)


def slide_mis(slide, s, G, color):
    tf = body_box(slide, G)
    pt = s["pt"]
    ps = paragraphs(tf, len(s["items"]) * 2)
    for i, m in enumerate(s["items"]):
        pw, pr = ps[2 * i], ps[2 * i + 1]
        para_format(pw, pt, space_before=0 if i == 0 else pt * 0.92, bullet="✗", bullet_color=BAD, indent=G["indent"])
        add_rich(pw, m["wrong"], pt, MUTED)
        para_format(pr, pt, space_before=pt * 0.42, bullet="✓", bullet_color=OK, indent=G["indent"])
        add_rich(pr, m["right"], pt, TEXT)


def slide_table(slide, s, G, color):
    b = G["body"]
    rows, pt = s["rows"], s["pt"]
    ncol = len(rows[0])
    line_h = pt * 1.3 / 72 * 0.96
    shape = slide.shapes.add_table(len(rows), ncol, Inches(b["x"]), Inches(b["y"]), Inches(b["w"]), Inches(line_h * len(rows) + 0.14 * len(rows)))
    tbl = shape.table
    tbl.first_row = True
    tbl.horz_banding = False
    tbl_pr = shape._element.graphic.graphicData.tbl.tblPr
    style = tbl_pr.find(qn("a:tableStyleId"))
    if style is not None:
        style.text = "{5940675A-B579-460E-94D1-54222C63F5DA}"  # No Style, Table Grid
    for c, w in enumerate(s["widths"]):
        tbl.columns[c].width = Inches(b["w"] * w)
    for r, row in enumerate(rows):
        tbl.rows[r].height = Inches(line_h + 0.14)
        for c in range(ncol):
            cell = tbl.cell(r, c)
            cell.margin_left = cell.margin_right = Inches(0.1)
            cell.margin_top = cell.margin_bottom = Inches(0.05)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.fill.solid()
            cell.fill.fore_color.rgb = color if r == 0 else (ROW_ALT if r % 2 == 0 else WHITE)
            p = cell.text_frame.paragraphs[0]
            para_format(p, pt, align=PP_ALIGN.CENTER, line=1.2)
            add_rich(p, str(row[c] if c < len(row) and row[c] is not None else ""), pt, WHITE if r == 0 else TEXT, r == 0)


def slide_end(slide, s, G, color):
    rect(slide, 0, 0, G["w"], G["h"], mix(color, 0.08))
    rect(slide, 0, 0, G["w"], 0.12, color)
    _, tf = textbox(slide, 1.0, 2.0, 11.3, 1.0, MSO_ANCHOR.MIDDLE)
    tf.paragraphs[0].alignment = PP_ALIGN.CENTER
    add_plain(tf.paragraphs[0], s["title"], 40, color, True)
    _, tf = textbox(slide, 1.5, 3.35, 10.3, 2.6)
    for i, (p, item) in enumerate(zip(paragraphs(tf, len(s["items"])), s["items"])):
        para_format(p, 22, space_before=0 if i == 0 else 12, align=PP_ALIGN.CENTER)
        add_rich(p, item, 22, TEXT)
    _, tf = textbox(slide, G["margin"], G["footY"], 9.5, 0.35)
    add_plain(tf.paragraphs[0], s["label"], 11, MUTED)


def build(unit, G, site_title):
    prs = Presentation()
    prs.slide_width = Inches(G["w"])
    prs.slide_height = Inches(G["h"])
    blank = prs.slide_layouts[6]
    deck = unit["deck"]
    prs.core_properties.title = f'{unit["subject"]}・第 {unit["order"]} 單元 {unit["title"]}'
    prs.core_properties.subject = site_title
    prs.core_properties.author = site_title
    for s in deck:
        slide = prs.slides.add_slide(blank)
        color = rgb(s["color"])
        k = s["kind"]
        if k == "title":
            slide_title(slide, s, G, color)
            continue
        if k == "end":
            slide_end(slide, s, G, color)
            continue
        chrome(slide, s, G, color)
        if k == "agenda":
            slide_agenda(slide, s, G, color)
        elif k == "bullets":
            slide_list(slide, s, G, color)
        elif k == "tips":
            slide_boxed(slide, s, G, TIP_BG, TIP_FG, "★")
        elif k == "formulas":
            slide_boxed(slide, s, G, mix(color, 0.1), color, "▸", texts_bold_name=True)
        elif k == "mis":
            slide_mis(slide, s, G, color)
        elif k == "table":
            slide_table(slide, s, G, color)
        else:
            raise ValueError(f"未知的投影片類型：{k}")
        if s.get("topicId"):
            slide.notes_slide.notes_text_frame.text = f'知識庫主題：{s["topicId"]}　學習內容：{s.get("codes", "")}'
    return prs


def plain(s):
    return re.sub(r"[_^]\{([^}]*)\}", r"\1", str(s).replace("**", ""))


def check(data):
    """確認 slides/*.pptx 與目前的知識庫一致（張數相同、每張標題相符）。知識庫改了卻沒重新產生時會失敗。"""
    errors = []
    for unit in data["units"]:
        path = OUT / f'{unit["id"]}.pptx'
        if not path.exists():
            errors.append(f"缺少 {path.relative_to(ROOT)}")
            continue
        prs = Presentation(path)
        deck = unit["deck"]
        if len(prs.slides) != len(deck):
            errors.append(f'{path.name}：有 {len(prs.slides)} 張，知識庫應為 {len(deck)} 張')
            continue
        for i, (slide, s) in enumerate(zip(prs.slides, deck), 1):
            text = "\n".join(sh.text_frame.text for sh in slide.shapes if sh.has_text_frame)
            if plain(s["title"]) not in text:
                errors.append(f'{path.name} 第 {i} 張：標題不是「{plain(s["title"])}」')
                break
    for e in errors:
        print("ERROR", e)
    print(f"檢查 {len(data['units'])} 個 PPT 檔：{'有 ' + str(len(errors)) + ' 個錯誤，請執行 python3 tools/build_slides.py' if errors else '與知識庫一致'}")
    return not errors


def main(argv):
    data = load_decks()
    if "--check" in argv:
        sys.exit(0 if check(data) else 1)
    G = data["geom"]
    want = set(argv)
    OUT.mkdir(exist_ok=True)
    n_files = n_slides = 0
    for unit in data["units"]:
        if want and unit["id"] not in want:
            continue
        prs = build(unit, G, data["title"])
        path = OUT / f'{unit["id"]}.pptx'
        prs.save(path)
        n_files += 1
        n_slides += len(unit["deck"])
    if want and n_files != len(want):
        sys.exit(f"找不到單元：{', '.join(sorted(want - {u['id'] for u in data['units']}))}")
    print(f"已產生 {n_files} 個 PPT 檔、共 {n_slides} 張投影片 → {OUT.relative_to(ROOT)}/")


if __name__ == "__main__":
    main(sys.argv[1:])
