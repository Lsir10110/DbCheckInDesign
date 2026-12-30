#!/usr/bin/env python3
"""后端 /api/v1 P0 自测脚本（docs/06 A23–A25 的可自动化部分）。

前置（必须是一次干净的 12 月演示基线）：
  * 服务以 ATTENDANCE_ENV=test 启动，且 ATTENDANCE_TEST_NOW_FILE 指向可写时钟文件；
  * 目标库刚执行过 `db/init.sh --reset --demo`，并已导入 `db/seed/05_demo_2026_12.sql`；
  * 可选：设置 ATTENDANCE_TEST_DB_ADMIN_PASSWORD（及 HOST/PORT）后，会通过 mysql
    客户端删除/修改一个日历行，用于验证缺日历与审批复核（无该变量则跳过这部分）。

用法：
  ATTENDANCE_BASE_URL=http://127.0.0.1:18080 \
  ATTENDANCE_CLOCK_FILE=/tmp/att-backend-dev/clock/now \
  ATTENDANCE_TEST_DB_PORT=3309 \
  ATTENDANCE_TEST_DB_ADMIN_USER=att_admin \
  ATTENDANCE_TEST_DB_ADMIN_PASSWORD='...' \
  python3 backend/tests/api_test_p0.py

脚本结束会留下 E03 12/23 的加班与对 9101 的批准，不复原；再次运行前请重置基线。
"""
from __future__ import annotations

import http.client
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
import zipfile
import xml.etree.ElementTree as ET

BASE = os.environ.get("ATTENDANCE_BASE_URL", "http://127.0.0.1:18080").rstrip("/")
CLOCK_FILE = os.environ.get("ATTENDANCE_CLOCK_FILE", "/tmp/att-backend-dev/clock/now")
DB_HOST = os.environ.get("ATTENDANCE_TEST_DB_HOST", "127.0.0.1")
DB_PORT = os.environ.get("ATTENDANCE_TEST_DB_PORT", "")
DB_NAME = os.environ.get("ATTENDANCE_TEST_DB_NAME", "attendance")
DB_USER = os.environ.get("ATTENDANCE_TEST_DB_ADMIN_USER", "att_admin")
DB_PASSWORD = os.environ.get("ATTENDANCE_TEST_DB_ADMIN_PASSWORD", "")
DB_AVAILABLE = bool(DB_PORT and DB_PASSWORD)

API = "/api/v1"
CLOCK_BASE = "2026-12-28T10:00:00+08:00"
AS_OF_BASE = "2026-12-28T10:00:00+08:00"
_UNSET = object()

CHECKS = 0
NOTES: list[str] = []


def eq(actual, expected, name: str, context: object = None) -> None:
    global CHECKS
    CHECKS += 1
    if actual != expected:
        extra = f"\ncontext={context!r}" if context is not None else ""
        raise AssertionError(f"{name}:\n  expected={expected!r}\n  actual  ={actual!r}{extra}")


def ok(cond: bool, name: str, context: object = None) -> None:
    global CHECKS
    CHECKS += 1
    if not cond:
        raise AssertionError(f"{name}" + (f"\ncontext={context!r}" if context is not None else ""))


def section(title: str) -> None:
    print(f"== {title}")


def clock(ts: str) -> None:
    with open(CLOCK_FILE, "w", encoding="utf-8") as f:
        f.write(ts + "\n")
    time.sleep(0.08)


def db_exec(sql: str) -> None:
    if not DB_AVAILABLE:
        raise RuntimeError("需要 ATTENDANCE_TEST_DB_PORT / ATTENDANCE_TEST_DB_ADMIN_PASSWORD")
    env = os.environ.copy()
    env["MYSQL_PWD"] = DB_PASSWORD
    subprocess.run(
        [
            "mysql", "--protocol=TCP", f"-h{DB_HOST}", f"-P{DB_PORT}",
            f"-u{DB_USER}", "-D", DB_NAME, "-e", sql,
        ],
        check=True,
        env=env,
        stdout=subprocess.DEVNULL,
    )


class Client:
    def __init__(self) -> None:
        self.cookie: str | None = None
        self.csrf: str | None = None

    def _send(self, method: str, path: str, body: object = None, raw_body: bytes | None = None,
              csrf: bool = True) -> tuple[int, dict[str, list[str]], bytes]:
        url = urllib.parse.urlsplit(BASE)
        if url.scheme != "http" or not url.hostname:
            raise RuntimeError(f"仅支持 http BASE，当前为 {BASE!r}")
        conn = http.client.HTTPConnection(url.hostname, url.port or 80, timeout=30)
        data: bytes | None = raw_body
        if data is None and body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers = {"Accept": "application/json", "Origin": BASE, "Referer": BASE + "/"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if self.cookie:
            headers["Cookie"] = self.cookie
        if csrf and method not in ("GET", "HEAD") and self.csrf:
            headers["X-CSRF-Token"] = self.csrf
        conn.request(method, API + path, body=data, headers=headers)
        resp = conn.getresponse()
        raw = resp.read()
        hdrs: dict[str, list[str]] = {}
        for k, v in resp.getheaders():
            hdrs.setdefault(k.lower(), []).append(v)
        for line in hdrs.get("set-cookie", []):
            m = re.search(r"attendance_session=([^;]*)", line)
            if m:
                val = m.group(1)
                self.cookie = f"attendance_session={val}" if val else None
        conn.close()
        return resp.status, hdrs, raw

    def request(self, method: str, path: str, body: object = None, *,
                csrf: bool = True) -> tuple[int, dict | None]:
        st, _hdrs, raw = self._send(method, path, body, csrf=csrf)
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except Exception:
            parsed = None
        if isinstance(parsed, dict) and isinstance(parsed.get("data"), dict):
            token = parsed["data"].get("csrf_token")
            if isinstance(token, str) and token:
                self.csrf = token
        return st, parsed

    def raw(self, method: str, path: str) -> tuple[int, dict[str, list[str]], bytes]:
        return self._send(method, path)

    def login(self, username: str, password: str) -> tuple[int, dict | None]:
        return self.request("POST", "/session", {"username": username, "password": password},
                            csrf=False)


def expect_ok(res: tuple[int, dict | None], status: int, name: str) -> dict:
    st, body = res
    eq(st, status, name + " HTTP 状态", body)
    ok(isinstance(body, dict) and isinstance(body.get("data"), dict),
       name + " 响应 data 为对象", body)
    assert isinstance(body, dict)
    return body["data"]


def expect_err(res: tuple[int, dict | None], status: int, code: str, name: str,
               field: object = _UNSET, missing: object = _UNSET,
               conflict: object = _UNSET) -> dict:
    st, body = res
    eq(st, status, name + " HTTP 状态", body)
    ok(isinstance(body, dict), name + " 错误体为对象", body)
    assert isinstance(body, dict)
    eq(body.get("code"), code, name + " 错误码", body)
    if field is not _UNSET:
        eq(body.get("field"), field, name + " field", body)
    if missing is not _UNSET:
        eq(body.get("missing_dates"), missing, name + " missing_dates", body)
    if conflict is not _UNSET:
        eq(body.get("conflict_dates"), conflict, name + " conflict_dates", body)
    ok(isinstance(body.get("request_id"), str) and bool(body.get("request_id")),
       name + " 错误体含 request_id", body)
    return body


OT_KEYS = {
    "id", "employee_id", "employee_no", "employee_name", "department_id", "department_name",
    "work_date", "start_time", "end_time", "reason", "status", "submitted_at",
    "handled_by", "handler_name", "handled_at", "review_comment",
    "verification_status", "effective_in", "effective_out", "overtime_minutes", "overtime_hours",
}


def ot_tuple(rec: dict) -> tuple:
    keys = (
        "id", "employee_id", "employee_no", "employee_name", "department_id", "department_name",
        "work_date", "start_time", "end_time", "reason", "status", "submitted_at",
        "handled_by", "handler_name", "handled_at", "review_comment",
        "verification_status", "effective_in", "effective_out", "overtime_minutes", "overtime_hours",
    )
    return tuple(rec.get(k) for k in keys)


def ot_by_id(items: list[dict], rid: str) -> dict:
    for rec in items:
        if rec.get("id") == rid:
            return rec
    raise AssertionError(f"加班记录 {rid} 不在列表中: {[r.get('id') for r in items]}")


def row_values(cells: dict[tuple[int, str], dict], row: int) -> list:
    return [cells.get((row, col), {}).get("v") for col in "ABCDEFGH"]


def cell(cells: dict[tuple[int, str], dict], row: int, col: str) -> dict:
    return cells.get((row, col), {})


def parse_xlsx(raw: bytes) -> tuple[list[str], dict[tuple[int, str], dict]]:
    z = zipfile.ZipFile(io.BytesIO(raw))
    eq(z.testzip(), None, "xlsx ZIP CRC 正常")
    names_in_zip = set(z.namelist())
    for required in ("[Content_Types].xml", "_rels/.rels", "xl/workbook.xml",
                     "xl/_rels/workbook.xml.rels", "xl/styles.xml",
                     "xl/worksheets/sheet1.xml"):
        ok(required in names_in_zip, "xlsx 含部件 " + required, sorted(names_in_zip))
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    sheet_names = [s.attrib["name"] for s in wb.findall("m:sheets/m:sheet", ns)]
    ws = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
    cells: dict[tuple[int, str], dict] = {}
    for c in ws.findall(".//m:c", ns):
        ref = c.attrib["r"]
        m = re.fullmatch(r"([A-Z]+)(\d+)", ref)
        if not m:
            raise AssertionError(f"非法单元格坐标 {ref}")
        col, row = m.group(1), int(m.group(2))
        t = c.attrib.get("t")
        v = c.find("m:v", ns)
        inline = c.find("m:is/m:t", ns)
        if inline is not None:
            value = inline.text if inline.text is not None else ""
        elif v is not None:
            value = v.text
        else:
            value = None
        cells[(row, col)] = {"t": t, "v": value, "s": c.attrib.get("s")}
    return sheet_names, cells


def check_export_header(hdrs: dict[str, list[str]], month: str) -> None:
    eq(hdrs.get("content-type"),
       ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
       "导出 Content-Type")
    eq(hdrs.get("content-disposition"),
       [f'attachment; filename="attendance-monthly-{month}.xlsx"'],
       "导出 Content-Disposition")


def expect_export_json_error(res: tuple[int, dict | None], status: int, code: str, name: str,
                             field: object = _UNSET, missing: object = _UNSET) -> None:
    expect_err(res, status, code, name, field=field, missing=missing)


# ---------------------------------------------------------------- preflight / baseline

def preflight(admin: Client) -> None:
    st, j = admin.request("GET", "/overtime-requests?month=2026-12")
    data = expect_ok((st, j), 200, "preflight 加班列表")
    ids = [r.get("id") for r in data.get("items", [])]
    if data.get("total") != 4 or ids != ["9303", "9304", "9302", "9301"]:
        raise RuntimeError(
            "preflight 失败：需要干净基线（init --reset --demo + seed/05_demo_2026_12.sql），"
            f"当前 overtime total={data.get('total')} ids={ids}"
        )
    st, j = admin.request("GET", "/requests?month=2026-12&size=100")
    data = expect_ok((st, j), 200, "preflight 12 月申请列表")
    if data.get("total") != 8:
        raise RuntimeError(
            "preflight 失败：12 月逻辑申请应 8 条（7 单日/补卡 + 1 多日假组），"
            f"当前 total={data.get('total')}"
        )
    st, j = admin.request("GET", "/requests?employee_id=1&month=2026-06&size=100")
    data = expect_ok((st, j), 200, "preflight 6 月申请列表")
    items = data.get("items", [])
    p1 = [r for r in items if r.get("id") == "1"]
    if not p1 or p1[0].get("status") != "PENDING":
        raise RuntimeError(
            "preflight 失败：fresh seed 的 #1（E01 2026-06-10 FIX_OUT）应为 PENDING，"
            f"当前 {[r for r in items if r.get('id') == '1']}"
        )
    section("preflight 通过（12 月基线 + seed/02 #1 待审）")


def a23_baseline(admin: Client, e1: Client, e2: Client, e3: Client) -> list[dict]:
    section("A23 读取基线")
    res = admin.request("GET", "/overtime-requests?month=2026-12")
    data = expect_ok(res, 200, "管理员 12 月加班列表")
    eq((data.get("total"), data.get("page"), data.get("size")), (4, 1, 20), "加班列表分页信息")
    items = data.get("items", [])
    eq([r.get("id") for r in items], ["9303", "9304", "9302", "9301"], "加班列表排序（提交时间倒序）")
    for rec in items:
        eq(set(rec.keys()), OT_KEYS, f"加班记录 {rec.get('id')} 字段集合")
    eq((res[1] or {}).get("as_of"), AS_OF_BASE, "加班列表 as_of")

    eq(ot_tuple(ot_by_id(items, "9301")),
       ("9301", "1", "E01", "林青", "1", "运营部", "2026-12-09", "18:00:00", "19:00:00",
        "项目上线支持，申请加班。", "APPROVED", "2026-12-09T19:05:00+08:00",
        "1", "admin", "2026-12-10T09:10:00+08:00", "同意",
        "VERIFIED", "08:57:00", "18:04:00", 4, 0.07), "9301 基线与核定")
    eq(ot_tuple(ot_by_id(items, "9302")),
       ("9302", "1", "E01", "林青", "1", "运营部", "2026-12-10", "18:30:00", "21:00:00",
        "月结数据核对，申请加班。", "APPROVED", "2026-12-10T21:05:00+08:00",
        "1", "admin", "2026-12-11T09:20:00+08:00", "同意",
        "WAIT_VERIFY", "08:58:00", None, None, None), "9302 WAIT_VERIFY 基线")
    eq(ot_tuple(ot_by_id(items, "9303")),
       ("9303", "2", "E02", "周宁", "1", "运营部", "2026-12-23", "18:30:00", "20:00:00",
        "整理月度报表，申请加班。", "PENDING", "2026-12-23T20:10:00+08:00",
        None, None, None, None, None, "08:58:00", "18:00:00", None, None),
       "9303 PENDING 基线")
    eq(ot_tuple(ot_by_id(items, "9304")),
       ("9304", "3", "E03", "陈雨", "2", "研发部", "2026-12-22", "19:00:00", "21:00:00",
        "临时处理客户问题，申请加班。", "REJECTED", "2026-12-22T21:10:00+08:00",
        "1", "admin", "2026-12-23T09:30:00+08:00", "未提前申请，不予认定。",
        None, None, "18:00:00", None, None), "9304 REJECTED 基线")

    section("A23 权限、筛选与分页")
    for who, expected in ((e1, ["9302", "9301"]), (e2, ["9303"]), (e3, ["9304"])):
        data = expect_ok(who.request("GET", "/overtime-requests?month=2026-12"), 200,
                         "职工查看本人加班列表")
        eq([r["id"] for r in data["items"]], expected, "职工只看本人加班")
    expect_err(e1.request("GET", "/overtime-requests?employee_id=2"), 403, "FORBIDDEN",
               "职工传他人 employee_id")
    data = expect_ok(admin.request("GET", "/overtime-requests?employee_id=2&month=2026-12"), 200,
                     "管理员按职工筛选加班")
    eq([r["id"] for r in data["items"]], ["9303"], "管理员按职工筛选结果")
    data = expect_ok(e1.request("GET", "/overtime-requests?month=2026-12&status=APPROVED"), 200,
                     "职工按状态筛选")
    eq([r["id"] for r in data["items"]], ["9302", "9301"], "E01 APPROVED 加班")
    data = expect_ok(e1.request("GET", "/overtime-requests?month=2026-12&status=PENDING"), 200,
                     "职工 PENDING 筛选")
    eq(data["items"], [], "E01 无待审加班")
    data = expect_ok(admin.request("GET", "/overtime-requests?status=CANCELLED"), 200,
                     "管理员 CANCELLED 筛选")
    eq(data["items"], [], "基线无已撤回加班")
    data = expect_ok(admin.request("GET", "/overtime-requests?month=2026-12&page=2&size=2"), 200,
                     "加班分页第二页")
    eq((data["total"], data["page"], data["size"], [r["id"] for r in data["items"]]),
       (4, 2, 2, ["9302", "9301"]), "加班分页计数按记录")
    data = expect_ok(admin.request("GET", "/overtime-requests?month=2026-11"), 200,
                     "未发生月份加班列表")
    eq((data["total"], data["items"]), (0, []), "11 月无加班")
    expect_err(admin.request("GET", "/overtime-requests?month=2026-13"), 422, "INVALID_FIELD",
               "非法 month", field="month")
    expect_err(admin.request("GET", "/overtime-requests?status=FOO"), 422, "INVALID_FIELD",
               "非法 status", field="status")
    expect_err(admin.request("GET", "/overtime-requests?page=0"), 422, "INVALID_FIELD",
               "非法 page", field="page")
    expect_err(admin.request("GET", "/overtime-requests?size=101"), 422, "INVALID_FIELD",
               "非法 size", field="size")
    expect_err(admin.request("GET", "/overtime-requests?employee_id=abc"), 422, "INVALID_FIELD",
               "非法 employee_id", field="employee_id")
    data = expect_ok(admin.request("GET", "/overtime-requests?employee_id=999"), 200,
                     "不存在职工加班筛选")
    eq((data["total"], data["items"]), (0, []), "不存在职工加班为空")
    anon = Client()
    expect_err(anon.request("GET", "/overtime-requests?month=2026-12"), 401, "SESSION_EXPIRED",
               "未登录查看加班")

    section("A23 月报加班字段（基线）")
    res = admin.request("GET", "/reports/monthly?month=2026-12")
    rep = expect_ok(res, 200, "管理员 12 月月报")
    eq((rep.get("month"), rep.get("cutoff_date")), ("2026-12", "2026-12-27"), "12 月月报月份/截止")
    rows = {r["employee_no"]: r for r in rep.get("rows", [])}
    eq(sorted(rows.keys()), ["E01", "E02", "E03"], "12 月月报人员")
    for no, ot in (("E01", (4, 0.07)), ("E02", (0, 0.0)), ("E03", (0, 0.0))):
        eq((rows[no]["overtime_minutes"], rows[no]["overtime_hours"]), ot, f"{no} 加班汇总")
    eq((rep["totals"]["overtime_minutes"], rep["totals"]["overtime_hours"]), (4, 0.07),
       "12 月月报加班合计")
    r1, r2, r3 = rows["E01"], rows["E02"], rows["E03"]
    eq((r1["work_days"], r1["leave_days"], r1["normal_days"], r1["abnormal_days"],
        r1["missing_days"], r1["absent_days"], r1["expected_days"], r1["complete_days"],
        r1["complete_rate"]), (19, 1, 12, 4, 1, 1, 18, 16, 88.89), "E01 12 月基准行")
    eq((r2["work_days"], r2["leave_days"], r2["normal_days"], r2["abnormal_days"],
        r2["missing_days"], r2["absent_days"], r2["expected_days"], r2["complete_days"],
        r2["complete_rate"]), (19, 0, 13, 4, 0, 2, 19, 17, 89.47), "E02 12 月基准行")
    eq((r3["work_days"], r3["leave_days"], r3["normal_days"], r3["abnormal_days"],
        r3["missing_days"], r3["absent_days"], r3["expected_days"], r3["complete_days"],
        r3["complete_rate"]), (19, 1, 15, 2, 1, 0, 18, 17, 94.44), "E03 12 月基准行（A=0，守恒 W=19）")
    eq((r1["late_days"], r1["early_days"], r1["late_minutes"], r1["early_minutes"]),
       (3, 1, 10, 15), "E01 迟到早退")
    eq((r2["late_days"], r2["early_days"], r2["late_minutes"], r2["early_minutes"]),
       (3, 2, 30, 13), "E02 迟到早退")
    eq((r3["late_days"], r3["early_days"], r3["late_minutes"], r3["early_minutes"]),
       (1, 1, 3, 10), "E03 迟到早退")
    t = rep["totals"]
    eq((t["work_days"], t["leave_days"], t["normal_days"], t["abnormal_days"],
        t["missing_days"], t["absent_days"], t["expected_days"], t["complete_days"],
        t["complete_rate"]), (57, 2, 40, 10, 2, 3, 55, 50, 90.91), "12 月月报合计")
    eq((t["late_days"], t["early_days"], t["late_minutes"], t["early_minutes"]),
       (7, 4, 43, 38), "12 月月报迟到早退合计")

    st, j = e1.request("GET", "/reports/monthly?month=2026-12")
    own = expect_ok((st, j), 200, "E01 本人 12 月月报")
    eq([r["employee_no"] for r in own["rows"]], ["E01"], "职工月报只含本人")
    eq((own["rows"][0]["overtime_minutes"], own["rows"][0]["overtime_hours"]), (4, 0.07),
       "E01 本人月报加班")
    eq((own["totals"]["overtime_minutes"], own["totals"]["overtime_hours"]), (4, 0.07),
       "E01 本人月报加班合计")

    st, j = admin.request("GET", "/attendance/day?date=2026-12-09&employee_id=1")
    day = expect_ok((st, j), 200, "E01 12/9 日详情")
    eq((day["day_status"], day["late_minutes"], day["early_minutes"], day.get("overtime")),
       ("NORMAL", 0, 0, None), "加班不改变日状态且日结果无 overtime 字段")
    return items


def a24_dashboard(admin: Client, e1: Client, baseline_ot: list[dict], e1c: Client) -> None:
    section("A24 工作台 summary/trend/abnormal 基线")
    st, j = admin.request("GET", "/dashboard/summary")
    data = expect_ok((st, j), 200, "全体 summary")
    expected_sum = {
        "date": "2026-12-28", "is_workday": True, "expected_today": 3,
        "punched_in_today": 2, "on_leave_today": 0,
        "on_leave_by_type": {"personal": 0, "sick": 0, "annual": 0},
        "pending_approvals": 6,
        "pending_breakdown": {"leave": 2, "fix": 3, "overtime": 1},
    }
    eq(data, expected_sum, "summary 全体（fresh 含 seed/02 #1 → 6）")
    eq((j or {}).get("as_of"), AS_OF_BASE, "summary as_of")

    st, j = admin.request("GET", "/dashboard/trend")
    trend = expect_ok((st, j), 200, "全体 trend")
    eq((trend.get("from"), trend.get("to")), ("2026-12-21", "2026-12-27"), "trend 区间 7 自然日")
    expected_points = [
        {"date": "2026-12-21", "is_workday": True, "expected": 3, "complete": 3,
         "complete_rate": 100.0, "abnormal_count": 0},
        {"date": "2026-12-22", "is_workday": True, "expected": 3, "complete": 1,
         "complete_rate": 33.33, "abnormal_count": 2},
        {"date": "2026-12-23", "is_workday": True, "expected": 3, "complete": 3,
         "complete_rate": 100.0, "abnormal_count": 0},
        {"date": "2026-12-24", "is_workday": True, "expected": 3, "complete": 3,
         "complete_rate": 100.0, "abnormal_count": 0},
        {"date": "2026-12-25", "is_workday": True, "expected": 3, "complete": 3,
         "complete_rate": 100.0, "abnormal_count": 1},
        {"date": "2026-12-26", "is_workday": False, "expected": None, "complete": None,
         "complete_rate": None, "abnormal_count": None},
        {"date": "2026-12-27", "is_workday": False, "expected": None, "complete": None,
         "complete_rate": None, "abnormal_count": None},
    ]
    eq(trend.get("points"), expected_points, "trend 7 点")

    st, j = admin.request("GET", "/dashboard/abnormal?date=2026-12-22")
    ab = expect_ok((st, j), 200, "abnormal 12/22")
    eq((ab.get("date"), ab.get("total")), ("2026-12-22", 2), "abnormal 12/22 合计")
    items = ab.get("items", [])
    eq([(x["employee_no"], x["day_status"]) for x in items],
       [("E02", "ABSENT"), ("E03", "MISSING")], "abnormal 12/22 名单顺序")
    e02, e03 = items
    eq((e02["employee_id"], e02["name"], e02["department_id"], e02["department_name"]),
       ("2", "周宁", "1", "运营部"), "abnormal E02 身份")
    eq((e02["late_minutes"], e02["early_minutes"], e02["missing_direction"], e02["reasons"]),
       (None, None, None, ["缺勤（无有效卡）"]), "abnormal E02 明细")
    eq((e03["employee_id"], e03["name"], e03["department_id"], e03["department_name"]),
       ("3", "陈雨", "2", "研发部"), "abnormal E03 身份")
    eq((e03["missing_direction"], e03["reasons"]),
       ("IN", ["缺少上班卡"]), "abnormal E03 明细")

    st, j = admin.request("GET", "/dashboard/abnormal?date=2026-12-25")
    ab25 = expect_ok((st, j), 200, "abnormal 12/25")
    eq(ab25.get("total"), 1, "abnormal 12/25 合计")
    x = ab25["items"][0]
    eq((x["employee_no"], x["day_status"], x["late_minutes"], x["early_minutes"]),
       ("E02", "ABNORMAL", 15, 5), "abnormal 12/25 E02")
    eq(x["reasons"], ["迟到 15 分钟、早退 5 分钟"], "abnormal 12/25 原因")
    st, j = admin.request("GET", "/dashboard/abnormal?date=2026-12-26")
    rest_ab = expect_ok((st, j), 200, "abnormal 休息日")
    eq((rest_ab.get("total"), rest_ab.get("items")), (0, []), "休息日异常为空")

    section("A24 部门筛选与未知部门")
    st, j = admin.request("GET", "/dashboard/summary?department_id=2")
    d2 = expect_ok((st, j), 200, "研发部 summary")
    eq(d2, {"date": "2026-12-28", "is_workday": True, "expected_today": 1,
            "punched_in_today": 1, "on_leave_today": 0,
            "on_leave_by_type": {"personal": 0, "sick": 0, "annual": 0},
            "pending_approvals": 1,
            "pending_breakdown": {"leave": 0, "fix": 1, "overtime": 0}},
       "研发部 summary（fix=9107；加班 9304 已驳回不计）")
    st, j = admin.request("GET", "/dashboard/trend?department_id=2")
    t2 = expect_ok((st, j), 200, "研发部 trend")
    eq([(p["date"], p["expected"], p["complete"], p["complete_rate"], p["abnormal_count"])
        for p in t2["points"]],
       [("2026-12-21", 1, 1, 100.0, 0), ("2026-12-22", 1, 0, 0.0, 1),
        ("2026-12-23", 1, 1, 100.0, 0), ("2026-12-24", 1, 1, 100.0, 0),
        ("2026-12-25", 1, 1, 100.0, 0), ("2026-12-26", None, None, None, None),
        ("2026-12-27", None, None, None, None)], "研发部 trend 数值")
    st, j = admin.request("GET", "/dashboard/abnormal?date=2026-12-22&department_id=2")
    a2 = expect_ok((st, j), 200, "研发部 abnormal")
    eq((a2["total"], [x["employee_no"] for x in a2["items"]]), (1, ["E03"]), "研发部异常名单")

    st, j = admin.request("GET", "/dashboard/summary?department_id=999")
    empty = expect_ok((st, j), 200, "不存在部门 summary")
    eq(empty, {"date": "2026-12-28", "is_workday": True, "expected_today": 0,
               "punched_in_today": 0, "on_leave_today": 0,
               "on_leave_by_type": {"personal": 0, "sick": 0, "annual": 0},
               "pending_approvals": 0,
               "pending_breakdown": {"leave": 0, "fix": 0, "overtime": 0}},
       "不存在部门 summary 为空/0")
    st, j = admin.request("GET", "/dashboard/trend?department_id=999")
    te = expect_ok((st, j), 200, "不存在部门 trend")
    eq([(p["is_workday"], p["expected"], p["complete"], p["complete_rate"], p["abnormal_count"])
        for p in te["points"]],
       [(True, 0, 0, None, 0)] * 5 + [(False, None, None, None, None)] * 2,
       "不存在部门 trend 工作点 0/0/null")
    st, j = admin.request("GET", "/dashboard/abnormal?date=2026-12-22&department_id=999")
    ae = expect_ok((st, j), 200, "不存在部门 abnormal")
    eq((ae["total"], ae["items"]), (0, []), "不存在部门异常为空")

    section("A24 参数与权限")
    expect_err(admin.request("GET", "/dashboard/abnormal"), 422, "INVALID_FIELD",
               "abnormal 缺 date", field="date")
    expect_err(admin.request("GET", "/dashboard/abnormal?date=2026-12-32"), 422, "INVALID_FIELD",
               "abnormal 日期非法", field="date")
    expect_err(admin.request("GET", "/dashboard/abnormal?date=2026-12-28"), 422,
               "DATE_OUT_OF_RANGE", "abnormal 今天", field="date")
    expect_err(admin.request("GET", "/dashboard/abnormal?date=2026-12-29"), 422,
               "DATE_OUT_OF_RANGE", "abnormal 未来", field="date")
    expect_err(admin.request("GET", "/dashboard/summary?department_id=abc"), 422,
               "INVALID_FIELD", "summary 非法部门", field="department_id")
    expect_err(admin.request("GET", "/dashboard/abnormal?date=2026-11-15"), 409,
               "CALENDAR_INCOMPLETE", "abnormal 缺日历", missing=["2026-11-15"])
    for c, label in ((e1, "E01"), (e1c, "普通职工")):
        for path in ("/dashboard/summary", "/dashboard/trend",
                     "/dashboard/abnormal?date=2026-12-22"):
            expect_err(c.request("GET", path), 403, "FORBIDDEN", f"{label} 访问 {path}")
    anon = Client()
    for path in ("/dashboard/summary", "/dashboard/trend",
                 "/dashboard/abnormal?date=2026-12-22"):
        expect_err(anon.request("GET", path), 401, "SESSION_EXPIRED", f"未登录访问 {path}")

    section("A24 休息日（时钟 12/26 周六）")
    clock("2026-12-26T10:00:00+08:00")
    try:
        st, j = admin.request("GET", "/dashboard/summary")
        rest_sum = expect_ok((st, j), 200, "休息日 summary")
        eq(rest_sum, {"date": "2026-12-26", "is_workday": False, "expected_today": 0,
                      "punched_in_today": 0, "on_leave_today": 0,
                      "on_leave_by_type": {"personal": 0, "sick": 0, "annual": 0},
                      "pending_approvals": 6,
                      "pending_breakdown": {"leave": 2, "fix": 3, "overtime": 1}},
           "休息日 summary（待审仍 6）")
        st, j = admin.request("GET", "/dashboard/trend")
        rest_trend = expect_ok((st, j), 200, "休息日 trend")
        eq((rest_trend.get("from"), rest_trend.get("to")), ("2026-12-19", "2026-12-25"),
           "休息日 trend 区间")
        pts = rest_trend.get("points", [])
        eq(len(pts), 7, "休息日 trend 7 点")
        eq(pts[:2], [
            {"date": "2026-12-19", "is_workday": False, "expected": None, "complete": None,
             "complete_rate": None, "abnormal_count": None},
            {"date": "2026-12-20", "is_workday": False, "expected": None, "complete": None,
             "complete_rate": None, "abnormal_count": None},
        ], "休息日 trend 周末点 null")
        eq(pts[2:], expected_points[:5], "休息日 trend 后 5 点与基线一致")
        st, j = admin.request("GET", "/dashboard/abnormal?date=2026-12-25")
        expect_ok((st, j), 200, "休息日查看 12/25 异常")
    finally:
        clock(CLOCK_BASE)

    section("A24 缺日历（时钟 2027-02-05）")
    clock("2027-02-05T10:00:00+08:00")
    try:
        expect_err(admin.request("GET", "/dashboard/summary"), 409, "CALENDAR_INCOMPLETE",
                   "summary 缺今日日历", missing=["2027-02-05"])
        expect_err(admin.request("GET", "/dashboard/trend"), 409, "CALENDAR_INCOMPLETE",
                   "trend 缺 7 天日历",
                   missing=["2027-01-29", "2027-01-30", "2027-01-31", "2027-02-01",
                            "2027-02-02", "2027-02-03", "2027-02-04"])
        expect_err(admin.request("GET", "/dashboard/abnormal?date=2027-02-04"), 409,
                   "CALENDAR_INCOMPLETE", "abnormal 缺日历", missing=["2027-02-04"])
    finally:
        clock(CLOCK_BASE)


def a25_export(admin: Client, e1: Client) -> None:
    section("A25 Excel 月报导出基线")
    st, hdrs, raw = admin.raw("GET", "/reports/monthly/export?month=2026-12")
    eq(st, 200, "导出 HTTP 状态")
    check_export_header(hdrs, "2026-12")
    ok(raw[:2] == b"PK" and not raw.lstrip().startswith(b"{"), "导出为二进制 ZIP 而非 JSON")
    names, cells = parse_xlsx(raw)
    eq(names, ["月报"], "工作表名")
    eq(max(r for r, _c in cells), 7, "基线导出共 7 行")
    def text(row: int, col: str, expected: str, label: str) -> None:
        eq((cell(cells, row, col).get("v"), cell(cells, row, col).get("t")),
           (expected, "inlineStr"), label)
    text(1, "A", "职工考勤月报", "A1 标题")
    text(2, "A", "统计月份：2026-12", "A2 月份")
    text(2, "C", "部门：全体", "C2 部门")
    text(2, "E", "统计截止：2026-12-27", "E2 截止日")
    text(2, "G", "生成时间：2026-12-28 10:00:00", "G2 生成时间")
    text(2, "H", "加班小时数仅含已批准且打卡可核定的时长；缺卡待核实、待审批不计入。", "H2 说明")
    eq(row_values(cells, 3),
       ["工号", "姓名", "部门", "应到天数", "迟到次数", "早退次数", "请假天数", "加班小时数"],
       "第 3 行表头 8 列")
    for col in "ABCDEFGH":
        eq(cell(cells, 3, col).get("t"), "inlineStr", f"表头 {col}3 为文本")
    expected_rows = {
        4: ["E01", "林青", "运营部", "18", "3", "1", "1", "0.07"],
        5: ["E02", "周宁", "运营部", "19", "3", "2", "0", "0.00"],
        6: ["E03", "陈雨", "研发部", "18", "1", "1", "1", "0.00"],
        7: ["合计", None, None, "55", "7", "4", "2", "0.07"],
    }
    for row, expected in expected_rows.items():
        eq(row_values(cells, row), expected, f"第 {row} 行数值")
    eq(cell(cells, 7, "A").get("t"), "inlineStr", "合计行 A 为文本")
    ok((7, "B") not in cells and (7, "C") not in cells, "合计行 B/C 单元格不存在")
    for row in (4, 5, 6, 7):
        for col in "DEFG":
            c = cell(cells, row, col)
            eq(c.get("t"), None, f"{col}{row} 为数值单元格")
        h = cell(cells, row, "H")
        eq((h.get("t"), h.get("s")), (None, "1"), f"H{row} 数值且两位小数样式")
    eq(cell(cells, 4, "A").get("s"), None, "文本单元格不套数值样式")

    section("A25 部门筛选与空部门")
    st, hdrs, raw = admin.raw("GET", "/reports/monthly/export?month=2026-12&department_id=2")
    eq(st, 200, "部门 2 导出状态")
    check_export_header(hdrs, "2026-12")
    _names, cells2 = parse_xlsx(raw)
    eq((cell(cells2, 2, "C").get("v"), max(r for r, _c in cells2)), ("部门：研发部", 5),
       "部门 2 标题与行数")
    eq(row_values(cells2, 4), ["E03", "陈雨", "研发部", "18", "1", "1", "1", "0.00"],
       "部门 2 数据行")
    eq(row_values(cells2, 5), ["合计", None, None, "18", "1", "1", "1", "0.00"],
       "部门 2 合计行")

    st, hdrs, raw = admin.raw("GET", "/reports/monthly/export?month=2026-12&department_id=1")
    eq(st, 200, "部门 1 导出状态")
    _names, cells1 = parse_xlsx(raw)
    eq([row_values(cells1, 4), row_values(cells1, 5), row_values(cells1, 6)],
       [["E01", "林青", "运营部", "18", "3", "1", "1", "0.07"],
        ["E02", "周宁", "运营部", "19", "3", "2", "0", "0.00"],
        ["合计", None, None, "37", "6", "3", "1", "0.07"]], "部门 1 导出数据/合计")

    st, _hdrs, raw = admin.raw("GET", "/reports/monthly/export?month=2026-12&department_id=999")
    eq(st, 200, "空部门导出状态")
    _names, cells0 = parse_xlsx(raw)
    eq((cell(cells0, 2, "C").get("v"), max(r for r, _c in cells0)),
       ("部门#999", 4), "空部门标题与行数")
    eq(row_values(cells0, 4), ["合计", None, None, "0", "0", "0", "0", "0.00"],
       "空部门仅 0 合计行")

    section("A25 未来月 cut-off 为空（时钟 2026-11-15）")
    clock("2026-11-15T10:00:00+08:00")
    try:
        st, hdrs, raw = admin.raw("GET", "/reports/monthly/export?month=2026-12")
        eq(st, 200, "cutoff 为空导出状态")
        check_export_header(hdrs, "2026-12")
        _names, cellsc = parse_xlsx(raw)
        eq(cell(cellsc, 2, "E").get("v"), "统计截止：—（尚无已结束日期）", "E2 无截止日文案")
        eq(cell(cellsc, 2, "G").get("v"), "生成时间：2026-11-15 10:00:00", "G2 生成时刻")
        eq(max(r for r, _c in cellsc), 7, "无截止仍含 3 人 + 合计")
        for row, no in ((4, "E01"), (5, "E02"), (6, "E03")):
            vals = row_values(cellsc, row)
            eq((vals[0], vals[3:]), (no, ["0", "0", "0", "0", "0.00"]),
               f"{no} 无截止行全 0")
        eq(row_values(cellsc, 7), ["合计", None, None, "0", "0", "0", "0", "0.00"],
           "无截止合计全 0")
    finally:
        clock(CLOCK_BASE)

    section("A25 导出错误与权限")
    expect_err(admin.request("GET", "/reports/monthly/export?department_id=1"), 422,
               "INVALID_FIELD", "导出缺 month", field="month")
    expect_err(admin.request("GET", "/reports/monthly/export?month=2026-13"), 422,
               "INVALID_FIELD", "导出非法 month", field="month")
    expect_err(admin.request("GET", "/reports/monthly/export?month=bad"), 422,
               "INVALID_FIELD", "导出格式错 month", field="month")
    expect_err(admin.request("GET", "/reports/monthly/export?month=2026-12&department_id=abc"),
               422, "INVALID_FIELD", "导出非法部门", field="department_id")
    expect_err(admin.request("GET", "/reports/monthly/export?month=2026-12&foo=bar"), 422,
               "INVALID_FIELD", "导出未知参数", field="foo")
    st, j = admin.request("GET", "/reports/monthly/export?month=2027-02")
    feb = [f"2027-02-{d:02d}" for d in range(1, 29)]
    expect_export_json_error((st, j), 409, "CALENDAR_INCOMPLETE", "导出缺日历", missing=feb)
    expect_err(e1.request("GET", "/reports/monthly/export?month=2026-12"), 403, "FORBIDDEN",
               "职工导出月报")
    anon = Client()
    expect_err(anon.request("GET", "/reports/monthly/export?month=2026-12"), 401,
               "SESSION_EXPIRED", "未登录导出月报")


# ---------------------------------------------------------------- A23 lifecycle

def a23_lifecycle(admin: Client, e2: Client, e3: Client) -> None:
    section("A23 提交校验与错误")
    base = {"work_date": "2026-12-23", "start_time": "18:00:00", "end_time": "19:00:00",
            "reason": "月末结账"}
    expect_err(e3.request("POST", "/overtime-requests",
                          {"work_date": "2026-12-26", "start_time": "18:00:00",
                           "end_time": "19:00:00", "reason": "休息日加班"}),
               422, "NOT_WORKDAY", "休息日提交加班", field="work_date")
    expect_err(e3.request("POST", "/overtime-requests",
                          {"work_date": "2026-12-29", "start_time": "18:00:00",
                           "end_time": "19:00:00", "reason": "明天加班"}),
               422, "DATE_OUT_OF_RANGE", "明天提交加班", field="work_date")
    expect_err(e3.request("POST", "/overtime-requests",
                          {"work_date": "2027-01-05", "start_time": "18:00:00",
                           "end_time": "19:00:00", "reason": "未来未初始化月加班"}),
               422, "DATE_OUT_OF_RANGE", "未来未初始化月先命中日期窗口", field="work_date")
    expect_err(e3.request("POST", "/overtime-requests", {**base, "start_time": "17:59:59"}),
               422, "INVALID_FIELD", "开始早于 18:00", field="start_time")
    expect_err(e3.request("POST", "/overtime-requests",
                          {**base, "start_time": "18:00:00", "end_time": "18:00:00"}),
               422, "INVALID_FIELD", "结束不晚于开始", field="end_time")
    expect_err(e3.request("POST", "/overtime-requests", {**base, "reason": "   "}),
               422, "INVALID_FIELD", "原因空白", field="reason")
    expect_err(e3.request("POST", "/overtime-requests", {**base, "leave_type": "PERSONAL"}),
               422, "INVALID_FIELD", "加班带非法字段", field="leave_type")
    expect_err(e3.request("POST", "/overtime-requests", {**base, "work_date": "2026-13-01"}),
               422, "INVALID_FIELD", "非法 work_date", field="work_date")
    expect_err(admin.request("POST", "/overtime-requests", base), 403, "FORBIDDEN",
               "管理员不能提交加班")
    st, j = admin.request("GET", "/overtime-requests?month=2026-12&status=PENDING")
    expect_ok((st, j), 200, "校验失败后列表")
    eq([r["id"] for r in j["data"]["items"]], ["9303"], "校验失败未落库")

    section("A23 纯缺日历（删 12/26 行）")
    if not DB_AVAILABLE:
        NOTES.append("未设置 DB 管理变量：跳过 12/26 缺日历删除/恢复与审批缺日历测试")
    else:
        db_exec("DELETE FROM work_calendar WHERE work_date='2026-12-26'")
        try:
            expect_err(e3.request("POST", "/overtime-requests",
                                  {"work_date": "2026-12-26", "start_time": "18:30:00",
                                   "end_time": "20:00:00", "reason": "月末结账"}),
                       409, "CALENDAR_INCOMPLETE", "缺日历加班提交", missing=["2026-12-26"])
            st, j = admin.request("POST", "/calendar/init", {"month": "2026-12"})
            expect_ok((st, j), 200, "重新初始化 2026-12 日历")
            st, j = admin.request("GET", "/calendar?month=2026-12")
            cal = expect_ok((st, j), 200, "恢复后日历查询")
            eq(cal.get("missing_dates"), [], "恢复后 12 月日历完整")
            day26 = [d for d in cal.get("days", []) if d.get("work_date") == "2026-12-26"]
            eq([d.get("is_workday") for d in day26], [False], "12/26 恢复为休息日")
            expect_err(e3.request("POST", "/overtime-requests",
                                  {"work_date": "2026-12-26", "start_time": "18:30:00",
                                   "end_time": "20:00:00", "reason": "月末结账"}),
                       422, "NOT_WORKDAY", "补回后休息日提交", field="work_date")
        finally:
            # 即使中途失败也尽量恢复日历，避免污染后续基线。
            if DB_AVAILABLE:
                try:
                    db_exec("DELETE FROM work_calendar WHERE work_date='2026-12-26'")
                    admin.request("POST", "/calendar/init", {"month": "2026-12"})
                except Exception as exc:  # noqa: BLE001
                    print(f"WARN: 恢复 12/26 日历失败：{exc}")

    section("A23 提交、撤回、驳回、批准")
    res = e3.request("POST", "/overtime-requests", base)
    rec = expect_ok(res, 201, "E03 提交 12/23 加班")
    oid = rec["id"]
    eq(set(rec.keys()), OT_KEYS, "新建加班记录字段集合")
    eq(ot_tuple(rec),
       (oid, "3", "E03", "陈雨", "2", "研发部", "2026-12-23", "18:00:00", "19:00:00",
        "月末结账", "PENDING", AS_OF_BASE, None, None, None, None,
        None, "08:57:00", "18:02:00", None, None), "新建加班记录内容")
    eq((res[1] or {}).get("as_of"), AS_OF_BASE, "新建加班 as_of")
    expect_err(e3.request("POST", "/overtime-requests", base), 409, "REQUEST_CONFLICT",
               "同员工同日重复提交", conflict=["2026-12-23"])
    expect_err(e3.request("POST", "/overtime-requests", {**base, "start_time": "18:30:00",
                                                         "end_time": "20:00:00"}),
               409, "REQUEST_CONFLICT", "再次重复提交仍冲突", conflict=["2026-12-23"])
    expect_err(e2.request("POST", f"/overtime-requests/{oid}/cancel"), 404, "NOT_FOUND",
               "他人撤回加班")
    expect_err(admin.request("POST", f"/overtime-requests/{oid}/cancel"), 403, "FORBIDDEN",
               "管理员不能撤回加班")
    e3_no_csrf = e3
    old_csrf = e3_no_csrf.csrf
    e3_no_csrf.csrf = None
    try:
        expect_err(e3_no_csrf.request("POST", f"/overtime-requests/{oid}/cancel"), 403,
                   "FORBIDDEN", "撤回缺 CSRF")
    finally:
        e3_no_csrf.csrf = old_csrf
    cancelled = expect_ok(e3.request("POST", f"/overtime-requests/{oid}/cancel"), 200,
                          "本人撤回加班")
    eq((cancelled["status"], cancelled["handled_by"], cancelled["handler_name"],
        cancelled["handled_at"], cancelled["review_comment"], cancelled["verification_status"],
        cancelled["overtime_minutes"], cancelled["overtime_hours"]),
       ("CANCELLED", "4", "陈雨", AS_OF_BASE, None, None, None, None), "撤回后记录")
    expect_err(e3.request("POST", f"/overtime-requests/{oid}/cancel"), 409, "ALREADY_HANDLED",
               "重复撤回加班")

    # 重提 → 驳回 → 重提 → 批准。
    rec2 = expect_ok(e3.request("POST", "/overtime-requests", base), 201, "撤回后重提加班")
    oid2 = rec2["id"]
    expect_err(admin.request("POST", f"/overtime-requests/{oid2}/review",
                            {"decision": "REJECTED"}),
               422, "INVALID_FIELD", "驳回缺意见", field="comment")
    expect_err(admin.request("POST", f"/overtime-requests/{oid2}/review",
                            {"decision": "REJECTED", "comment": "   "}),
               422, "INVALID_FIELD", "驳回意见空白", field="comment")
    expect_err(e3.request("POST", f"/overtime-requests/{oid2}/review",
                         {"decision": "APPROVED"}), 403, "FORBIDDEN", "职工审批加班")
    rejected = expect_ok(admin.request("POST", f"/overtime-requests/{oid2}/review",
                                      {"decision": "REJECTED", "comment": "未提前申请"}),
                         200, "管理员驳回到加班")
    eq((rejected["status"], rejected["handled_by"], rejected["handler_name"],
        rejected["handled_at"], rejected["review_comment"], rejected["verification_status"],
        rejected["overtime_minutes"], rejected["overtime_hours"]),
       ("REJECTED", "1", "admin", AS_OF_BASE, "未提前申请", None, None, None), "驳回后记录")
    expect_err(admin.request("POST", f"/overtime-requests/{oid2}/review",
                            {"decision": "APPROVED"}), 409, "ALREADY_HANDLED", "重复审核加班")
    expect_err(e3.request("POST", f"/overtime-requests/{oid2}/cancel"), 409, "ALREADY_HANDLED",
               "已驳回加班不能撤回")
    rec3 = expect_ok(e3.request("POST", "/overtime-requests", base), 201, "驳回后重提加班")
    oid3 = rec3["id"]
    approved = expect_ok(admin.request("POST", f"/overtime-requests/{oid3}/review",
                                      {"decision": "APPROVED"}), 200, "管理员批准加班")
    eq((approved["status"], approved["handled_by"], approved["handler_name"],
        approved["handled_at"], approved["review_comment"], approved["verification_status"],
        approved["effective_in"], approved["effective_out"], approved["overtime_minutes"],
        approved["overtime_hours"]),
       ("APPROVED", "1", "admin", AS_OF_BASE, None, "VERIFIED", "08:57:00", "18:02:00",
        2, 0.03), "批准后自动核定 2 分钟")
    expect_err(admin.request("POST", f"/overtime-requests/{oid3}/review",
                            {"decision": "APPROVED"}), 409, "ALREADY_HANDLED", "重复批准加班")
    expect_err(admin.request("POST", f"/overtime-requests/{oid3}/review",
                            {"decision": "REJECTED", "comment": "改判"}),
               409, "ALREADY_HANDLED", "已批准再驳回")
    st, j = admin.request("GET", "/overtime-requests?month=2026-12&status=CANCELLED")
    data = expect_ok((st, j), 200, "已撤回筛选")
    eq([r["id"] for r in data["items"]], [oid], "E03 12/23 撤回记录")
    st, j = admin.request("GET", "/overtime-requests?month=2026-12&status=REJECTED")
    data = expect_ok((st, j), 200, "已驳回筛选")
    eq([r["id"] for r in data["items"]], [oid2, "9304"], "E03 12/23 驳回记录在列")
    st, j = admin.request("GET", "/overtime-requests?month=2026-12&status=APPROVED")
    data = expect_ok((st, j), 200, "已批准筛选")
    eq([r["id"] for r in data["items"]], [oid3, "9302", "9301"], "E03 12/23 批准记录在列")

    section("A23 批准后的月报与日状态联动")
    st, j = admin.request("GET", "/reports/monthly?month=2026-12")
    rep = expect_ok((st, j), 200, "批准后 12 月月报")
    rows = {r["employee_no"]: r for r in rep["rows"]}
    eq((rows["E03"]["overtime_minutes"], rows["E03"]["overtime_hours"]), (2, 0.03),
       "E03 月报加班 2 分钟")
    eq((rep["totals"]["overtime_minutes"], rep["totals"]["overtime_hours"]), (6, 0.1),
       "月报加班合计 6 分钟/0.10 小时")
    eq((rows["E01"]["overtime_minutes"], rows["E01"]["overtime_hours"]), (4, 0.07),
       "E01 月报加班不受影响")
    st, j = admin.request("GET", "/attendance/day?date=2026-12-23&employee_id=3")
    day = expect_ok((st, j), 200, "E03 12/23 日详情")
    eq((day["day_status"], day["effective_in"], day["effective_out"]), ("NORMAL", "08:57:00", "18:02:00"),
       "批准加班不改变日状态与有效卡")
    st, j = admin.request("GET", "/attendance/month?month=2026-12&employee_id=3")
    month = expect_ok((st, j), 200, "E03 12 月月历")
    day23 = [d for d in month["days"] if d["work_date"] == "2026-12-23"]
    eq([(d["day_status"], d["leave_type"]) for d in day23], [("NORMAL", None)], "12/23 月历仍正常")
    st, j = admin.request("GET", f"/overtime-requests?month=2026-12&status=PENDING")
    data = expect_ok((st, j), 200, "批准后待审加班")
    eq([r["id"] for r in data["items"]], ["9303"], "E03 批准后仅 9303 仍待审")

    section("A23 审批复核（缺日历/已改休息）")
    if not DB_AVAILABLE:
        NOTES.append("未设置 DB 管理变量：跳过审批时缺日历/改休息复核")
        return
    # 缺日历：先创建 12/24 待审，删 12/24 日历后审批 → 409 且仍 PENDING。
    rec4 = expect_ok(e3.request("POST", "/overtime-requests",
                               {"work_date": "2026-12-24", "start_time": "18:00:00",
                                "end_time": "19:00:00", "reason": "复核缺日历"}),
                     201, "E03 提交 12/24")
    oid4 = rec4["id"]
    # 加班记录 FK 指向日历行，模拟“缺日历”需临时关闭外键检查删除父行（随后恢复）。
    db_exec("SET FOREIGN_KEY_CHECKS=0; DELETE FROM work_calendar WHERE work_date='2026-12-24'; "
            "SET FOREIGN_KEY_CHECKS=1")
    try:
        expect_err(admin.request("POST", f"/overtime-requests/{oid4}/review",
                                {"decision": "APPROVED"}),
                   409, "CALENDAR_INCOMPLETE", "审批时缺日历", missing=["2026-12-24"])
        st, j = admin.request("GET", "/overtime-requests?month=2026-12&status=PENDING")
        eq([r["id"] for r in j["data"]["items"]], [oid4, "9303"], "缺日历审批失败保持 PENDING")
        expect_ok(admin.request("POST", "/calendar/init", {"month": "2026-12"}), 200,
                  "审批缺日历后恢复日历")
        st, j = admin.request("GET", "/overtime-requests?month=2026-12&status=PENDING")
        eq([r["id"] for r in j["data"]["items"]], [oid4, "9303"], "恢复日历后仍 PENDING")
        cancelled4 = expect_ok(e3.request("POST", f"/overtime-requests/{oid4}/cancel"), 200,
                               "清理 12/24 待审加班")
        eq(cancelled4["status"], "CANCELLED", "12/24 清理为 CANCELLED")
    finally:
        # 中途失败也恢复 12/24 日历行（init 只补缺，不覆盖已有行）。
        admin.request("POST", "/calendar/init", {"month": "2026-12"})

    # 已改休息：创建 12/24 待审，直接将该日改成休息后审批 → 422 NOT_WORKDAY 且仍 PENDING。
    rec5 = expect_ok(e3.request("POST", "/overtime-requests",
                               {"work_date": "2026-12-24", "start_time": "18:00:00",
                                "end_time": "19:00:00", "reason": "复核改休息"}),
                     201, "E03 再提交 12/24")
    oid5 = rec5["id"]
    db_exec("UPDATE work_calendar SET is_workday=0 WHERE work_date='2026-12-24'")
    try:
        expect_err(admin.request("POST", f"/overtime-requests/{oid5}/review",
                                {"decision": "APPROVED"}),
                   422, "NOT_WORKDAY", "审批时已改休息", field="work_date")
        st, j = admin.request("GET", "/overtime-requests?month=2026-12&status=PENDING")
        eq([r["id"] for r in j["data"]["items"]], [oid5, "9303"], "已改休息审批失败保持 PENDING")
    finally:
        db_exec("UPDATE work_calendar SET is_workday=1 WHERE work_date='2026-12-24'")
    cancelled5 = expect_ok(e3.request("POST", f"/overtime-requests/{oid5}/cancel"), 200,
                           "清理改休息待审加班")
    eq(cancelled5["status"], "CANCELLED", "12/24 改休息清理为 CANCELLED")

    section("A23 自动重核（批准 9101 补下班 → 9302 变 VERIFIED 0）")
    expect_ok(admin.request("POST", "/requests/9101/review",
                            {"decision": "APPROVED", "comment": "A23 自动重核验证"}), 200,
              "批准补卡 9101")
    st, j = admin.request("GET", "/overtime-requests?month=2026-12")
    data = expect_ok((st, j), 200, "批准补卡后的加班列表")
    rec9302 = ot_by_id(data["items"], "9302")
    eq((rec9302["verification_status"], rec9302["effective_in"], rec9302["effective_out"],
        rec9302["overtime_minutes"], rec9302["overtime_hours"]),
       ("VERIFIED", "08:58:00", "18:05:00", 0, 0.0), "9302 自动重核 0 分钟")
    st, j = admin.request("GET", "/reports/monthly?month=2026-12")
    rep2 = expect_ok((st, j), 200, "补卡批准后的 12 月月报")
    rows2 = {r["employee_no"]: r for r in rep2["rows"]}
    eq((rows2["E01"]["overtime_minutes"], rows2["E01"]["overtime_hours"]), (4, 0.07),
       "9302 计 0 分钟不改变 E01 加班")
    eq((rep2["totals"]["overtime_minutes"], rep2["totals"]["overtime_hours"]), (6, 0.1),
       "自动重核后加班合计仍 6 分钟")
    st, j = admin.request("GET", "/attendance/day?date=2026-12-10&employee_id=1")
    day10 = expect_ok((st, j), 200, "E01 12/10 日详情")
    eq((day10["day_status"], day10["effective_in"], day10["effective_out"]),
       ("NORMAL", "08:58:00", "18:05:00"), "12/10 日状态变为 NORMAL")


def main() -> int:
    if not os.path.exists(CLOCK_FILE):
        print(f"ERROR: 时钟文件不存在：{CLOCK_FILE}", file=sys.stderr)
        return 2
    clock(CLOCK_BASE)
    admin = Client()
    e1 = Client()
    e2 = Client()
    e3 = Client()
    st, j = admin.login("admin", "Admin@12345")
    expect_ok((st, j), 200, "管理员登录")
    for c, user in ((e1, "e01"), (e2, "e02"), (e3, "e03")):
        st, j = c.login(user, "Emp@123456")
        data = expect_ok((st, j), 200, f"{user} 登录")
        eq(data.get("must_change_password"), False, f"{user} 基线不强制改密")

    preflight(admin)
    baseline_ot = a23_baseline(admin, e1, e2, e3)
    # e1/e2/e3 都已在 a23_baseline 中登录；A24/A25 使用同一组 clean 会话。
    a24_dashboard(admin, e1, baseline_ot, e3)
    a25_export(admin, e1)
    a23_lifecycle(admin, e2, e3)

    print()
    if NOTES:
        for note in NOTES:
            print("NOTE:", note)
    print(f"P0 tests passed: {CHECKS} checks (A23–A25).")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except AssertionError as exc:
        print(f"\nFAILED: {exc}", file=sys.stderr)
        sys.exit(1)
    except RuntimeError as exc:
        print(f"\nERROR: {exc}", file=sys.stderr)
        sys.exit(2)
