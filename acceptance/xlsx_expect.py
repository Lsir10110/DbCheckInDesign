#!/usr/bin/env python3
"""acceptance/xlsx_expect.py — 最小 .xlsx 读取/断言工具（仅标准库 zipfile+xml）。

用途：A25 验收在无 openpyxl / LibreOffice 的机器上验证后端直接生成的 OOXML 文件：
  * ZIP 完整、包含 [Content_Types].xml / xl/workbook.xml / 工作表 / styles / sharedStrings
  * 工作表名、单元格引用、文本/数值类型、数值格式（如 0.00）
  * 共享字符串（t="s"）与内联字符串（t="inlineStr"）两种写法都支持

作为库使用：
    from xlsx_expect import parse_xlsx
    wb = parse_xlsx(open("a.xlsx", "rb").read())
    wb["月报"]["A1"].text          # 文本
    wb["月报"]["H4"].number        # 数值（float）
    wb["月报"]["H4"].num_fmt       # 例如 "0.00"

命令行：python3 acceptance/xlsx_expect.py file.xlsx [--dump] [--self-test]
"""
import io
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

BUILTIN_NUM_FMTS = {
    0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00",
    9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
    14: "mm-dd-yy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy",
    18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss",
    22: "m/d/yy h:mm", 37: "#,##0 ;(#,##0)", 38: "#,##0 ;[Red](#,##0)",
    39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)",
    45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@",
}


def _local(tag):
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _find(elem, name):
    for child in elem.iter():
        if _local(child.tag) == name:
            return child
    return None


def _children(elem, name):
    return [c for c in list(elem) if _local(c.tag) == name]


def _text_of(elem):
    if elem is None:
        return ""
    return "".join(t.text or "" for t in elem.iter() if _local(t.tag) == "t")


def _rel_target(base_dir, target):
    if target.startswith("/"):
        return target.lstrip("/")
    # OOXML 包内路径统一用 '/'；XML 里可能写成 ../worksheets/sheet1.xml
    parts = [p for p in (base_dir + "/" + target).split("/") if p not in ("", ".")]
    out = []
    for p in parts:
        if p == "..":
            if out:
                out.pop()
        else:
            out.append(p)
    return "/".join(out)


class Cell:
    def __init__(self, ref, raw, kind, style_idx, shared, num_fmt):
        self.ref = ref
        self.raw = raw
        self.kind = kind              # "s" | "inlineStr" | "str" | "b" | "e" | "n"
        self.style_idx = style_idx
        self.shared = shared
        self.num_fmt = num_fmt
        self.text = raw if raw is not None else ""
        self.number = None
        if kind == "n" and raw not in (None, ""):
            try:
                self.number = float(raw)
            except ValueError:
                self.number = None
        elif kind == "b":
            self.number = None
        elif kind in ("s", "inlineStr", "str"):
            self.number = None

    @property
    def is_number(self):
        return self.kind == "n" and self.number is not None

    def __repr__(self):
        return f"Cell({self.ref}={self.text!r}, kind={self.kind}, fmt={self.num_fmt!r})"


class Sheet:
    def __init__(self, name, cells, dimension=""):
        self.name = name
        self.cells = cells            # "A1" -> Cell
        self.dimension = dimension

    def cell(self, ref):
        return self.cells.get(ref)

    def text(self, ref):
        c = self.cells.get(ref)
        return c.text if c is not None else None

    def number(self, ref):
        c = self.cells.get(ref)
        return c.number if c is not None else None

    def max_row(self):
        m = 0
        for ref in self.cells:
            m = max(m, row_of(ref))
        return m

    def row(self, n):
        """返回第 n 行（1 起）{列字母: Cell}。"""
        return {ref[: -len(str(n))] if ref.endswith(str(n)) else re.match(r"([A-Z]+)", ref).group(1): c
                for ref, c in self.cells.items() if row_of(ref) == n}


def row_of(ref):
    m = re.match(r"([A-Z]+)(\d+)$", ref)
    return int(m.group(2)) if m else 0


def col_of(ref):
    m = re.match(r"([A-Z]+)(\d+)$", ref)
    return m.group(1) if m else ""


class Workbook:
    def __init__(self, sheets, order, zip_names):
        self.sheets = sheets
        self.order = order
        self.zip_names = zip_names

    def __getitem__(self, name):
        if name not in self.sheets:
            raise KeyError(f"工作表不存在：{name}（实际：{list(self.sheets)}）")
        return self.sheets[name]

    def __contains__(self, name):
        return name in self.sheets

    def __iter__(self):
        return iter(self.order)


def parse_xlsx(data):
    """解析 .xlsx 字节流，返回 Workbook。解析失败抛 ValueError。"""
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise ValueError(f"不是合法的 ZIP/OOXML 文件：{e}")
    bad = zf.testzip()
    if bad is not None:
        raise ValueError(f"ZIP 内文件 CRC 校验失败：{bad}")
    names = set(zf.namelist())
    for required in ("[Content_Types].xml", "xl/workbook.xml"):
        if required not in names:
            raise ValueError(f"OOXML 缺少必要文件：{required}")

    shared = []
    if "xl/sharedStrings.xml" in names:
        root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
        for si in _children(root, "si"):
            shared.append(_text_of(si))

    # 数值格式：xf 索引 -> 格式代码
    fmt_by_xf = []
    if "xl/styles.xml" in names:
        root = ET.fromstring(zf.read("xl/styles.xml"))
        custom = {}
        num_fmts = _find(root, "numFmts")
        if num_fmts is not None:
            for nf in _children(num_fmts, "numFmt"):
                try:
                    custom[int(nf.get("numFmtId", "0"))] = nf.get("formatCode", "")
                except ValueError:
                    pass
        cell_xfs = _find(root, "cellXfs")
        if cell_xfs is not None:
            for xf in _children(cell_xfs, "xf"):
                try:
                    nid = int(xf.get("numFmtId", "0"))
                except ValueError:
                    nid = 0
                fmt_by_xf.append(custom.get(nid, BUILTIN_NUM_FMTS.get(nid, f"builtin:{nid}")))

    wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
    sheets_el = _find(wb_root, "sheets")
    rels = {}
    rels_root = None
    if "xl/_rels/workbook.xml.rels" in names:
        rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
        for rel in _children(rels_root, "Relationship"):
            rels[rel.get("Id", "")] = rel.get("Target", "")
    rid_attr = None
    for el in sheets_el.iter() if sheets_el is not None else []:
        if _local(el.tag) == "sheet":
            for k in el.attrib:
                if k.endswith("}id") or k == "r:id":
                    rid_attr = k

    sheets = {}
    order = []
    if sheets_el is None:
        raise ValueError("workbook.xml 缺少 sheets")
    for idx, sh in enumerate(_children(sheets_el, "sheet")):
        sname = sh.get("name", f"Sheet{idx + 1}")
        rid = sh.get(rid_attr) if rid_attr else sh.get("id")
        target = rels.get(rid or "")
        if not target:
            # 兜底：按标准路径猜测
            target = f"worksheets/sheet{idx + 1}.xml"
        path = _rel_target("xl", target)
        if path not in names:
            raise ValueError(f"工作表 {sname} 的 XML 不存在：{path}")
        sroot = ET.fromstring(zf.read(path))
        dimension = ""
        dim = _children(sroot, "dimension")
        if dim:
            dimension = dim[0].get("ref", "")
        cells = {}
        sheet_data = _find(sroot, "sheetData")
        if sheet_data is not None:
            for r in _children(sheet_data, "row"):
                for c in _children(r, "c"):
                    ref = c.get("r", "")
                    if not ref:
                        continue
                    t = c.get("t", "n")
                    style_idx = None
                    if c.get("s") is not None:
                        try:
                            style_idx = int(c.get("s"))
                        except ValueError:
                            style_idx = None
                    num_fmt = "General"
                    if style_idx is not None and 0 <= style_idx < len(fmt_by_xf):
                        num_fmt = fmt_by_xf[style_idx]
                    if t == "s":
                        v = _find(c, "v")
                        raw = shared[int(v.text)] if v is not None and v.text is not None and int(v.text) < len(shared) else ""
                    elif t == "inlineStr":
                        raw = _text_of(_find(c, "is"))
                    elif t == "b":
                        v = _find(c, "v")
                        raw = "TRUE" if (v is not None and v.text == "1") else "FALSE"
                    else:
                        v = _find(c, "v")
                        raw = v.text if v is not None and v.text is not None else ""
                    cells[ref] = Cell(ref, raw, t, style_idx, shared, num_fmt)
        sheet = Sheet(sname, cells, dimension)
        sheets[sname] = sheet
        order.append(sname)
    if not order:
        raise ValueError("workbook 中没有工作表")
    return Workbook(sheets, order, names)


def _cell_value(c):
    if c is None:
        return None
    if c.is_number:
        return c.number
    return c.text


def _build_test_xlsx():
    """构造最小 xlsx 供 --self-test 使用（共享字符串 + 内联字符串 + 数值 + 0.00 格式）。"""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                   '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                   '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
                   '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>')
        z.writestr("_rels/.rels",
                   '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        z.writestr("xl/workbook.xml",
                   '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
                   '<sheet name="月报" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels",
                   '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr("xl/sharedStrings.xml",
                   '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">'
                   '<si><t>职工考勤月报</t></si><si><t>工号</t></si></sst>')
        z.writestr("xl/styles.xml",
                   '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   '<numFmts count="0"/><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="2"/></cellXfs></styleSheet>')
        z.writestr("xl/worksheets/sheet1.xml",
                   '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                   '<dimension ref="A1:C2"/><sheetData>'
                   '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>值班 &amp; 调休</t></is></c><c r="C1"><v>0.07</v></c></row>'
                   '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>18</v></c><c r="C2" s="1"><v>0.07</v></c></row>'
                   '</sheetData></worksheet>')
    return buf.getvalue()


def _self_test():
    wb = parse_xlsx(_build_test_xlsx())
    assert list(wb) == ["月报"], list(wb)
    sh = wb["月报"]
    assert sh.text("A1") == "职工考勤月报"
    assert sh.text("B1") == "值班 & 调休"
    assert sh.number("C1") == 0.07
    assert sh.number("B2") == 18.0
    assert sh.text("A2") == "工号"
    assert sh.cell("C2").num_fmt == "0.00", sh.cell("C2").num_fmt
    assert sh.cell("C1").num_fmt == "General"
    print("xlsx_expect self-test PASS")


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--self-test" in args:
        _self_test()
        sys.exit(0)
    if not args:
        print(__doc__)
        sys.exit(2)
    wb = parse_xlsx(open(args[0], "rb").read())
    print("sheets:", list(wb))
    if "--dump" in args:
        for name in wb:
            sh = wb[name]
            print(f"--- {name} (dimension={sh.dimension}) ---")
            for n in range(1, sh.max_row() + 1):
                row = []
                for ref in sorted(sh.row(n), key=lambda r: (len(col_of(r)), col_of(r))):
                    c = sh.cell(ref)
                    tag = f"s={c.num_fmt}" if c.is_number else c.kind
                    row.append(f"{ref}={c.text!r}[{tag}]")
                print("  " + "  ".join(row))
