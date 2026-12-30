#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""A22–A26 扩展验收：多日假与假种、加班与核定、管理员工作台、Excel 月报导出、修改/重置密码。

在 8c 隔离环境中运行（run_acceptance.sh 负责初始化 seed/01+02+05 并设置时钟）：
  python3 acceptance/expansion_acceptance.py --base http://127.0.0.1:18181 \
      --clock-file "$ACC_CLOCK_FILE" --mysql-port 3317 \
      --mysql-password "$ACC_DB_ADMIN_PASSWORD" --server-log "$EVID/05-server-api-expansion.log" --out "$EVID/05-expansion-acceptance.json"

用例顺序有依赖：A24（只读基线）→ A25（只读 + 初始化 2027-02）→ A23（审批/补卡联动）→ A22（6 月流程 + 12 月跨月）
→ A26（改密/重置，最后）。所有结论均来自实际 HTTP 请求/SQL/响应字节；断言失败不终止后续用例。
"""
import argparse
import http.cookiejar
import json
import os
import re
import subprocess
import sys
import threading
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
from xlsx_expect import parse_xlsx  # noqa: E402


def _parse_args():
    p = argparse.ArgumentParser(description="A22–A26 扩展验收（隔离库）")
    p.add_argument("--base", default=os.environ.get("ACC_BASE", "http://127.0.0.1:18181"))
    p.add_argument("--clock-file", default=os.environ.get("ACC_CLOCK_FILE", ""))
    p.add_argument("--mysql-host", default="127.0.0.1")
    p.add_argument("--mysql-port", type=int, default=int(os.environ.get("ACC_DB_PORT", "3317")))
    p.add_argument("--mysql-db", default=os.environ.get("ACC_DB_NAME", "attendance"))
    p.add_argument("--mysql-user", default=os.environ.get("ACC_DB_ADMIN_USER", "att_admin"))
    p.add_argument("--mysql-password", default=os.environ.get("ACC_DB_ADMIN_PASSWORD", ""))
    p.add_argument("--server-log", default="")
    p.add_argument("--out", default="")
    return p.parse_args()


ARGS = _parse_args()
BASE = ARGS.base.rstrip("/")
API = BASE + "/api/v1"
CLOCK = ARGS.clock_file
CURRENT_CASE = "A00"
TOTAL = 0
PASSED = 0
FAILED = 0
RESULTS = []


def clock(ts):
    if not CLOCK:
        raise SystemExit("[ERROR] --clock-file 未提供，无法设置测试时钟")
    tmp = CLOCK + ".tmp"
    with open(tmp, "w") as f:
        f.write(ts + "\n")
    os.replace(tmp, CLOCK)


def check(name, ok, detail=None):
    global TOTAL, PASSED, FAILED
    TOTAL += 1
    if ok:
        PASSED += 1
    else:
        FAILED += 1
    print(("  PASS  " if ok else "  FAIL  ") + name)
    if not ok and detail is not None:
        if isinstance(detail, str):
            text = detail
        else:
            try:
                text = json.dumps(detail, ensure_ascii=False, default=str)
            except Exception:
                text = repr(detail)
        print("        " + text[:1000])
    RESULTS.append({"case": CURRENT_CASE, "name": name, "passed": bool(ok)})
    return ok


def note(msg):
    print("  NOTE  " + msg)


def sql(q, db=None):
    env = os.environ.copy()
    if ARGS.mysql_password:
        env["MYSQL_PWD"] = ARGS.mysql_password
    cmd = [
        "mysql", "--no-defaults", "--default-character-set=utf8mb4",
        "-h", ARGS.mysql_host, "-P", str(ARGS.mysql_port), "-u", ARGS.mysql_user,
        "-N", "-B", "-D", db or ARGS.mysql_db, "-e", q,
    ]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=30)
    except Exception as exc:  # noqa: BLE001
        print("    [sql exception] %s" % exc)
        return ""
    if p.returncode != 0:
        print("    [sql error] %s" % p.stderr.strip()[:300])
        return ""
    return p.stdout.strip()


def _js(raw):
    if not raw:
        return {}
    try:
        return json.loads(raw.decode("utf-8"))
    except Exception:
        try:
            return {"_raw": raw.decode("utf-8", "replace")}
        except Exception:
            return {}


def data_of(js):
    if isinstance(js, dict) and isinstance(js.get("data"), dict):
        return js["data"]
    return {}


def hget(headers, key):
    for k, v in (headers or {}).items():
        if k.lower() == key.lower():
            return v
    return ""


def r2(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return round(float(value), 2)


def num_close(value, expected):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return abs(float(value) - float(expected)) < 1e-9


def expect_err(label, st, js, status, code, field=None, extra=None):
    ok = st == status and isinstance(js, dict) and js.get("code") == code
    if field is not None:
        ok = ok and js.get("field") == field
    if extra:
        for k, v in extra.items():
            ok = ok and js.get(k) == v
    return check(label, ok, (st, js))


class Client:
    def __init__(self, label=""):
        self.label = label
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self.csrf = ""

    def _headers(self, csrf=None):
        h = {"Accept": "application/json", "Origin": BASE}
        if csrf is not False:
            h["X-CSRF-Token"] = self.csrf if csrf is None else csrf
        return h

    def request(self, method, path, body=None, csrf=None):
        headers = self._headers(csrf)
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json; charset=utf-8"
        req = urllib.request.Request(API + path, data=data, headers=headers, method=method)
        try:
            resp = self.opener.open(req, timeout=90)
            raw = resp.read()
            return resp.status, _js(raw), dict(resp.headers)
        except urllib.error.HTTPError as e:
            raw = e.read()
            return e.code, _js(raw), dict(e.headers)

    def raw(self, method, path, headers=None):
        h = {"Accept": "*/*"}
        if headers:
            h.update(headers)
        req = urllib.request.Request(API + path, headers=h, method=method)
        try:
            resp = self.opener.open(req, timeout=120)
            return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def login(self, username, password):
        st, js, hdrs = self.request("POST", "/session", {"username": username, "password": password}, csrf=False)
        if st == 200:
            self.csrf = data_of(js).get("csrf_token", "") or ""
        return st, js, hdrs


def expected_trend_points(window):
    """window: [(date, is_workday, expected, complete, rate, abnormal)]"""
    return list(window)


def check_trend(label, st, js, exp_from, exp_to, exp_points):
    d = data_of(js)
    pts = d.get("points", [])
    ok = (
        st == 200
        and d.get("from") == exp_from
        and d.get("to") == exp_to
        and [p.get("date") for p in pts] == [x[0] for x in exp_points]
    )
    bad = []
    if ok:
        for p, row in zip(pts, exp_points):
            _, is_wd, expected, complete, rate, abn = row
            if is_wd:
                if not (
                    p.get("is_workday") is True
                    and p.get("expected") == expected
                    and p.get("complete") == complete
                    and r2(p.get("complete_rate")) == rate
                    and p.get("abnormal_count") == abn
                ):
                    bad.append(p)
                    ok = False
            else:
                if not (
                    p.get("is_workday") is False
                    and p.get("expected") is None
                    and p.get("complete") is None
                    and p.get("complete_rate") is None
                    and p.get("abnormal_count") is None
                ):
                    bad.append(p)
                    ok = False
    check(label, ok, bad or d)


# ============================================================ A24 工作台
def a24_dashboard():
    global CURRENT_CASE
    CURRENT_CASE = "A24"
    print("\n=== A24 管理员工作台 ===")
    clock("2026-12-28T10:00:00+08:00")
    admin = Client("a24-admin")
    st, js, _ = admin.login("admin", "Admin@12345")
    check("A24 管理员登录成功（must_change_password=false）", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    e01 = Client("a24-e01")
    st, js, _ = e01.login("e01", "Emp@123456")
    check("A24 职工 e01 登录成功", st == 200, (st, js))
    anon = Client("a24-anon")

    for ep in ("/dashboard/summary", "/dashboard/trend", "/dashboard/abnormal?date=2026-12-22"):
        st, js, _ = e01.request("GET", ep)
        expect_err("A24 职工访问 %s → 403 FORBIDDEN" % ep.split("?")[0], st, js, 403, "FORBIDDEN")
        st, js, _ = anon.request("GET", ep)
        expect_err("A24 未登录访问 %s → 401 SESSION_EXPIRED" % ep.split("?")[0], st, js, 401, "SESSION_EXPIRED")

    # summary 全体 12/28
    st, js, _ = admin.request("GET", "/dashboard/summary")
    d = data_of(js)
    exp = {
        "date": "2026-12-28", "is_workday": True, "expected_today": 3, "punched_in_today": 2,
        "on_leave_today": 0, "on_leave_by_type": {"personal": 0, "sick": 0, "annual": 0},
        "pending_approvals": 6, "pending_breakdown": {"leave": 2, "fix": 3, "overtime": 1},
    }
    check("A24 summary 全体 12/28 基线", st == 200 and bool(js.get("as_of")) and all(d.get(k) == v for k, v in exp.items()), d)

    # trend 全体 12/21–12/27
    st, js, _ = admin.request("GET", "/dashboard/trend")
    exp_trend = [
        ("2026-12-21", True, 3, 3, 100.00, 0),
        ("2026-12-22", True, 3, 1, 33.33, 2),
        ("2026-12-23", True, 3, 3, 100.00, 0),
        ("2026-12-24", True, 3, 3, 100.00, 0),
        ("2026-12-25", True, 3, 3, 100.00, 1),
        ("2026-12-26", False, None, None, None, None),
        ("2026-12-27", False, None, None, None, None),
    ]
    check_trend("A24 trend 全体 12/21–12/27 七点基线", st, js, "2026-12-21", "2026-12-27", exp_trend)

    # abnormal 12/22
    st, js, _ = admin.request("GET", "/dashboard/abnormal?date=2026-12-22")
    d = data_of(js)
    items = d.get("items", [])
    check(
        "A24 abnormal 12/22 名单与顺序（E02 ABSENT、E03 MISSING 缺 IN）",
        st == 200 and d.get("date") == "2026-12-22" and d.get("total") == 2
        and [x.get("employee_no") for x in items] == ["E02", "E03"]
        and items[0].get("day_status") == "ABSENT" and items[1].get("day_status") == "MISSING"
        and items[1].get("missing_direction") == "IN",
        d,
    )
    req_fields = ["employee_id", "employee_no", "name", "department_id", "department_name",
                  "day_status", "late_minutes", "early_minutes", "missing_direction", "reasons"]
    check(
        "A24 abnormal 条目字段齐全且 reasons 为数组",
        len(items) == 2 and all(all(k in x for k in req_fields) for x in items)
        and all(isinstance(x.get("reasons"), list) for x in items),
        items,
    )

    st, js, _ = admin.request("GET", "/dashboard/abnormal?date=2026-12-25")
    d = data_of(js)
    items = d.get("items", [])
    check(
        "A24 abnormal 12/25 → E02 ABNORMAL 迟到 15 早退 5",
        st == 200 and d.get("total") == 1 and len(items) == 1 and items[0].get("employee_no") == "E02"
        and items[0].get("day_status") == "ABNORMAL" and items[0].get("late_minutes") == 15
        and items[0].get("early_minutes") == 5,
        d,
    )

    st, js, _ = admin.request("GET", "/dashboard/abnormal?date=2026-12-26")
    d = data_of(js)
    check("A24 abnormal 休息日 12/26 → 200 total=0 items=[]", st == 200 and d.get("total") == 0 and d.get("items") == [], d)

    st, js, _ = admin.request("GET", "/dashboard/abnormal?date=2026-12-28")
    expect_err("A24 abnormal 今天(12/28) → 422 DATE_OUT_OF_RANGE field=date", st, js, 422, "DATE_OUT_OF_RANGE", field="date")
    st, js, _ = admin.request("GET", "/dashboard/abnormal")
    expect_err("A24 abnormal 缺 date → 422 INVALID_FIELD field=date", st, js, 422, "INVALID_FIELD", field="date")

    # 部门筛选
    st, js, _ = admin.request("GET", "/dashboard/summary?department_id=2")
    d = data_of(js)
    check(
        "A24 dept2 summary（研发部仅 E03）",
        st == 200 and d.get("expected_today") == 1 and d.get("punched_in_today") == 1
        and d.get("on_leave_today") == 0 and d.get("pending_approvals") == 1
        and d.get("pending_breakdown") == {"leave": 0, "fix": 1, "overtime": 0},
        d,
    )
    st, js, _ = admin.request("GET", "/dashboard/trend?department_id=2")
    exp_dept2 = [
        ("2026-12-21", True, 1, 1, 100.00, 0),
        ("2026-12-22", True, 1, 0, 0.00, 1),
        ("2026-12-23", True, 1, 1, 100.00, 0),
        ("2026-12-24", True, 1, 1, 100.00, 0),
        ("2026-12-25", True, 1, 1, 100.00, 0),
        ("2026-12-26", False, None, None, None, None),
        ("2026-12-27", False, None, None, None, None),
    ]
    check_trend("A24 dept2 trend 12/21–12/27", st, js, "2026-12-21", "2026-12-27", exp_dept2)
    st, js, _ = admin.request("GET", "/dashboard/abnormal?date=2026-12-22&department_id=2")
    d = data_of(js)
    check(
        "A24 dept2 abnormal 12/22 仅 E03",
        st == 200 and d.get("total") == 1 and [x.get("employee_no") for x in d.get("items", [])] == ["E03"],
        d,
    )

    # 不存在部门 / 非法格式
    st, js, _ = admin.request("GET", "/dashboard/summary?department_id=999")
    d = data_of(js)
    check(
        "A24 dept999 summary 全 0",
        st == 200 and d.get("expected_today") == 0 and d.get("punched_in_today") == 0
        and d.get("on_leave_today") == 0 and d.get("pending_approvals") == 0
        and d.get("pending_breakdown") == {"leave": 0, "fix": 0, "overtime": 0},
        d,
    )
    st, js, _ = admin.request("GET", "/dashboard/trend?department_id=999")
    exp_999 = [
        ("2026-12-21", True, 0, 0, None, 0),
        ("2026-12-22", True, 0, 0, None, 0),
        ("2026-12-23", True, 0, 0, None, 0),
        ("2026-12-24", True, 0, 0, None, 0),
        ("2026-12-25", True, 0, 0, None, 0),
        ("2026-12-26", False, None, None, None, None),
        ("2026-12-27", False, None, None, None, None),
    ]
    check_trend("A24 dept999 trend 空集（工作日 rate=null）", st, js, "2026-12-21", "2026-12-27", exp_999)
    st, js, _ = admin.request("GET", "/dashboard/abnormal?date=2026-12-22&department_id=999")
    d = data_of(js)
    check("A24 dept999 abnormal 12/22 → 空", st == 200 and d.get("total") == 0 and d.get("items") == [], d)
    st, js, _ = admin.request("GET", "/dashboard/summary?department_id=abc")
    expect_err("A24 department_id 非法格式 → 422 INVALID_FIELD", st, js, 422, "INVALID_FIELD", field="department_id")

    # 休息日 12/26
    clock("2026-12-26T10:00:00+08:00")
    st, js, _ = admin.request("GET", "/dashboard/summary")
    d = data_of(js)
    check(
        "A24 休息日 12/26 summary：应到/打卡/请假为 0，待审仍 6（含 seed/02 #1 补卡）",
        st == 200 and d.get("date") == "2026-12-26" and d.get("is_workday") is False
        and d.get("expected_today") == 0 and d.get("punched_in_today") == 0 and d.get("on_leave_today") == 0
        and d.get("on_leave_by_type") == {"personal": 0, "sick": 0, "annual": 0}
        and d.get("pending_approvals") == 6
        and d.get("pending_breakdown") == {"leave": 2, "fix": 3, "overtime": 1},
        d,
    )
    st, js, _ = admin.request("GET", "/dashboard/trend")
    exp_1226 = [
        ("2026-12-19", False, None, None, None, None),
        ("2026-12-20", False, None, None, None, None),
        ("2026-12-21", True, 3, 3, 100.00, 0),
        ("2026-12-22", True, 3, 1, 33.33, 2),
        ("2026-12-23", True, 3, 3, 100.00, 0),
        ("2026-12-24", True, 3, 3, 100.00, 0),
        ("2026-12-25", True, 3, 3, 100.00, 1),
    ]
    check_trend("A24 12/26 时钟下 trend 为 12/19–12/25", st, js, "2026-12-19", "2026-12-25", exp_1226)

    # 缺日历（2027-01-05）
    clock("2027-01-05T10:00:00+08:00")
    st, js, _ = admin.request("GET", "/dashboard/summary")
    expect_err("A24 缺今日日历 summary → 409 CALENDAR_INCOMPLETE missing [2027-01-05]",
               st, js, 409, "CALENDAR_INCOMPLETE", extra={"missing_dates": ["2027-01-05"]})
    st, js, _ = admin.request("GET", "/dashboard/trend")
    expect_err("A24 trend 缺日历 → 409 列出七天缺失日期",
               st, js, 409, "CALENDAR_INCOMPLETE",
               extra={"missing_dates": ["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"]})
    st, js, _ = admin.request("GET", "/dashboard/abnormal?date=2027-01-04")
    expect_err("A24 abnormal 缺日历 → 409 CALENDAR_INCOMPLETE missing [2027-01-04]",
               st, js, 409, "CALENDAR_INCOMPLETE", extra={"missing_dates": ["2027-01-04"]})
    clock("2026-12-28T10:00:00+08:00")


# ============================================================ A25 Excel 导出
def _dept_export(admin, dep_id, label, dept_label, exp_dates="2026-12-27"):
    st, hdrs, body = admin.raw("GET", "/reports/monthly/export?month=2026-12&department_id=%d" % dep_id)
    ct = hget(hdrs, "Content-Type")
    wb = None
    err = None
    if st == 200:
        try:
            wb = parse_xlsx(body)
        except Exception as exc:  # noqa: BLE001
            err = str(exc)
    check("A25 %s 导出 200 且为合法 xlsx" % label, st == 200 and wb is not None, {"status": st, "ctype": ct, "err": err, "body": body[:120]})
    st2, js2, _ = admin.request("GET", "/reports/monthly?month=2026-12&department_id=%d" % dep_id)
    rep = data_of(js2)
    if wb is None or "月报" not in wb:
        if wb is not None:
            check("A25 %s 工作表为“月报”" % label, False, list(wb))
        return
    sh = wb["月报"]
    rows = rep.get("rows", [])
    tot = rep.get("totals", {})
    n = len(rows)
    total_row = 4 + n
    check(
        "A25 %s 表头信息与行数（max_row=%d）" % (label, total_row),
        st == 200 and st2 == 200 and sh.text("A2") == "统计月份：2026-12" and sh.text("C2") == dept_label
        and sh.text("E2") == "统计截止：%s" % exp_dates and sh.text("A3") == "工号"
        and sh.max_row() == total_row and sh.text("A%d" % total_row) == "合计",
        {"A2": sh.text("A2"), "C2": sh.text("C2"), "E2": sh.text("E2"), "max_row": sh.max_row(), "total_row": total_row},
    )
    ok = True
    bad = []
    for idx, r in enumerate(rows):
        rr = 4 + idx
        expect_text = (r.get("employee_no"), r.get("name"), r.get("department_name"))
        got_text = (sh.text("A%d" % rr), sh.text("B%d" % rr), sh.text("C%d" % rr))
        expect_num = (r.get("expected_days"), r.get("late_days"), r.get("early_days"), r.get("leave_days"))
        got_num = (sh.number("D%d" % rr), sh.number("E%d" % rr), sh.number("F%d" % rr), sh.number("G%d" % rr))
        if got_text != expect_text or any(not num_close(g, e) for g, e in zip(got_num, expect_num)) \
                or not num_close(sh.number("H%d" % rr), round(float(r.get("overtime_hours") or 0), 2)):
            ok = False
            bad.append({"row": rr, "expect_text": expect_text, "got_text": got_text, "expect_num": expect_num, "got_num": got_num, "H": sh.number("H%d" % rr)})
    check("A25 %s 逐人数据与月报一致" % label, ok, bad)
    exp_total = (tot.get("expected_days", 0), tot.get("late_days", 0), tot.get("early_days", 0), tot.get("leave_days", 0))
    got_total = tuple(sh.number("%s%d" % (c, total_row)) for c in "DEFG")
    got_h = sh.number("H%d" % total_row)
    check(
        "A25 %s 合计行与月报一致且 B/C 留空" % label,
        all(num_close(g, e) for g, e in zip(got_total, exp_total))
        and num_close(got_h, round(float(tot.get("overtime_hours") or 0), 2))
        and not sh.text("B%d" % total_row) and not sh.text("C%d" % total_row),
        {"expect": exp_total + (tot.get("overtime_hours"),), "got": got_total + (got_h,)},
    )


def a25_export():
    global CURRENT_CASE
    CURRENT_CASE = "A25"
    print("\n=== A25 Excel 月报导出 ===")
    clock("2026-12-28T10:00:00+08:00")
    admin = Client("a25-admin")
    st, js, _ = admin.login("admin", "Admin@12345")
    check("A25 管理员登录成功", st == 200, (st, js))
    e01 = Client("a25-e01")
    e01.login("e01", "Emp@123456")
    anon = Client("a25-anon")

    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-12")
    rep = data_of(js)
    rows = rep.get("rows", [])
    by_no = {r.get("employee_no"): r for r in rows}
    tot = rep.get("totals", {})
    check(
        "A25 月报 2026-12 基线：cutoff=12-27、E01/E02/E03 及合计",
        st == 200 and rep.get("cutoff_date") == "2026-12-27" and [r.get("employee_no") for r in rows] == ["E01", "E02", "E03"]
        and (by_no.get("E01", {}).get("work_days"), by_no.get("E01", {}).get("leave_days"), by_no.get("E01", {}).get("normal_days"),
             by_no.get("E01", {}).get("abnormal_days"), by_no.get("E01", {}).get("missing_days"), by_no.get("E01", {}).get("absent_days"),
             by_no.get("E01", {}).get("expected_days"), by_no.get("E01", {}).get("complete_days")) == (19, 1, 12, 4, 1, 1, 18, 16)
        and r2(by_no.get("E01", {}).get("complete_rate")) == 88.89
        and (by_no.get("E02", {}).get("work_days"), by_no.get("E02", {}).get("leave_days"), by_no.get("E02", {}).get("normal_days"),
             by_no.get("E02", {}).get("abnormal_days"), by_no.get("E02", {}).get("missing_days"), by_no.get("E02", {}).get("absent_days"),
             by_no.get("E02", {}).get("expected_days"), by_no.get("E02", {}).get("complete_days")) == (19, 0, 13, 4, 0, 2, 19, 17)
        and r2(by_no.get("E02", {}).get("complete_rate")) == 89.47
        and (by_no.get("E03", {}).get("work_days"), by_no.get("E03", {}).get("leave_days"), by_no.get("E03", {}).get("normal_days"),
             by_no.get("E03", {}).get("abnormal_days"), by_no.get("E03", {}).get("missing_days"), by_no.get("E03", {}).get("absent_days"),
             by_no.get("E03", {}).get("expected_days"), by_no.get("E03", {}).get("complete_days")) == (19, 1, 15, 2, 1, 0, 18, 17)
        and r2(by_no.get("E03", {}).get("complete_rate")) == 94.44
        and (tot.get("work_days"), tot.get("leave_days"), tot.get("normal_days"), tot.get("abnormal_days"),
             tot.get("missing_days"), tot.get("absent_days"), tot.get("expected_days"), tot.get("complete_days")) == (57, 2, 40, 10, 2, 3, 55, 50)
        and r2(tot.get("complete_rate")) == 90.91,
        rep,
    )
    check(
        "A25 月报基线：分钟数/加班列",
        (by_no.get("E01", {}).get("late_minutes"), by_no.get("E01", {}).get("early_minutes"),
         by_no.get("E02", {}).get("late_minutes"), by_no.get("E02", {}).get("early_minutes"),
         by_no.get("E03", {}).get("late_minutes"), by_no.get("E03", {}).get("early_minutes")) == (10, 15, 30, 13, 3, 10)
        and (tot.get("late_minutes"), tot.get("early_minutes")) == (43, 38)
        and (by_no.get("E01", {}).get("overtime_minutes"), r2(by_no.get("E01", {}).get("overtime_hours"))) == (4, 0.07)
        and (by_no.get("E02", {}).get("overtime_minutes"), r2(by_no.get("E02", {}).get("overtime_hours"))) == (0, 0.0)
        and (by_no.get("E03", {}).get("overtime_minutes"), r2(by_no.get("E03", {}).get("overtime_hours"))) == (0, 0.0)
        and (tot.get("overtime_minutes"), r2(tot.get("overtime_hours"))) == (4, 0.07),
        {"rows": rows, "totals": tot},
    )

    # 全体导出
    st, hdrs, body = admin.raw("GET", "/reports/monthly/export?month=2026-12")
    ct = hget(hdrs, "Content-Type")
    cd = hget(hdrs, "Content-Disposition")
    check(
        "A25 导出 200 且 Content-Type 为 xlsx",
        st == 200 and ct.lower().split(";")[0].strip() == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        {"status": st, "ctype": ct, "body": body[:120]},
    )
    check(
        "A25 Content-Disposition 文件名 attendance-monthly-2026-12.xlsx",
        "attachment" in cd.lower() and 'filename="attendance-monthly-2026-12.xlsx"' in cd,
        cd,
    )
    wb = None
    try:
        wb = parse_xlsx(body)
        check("A25 导出文件为合法 OOXML ZIP（CRC/结构）", True)
    except Exception as exc:  # noqa: BLE001
        check("A25 导出文件为合法 OOXML ZIP（CRC/结构）", False, "%s; body=%r" % (exc, body[:200]))
    if wb is not None:
        check("A25 仅一个工作表且名为“月报”", list(wb) == ["月报"], list(wb))
        if "月报" in wb:
            sh = wb["月报"]
            headers = [sh.text("%s3" % c) for c in "ABCDEFGH"]
            check(
                "A25 第 1–3 行标题/统计口径/列头",
                sh.text("A1") == "职工考勤月报" and sh.text("A2") == "统计月份：2026-12"
                and sh.text("C2") == "部门：全体" and sh.text("E2") == "统计截止：2026-12-27"
                and bool(re.match(r"^生成时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$", sh.text("G2") or ""))
                and sh.text("H2") == "加班小时数仅含已批准且打卡可核定的时长；缺卡待核实、待审批不计入。"
                and headers == ["工号", "姓名", "部门", "应到天数", "迟到次数", "早退次数", "请假天数", "加班小时数"],
                {"A1": sh.text("A1"), "A2": sh.text("A2"), "C2": sh.text("C2"), "E2": sh.text("E2"), "G2": sh.text("G2"), "H2": sh.text("H2"), "headers": headers},
            )
            exp_rows = [
                ("E01", "林青", "运营部", 18, 3, 1, 1, 0.07),
                ("E02", "周宁", "运营部", 19, 3, 2, 0, 0.00),
                ("E03", "陈雨", "研发部", 18, 1, 1, 1, 0.00),
            ]
            ok = True
            bad = []
            for idx, (no, name, dept, dval, eval_, fval, gval, hval) in enumerate(exp_rows):
                rr = 4 + idx
                got = (sh.text("A%d" % rr), sh.text("B%d" % rr), sh.text("C%d" % rr),
                       sh.number("D%d" % rr), sh.number("E%d" % rr), sh.number("F%d" % rr),
                       sh.number("G%d" % rr), sh.number("H%d" % rr))
                if got[:3] != (no, name, dept) or any(not num_close(g, e) for g, e in zip(got[3:], (dval, eval_, fval, gval, hval))):
                    ok = False
                    bad.append({"row": rr, "got": got})
                fmt = sh.cell("H%d" % rr).num_fmt if sh.cell("H%d" % rr) else ""
                if "0.00" not in (fmt or ""):
                    ok = False
                    bad.append({"row": rr, "num_fmt": fmt})
            check("A25 数据行 E01/E02/E03 的 D–H 与两位小数格式", ok, bad)
            check(
                "A25 合计行 A7=合计、B/C 空、D–H=55/7/4/2/0.07",
                sh.text("A7") == "合计" and not sh.text("B7") and not sh.text("C7")
                and num_close(sh.number("D7"), 55) and num_close(sh.number("E7"), 7)
                and num_close(sh.number("F7"), 4) and num_close(sh.number("G7"), 2)
                and num_close(sh.number("H7"), 0.07) and "0.00" in ((sh.cell("H7").num_fmt if sh.cell("H7") else "") or "")
                and sh.max_row() == 7,
                {"A7": sh.text("A7"), "B7": sh.text("B7"), "C7": sh.text("C7"),
                 "D7": sh.number("D7"), "E7": sh.number("E7"), "F7": sh.number("F7"),
                 "G7": sh.number("G7"), "H7": sh.number("H7"), "max_row": sh.max_row()},
            )

    # 部门导出
    _dept_export(admin, 1, "dept1", "部门：运营部")
    _dept_export(admin, 2, "dept2", "部门：研发部")
    _dept_export(admin, 999, "dept999", "部门#999")

    # 未初始化月份错误
    st, hdrs, body = admin.raw("GET", "/reports/monthly/export?month=2027-02")
    ct = hget(hdrs, "Content-Type")
    try:
        js = json.loads(body.decode("utf-8"))
    except Exception:
        js = {}
    check(
        "A25 2027-02 缺日历 → 409 JSON CALENDAR_INCOMPLETE + missing_dates 28 个",
        st == 409 and ct.lower().startswith("application/json") and js.get("code") == "CALENDAR_INCOMPLETE"
        and js.get("missing_dates") == ["2027-02-%02d" % d for d in range(1, 29)],
        {"status": st, "ctype": ct, "body": body[:300]},
    )

    # 未来月（cutoff 为空）：初始化 2027-02 后导出
    st, js, _ = admin.request("POST", "/calendar/init", {"month": "2027-02"}, csrf=admin.csrf)
    d = data_of(js)
    check("A25 初始化 2027-02 日历 created=28 kept=0", st == 200 and d.get("created") == 28 and d.get("kept") == 0, (st, js))
    st, js, _ = admin.request("GET", "/reports/monthly?month=2027-02")
    rep_future = data_of(js)
    fut_rows = rep_future.get("rows", [])
    fut_tot = rep_future.get("totals", {})
    check(
        "A25 未来月 2027-02 月报 cutoff=null 且全 0",
        st == 200 and rep_future.get("cutoff_date") is None and len(fut_rows) == 3
        and all((r.get("expected_days"), r.get("late_days"), r.get("early_days"), r.get("leave_days"), r.get("overtime_minutes")) == (0, 0, 0, 0, 0) for r in fut_rows)
        and fut_tot.get("expected_days") == 0 and fut_tot.get("overtime_minutes") == 0,
        rep_future,
    )
    st, hdrs, body = admin.raw("GET", "/reports/monthly/export?month=2027-02")
    ct = hget(hdrs, "Content-Type")
    wb = None
    try:
        if st == 200:
            wb = parse_xlsx(body)
    except Exception:
        wb = None
    if wb is not None and "月报" in wb:
        sh = wb["月报"]
        total_row = 4 + len(fut_rows)
        check(
            "A25 未来月导出 E2 为“统计截止：—（尚无已结束日期）”",
            sh.text("A2") == "统计月份：2027-02" and sh.text("C2") == "部门：全体"
            and sh.text("E2") == "统计截止：—（尚无已结束日期）",
            {"A2": sh.text("A2"), "C2": sh.text("C2"), "E2": sh.text("E2")},
        )
        ok = True
        bad = []
        for idx, r in enumerate(fut_rows):
            rr = 4 + idx
            got = (sh.number("D%d" % rr), sh.number("E%d" % rr), sh.number("F%d" % rr), sh.number("G%d" % rr), sh.number("H%d" % rr))
            if any(not num_close(g, e) for g, e in zip(got, (r.get("expected_days"), r.get("late_days"), r.get("early_days"), r.get("leave_days"), r.get("overtime_hours") or 0))):
                ok = False
                bad.append({"row": rr, "got": got})
        check("A25 未来月导出数据行与月报一致（全 0）", ok and sh.max_row() == total_row, bad)
        check(
            "A25 未来月合计行全 0",
            sh.text("A%d" % total_row) == "合计"
            and all(num_close(sh.number("%s%d" % (c, total_row)), 0) for c in "DEFGH"),
            {"total_row": total_row, "A": sh.text("A%d" % total_row), "D-H": [sh.number("%s%d" % (c, total_row)) for c in "DEFGH"]},
        )
    else:
        check("A25 未来月导出 200 且可解析为 xlsx", False, {"status": st, "ctype": ct, "body": body[:200]})

    # 权限与参数错误（导出为 JSON 错误体）
    st, hdrs, body = e01.raw("GET", "/reports/monthly/export?month=2026-12")
    try:
        js = json.loads(body.decode("utf-8"))
    except Exception:
        js = {}
    check(
        "A25 职工导出 → 403 JSON FORBIDDEN",
        st == 403 and hget(hdrs, "Content-Type").lower().startswith("application/json") and js.get("code") == "FORBIDDEN",
        {"status": st, "ctype": hget(hdrs, "Content-Type"), "body": body[:200]},
    )
    st, hdrs, body = anon.raw("GET", "/reports/monthly/export?month=2026-12")
    try:
        js = json.loads(body.decode("utf-8"))
    except Exception:
        js = {}
    check(
        "A25 未登录导出 → 401 JSON SESSION_EXPIRED",
        st == 401 and hget(hdrs, "Content-Type").lower().startswith("application/json") and js.get("code") == "SESSION_EXPIRED",
        {"status": st, "ctype": hget(hdrs, "Content-Type"), "body": body[:200]},
    )
    for label, path in (("缺 month", "/reports/monthly/export"), ("month=2026-13", "/reports/monthly/export?month=2026-13")):
        st, hdrs, body = admin.raw("GET", path)
        try:
            js = json.loads(body.decode("utf-8"))
        except Exception:
            js = {}
        check(
            "A25 导出 %s → 422 JSON INVALID_FIELD field=month" % label,
            st == 422 and hget(hdrs, "Content-Type").lower().startswith("application/json")
            and js.get("code") == "INVALID_FIELD" and js.get("field") == "month",
            {"status": st, "body": body[:200]},
        )

    # 导出不修改月报数据
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-12")
    rep_after = data_of(js)
    check(
        "A25 导出/初始化未来月不改变 2026-12 月报 rows/totals",
        st == 200 and rep_after.get("rows") == rep.get("rows") and rep_after.get("totals") == rep.get("totals")
        and rep_after.get("cutoff_date") == rep.get("cutoff_date"),
        {"rows_equal": rep_after.get("rows") == rep.get("rows"), "totals_equal": rep_after.get("totals") == rep.get("totals")},
    )


# ============================================================ A23 加班
def a23_overtime():
    global CURRENT_CASE
    CURRENT_CASE = "A23"
    print("\n=== A23 加班申请与核定 ===")
    clock("2026-12-28T10:00:00+08:00")
    admin = Client("a23-admin")
    st, js, _ = admin.login("admin", "Admin@12345")
    check("A23 管理员登录", st == 200, (st, js))
    e01 = Client("a23-e01"); e01.login("e01", "Emp@123456")
    e02 = Client("a23-e02"); e02.login("e02", "Emp@123456")
    e03 = Client("a23-e03"); e03.login("e03", "Emp@123456")
    anon = Client("a23-anon")

    ot_fields = ["id", "employee_id", "employee_no", "employee_name", "department_id", "department_name",
                 "work_date", "start_time", "end_time", "reason", "status", "submitted_at",
                 "handled_by", "handler_name", "handled_at", "review_comment",
                 "verification_status", "effective_in", "effective_out", "overtime_minutes", "overtime_hours"]

    st, js, _ = admin.request("GET", "/overtime-requests?month=2026-12&size=100")
    d = data_of(js)
    items = d.get("items", [])
    by_id = {str(x.get("id")): x for x in items}
    check(
        "A23 基线 4 条，按 submitted_at 倒序 [9303,9304,9302,9301]",
        st == 200 and d.get("total") == 4 and [str(x.get("id")) for x in items] == ["9303", "9304", "9302", "9301"],
        d,
    )
    check("A23 OvertimeRecord 字段齐全", len(items) == 4 and all(all(k in x for k in ot_fields) for x in items), items[:1])
    o1, o2, o3, o4 = by_id.get("9301", {}), by_id.get("9302", {}), by_id.get("9303", {}), by_id.get("9304", {})
    check(
        "A23 9301 已核定：E01 08:57–18:04，重合 4 分钟/0.07h",
        (o1.get("employee_no"), o1.get("status"), o1.get("verification_status"), o1.get("effective_in"),
         o1.get("effective_out"), o1.get("overtime_minutes"), r2(o1.get("overtime_hours")))
        == ("E01", "APPROVED", "VERIFIED", "08:57:00", "18:04:00", 4, 0.07),
        o1,
    )
    check(
        "A23 9302 待核实：E01 缺 OUT，时长 null",
        (o2.get("employee_no"), o2.get("status"), o2.get("verification_status"), o2.get("effective_in"),
         o2.get("effective_out"), o2.get("overtime_minutes"), o2.get("overtime_hours"))
        == ("E01", "APPROVED", "WAIT_VERIFY", "08:58:00", None, None, None)
        and o2.get("review_comment") is not None,
        o2,
    )
    check(
        "A23 9303 待审：E02 12/23 有效卡 08:58/18:00，核定 null",
        (o3.get("employee_no"), o3.get("status"), o3.get("verification_status"), o3.get("effective_in"),
         o3.get("effective_out"), o3.get("overtime_minutes"), o3.get("overtime_hours"))
        == ("E02", "PENDING", None, "08:58:00", "18:00:00", None, None),
        o3,
    )
    check(
        "A23 9304 驳回：E03 有效 OUT=18:00、effective_in null、核定 null、意见保留",
        (o4.get("employee_no"), o4.get("status"), o4.get("verification_status"), o4.get("effective_in"),
         o4.get("effective_out"), o4.get("overtime_minutes"), o4.get("review_comment"))
        == ("E03", "REJECTED", None, None, "18:00:00", None, "未提前申请，不予认定。"),
        o4,
    )

    # 可见范围/筛选
    st, js, _ = e01.request("GET", "/overtime-requests?month=2026-12&size=100")
    d = data_of(js)
    check("A23 E01 仅见 9301/9302", st == 200 and sorted(str(x.get("id")) for x in d.get("items", [])) == ["9301", "9302"], d)
    st, js, _ = e02.request("GET", "/overtime-requests?month=2026-12&size=100")
    d = data_of(js)
    check("A23 E02 仅见 9303", st == 200 and [str(x.get("id")) for x in d.get("items", [])] == ["9303"], d)
    st, js, _ = e03.request("GET", "/overtime-requests?month=2026-12&size=100")
    d = data_of(js)
    check("A23 E03 仅见 9304", st == 200 and [str(x.get("id")) for x in d.get("items", [])] == ["9304"], d)
    st, js, _ = e01.request("GET", "/overtime-requests?month=2026-12&employee_id=2")
    expect_err("A23 E01 传 employee_id=2 → 403 FORBIDDEN", st, js, 403, "FORBIDDEN")
    st, js, _ = admin.request("GET", "/overtime-requests?month=2026-12&employee_id=2&size=100")
    d = data_of(js)
    check("A23 管理员按 employee_id=2 过滤 → 仅 9303", st == 200 and [str(x.get("id")) for x in d.get("items", [])] == ["9303"], d)
    st, js, _ = admin.request("GET", "/overtime-requests?month=2026-12&status=APPROVED&size=100")
    d = data_of(js)
    check("A23 status=APPROVED 过滤 → 9301/9302", st == 200 and sorted(str(x.get("id")) for x in d.get("items", [])) == ["9301", "9302"], d)
    st, js, _ = admin.request("GET", "/overtime-requests?month=2026-12&status=PENDING&size=100")
    d = data_of(js)
    check("A23 status=PENDING 过滤 → 仅 9303", st == 200 and [str(x.get("id")) for x in d.get("items", [])] == ["9303"], d)
    st, js, _ = admin.request("GET", "/overtime-requests?month=2026-11&size=100")
    d = data_of(js)
    check("A23 month=2026-11 → 0 条", st == 200 and d.get("total") == 0 and d.get("items") == [], d)
    st, js, _ = anon.request("GET", "/overtime-requests?month=2026-12")
    expect_err("A23 未登录列表 → 401 SESSION_EXPIRED", st, js, 401, "SESSION_EXPIRED")

    # 月报基线 & 不改日状态
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-12")
    rep = data_of(js)
    rows = {r.get("employee_no"): r for r in rep.get("rows", [])}
    tot = rep.get("totals", {})
    check(
        "A23 月报加班基线：E01 4/0.07，E02/E03 0，合计 4/0.07",
        st == 200 and (rows.get("E01", {}).get("overtime_minutes"), r2(rows.get("E01", {}).get("overtime_hours"))) == (4, 0.07)
        and (rows.get("E02", {}).get("overtime_minutes"), r2(rows.get("E02", {}).get("overtime_hours"))) == (0, 0.0)
        and (rows.get("E03", {}).get("overtime_minutes"), r2(rows.get("E03", {}).get("overtime_hours"))) == (0, 0.0)
        and (tot.get("overtime_minutes"), r2(tot.get("overtime_hours"))) == (4, 0.07),
        {"rows": rows, "totals": tot},
    )
    st, js, _ = admin.request("GET", "/attendance/day?date=2026-12-09&employee_id=1")
    dd = data_of(js)
    check("A23 加班不改日状态：E01 12/09 仍 NORMAL（有效卡 08:57/18:04）",
          st == 200 and dd.get("day_status") == "NORMAL" and dd.get("effective_in") == "08:57:00" and dd.get("effective_out") == "18:04:00", dd)

    # 提交错误（E03 / 空闲日期）
    def ot_body(date, start="18:00:00", end="19:00:00", reason="测试加班", extra=None, omit=None):
        b = {"work_date": date, "start_time": start, "end_time": end, "reason": reason}
        if omit:
            b.pop(omit, None)
        if extra:
            b.update(extra)
        return b

    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-26"), csrf=e03.csrf)
    expect_err("A23 非工作日 12/26 → 422 NOT_WORKDAY field=work_date", st, js, 422, "NOT_WORKDAY", field="work_date")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-29"), csrf=e03.csrf)
    expect_err("A23 未来 12/29 → 422 DATE_OUT_OF_RANGE field=work_date", st, js, 422, "DATE_OUT_OF_RANGE", field="work_date")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-25", start="17:59:59"), csrf=e03.csrf)
    expect_err("A23 start_time=17:59:59 → 422 INVALID_FIELD field=start_time", st, js, 422, "INVALID_FIELD", field="start_time")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-25", start="19:00:00", end="18:30:00"), csrf=e03.csrf)
    expect_err("A23 end<=start → 422 INVALID_FIELD field=end_time", st, js, 422, "INVALID_FIELD", field="end_time")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-25", reason="   "), csrf=e03.csrf)
    expect_err("A23 空白 reason → 422 INVALID_FIELD field=reason", st, js, 422, "INVALID_FIELD", field="reason")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-25", extra={"extra": "x"}), csrf=e03.csrf)
    expect_err("A23 未知字段 → 422 INVALID_FIELD field=extra", st, js, 422, "INVALID_FIELD", field="extra")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-25", omit="work_date"), csrf=e03.csrf)
    expect_err("A23 缺 work_date → 422 INVALID_FIELD field=work_date", st, js, 422, "INVALID_FIELD", field="work_date")
    # R7 校验顺序：日期窗口/在职先于日历；未来且缺日历应为 DATE_OUT_OF_RANGE（docs/06 A23 示例写 409，属文档不一致）
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2027-01-05"), csrf=e03.csrf)
    expect_err("A23 2027-01-05（未来且缺日历，按 R7 顺序）→ 422 DATE_OUT_OF_RANGE", st, js, 422, "DATE_OUT_OF_RANGE", field="work_date")
    # 纯缺日历：删除 12/26 日历行后提交
    sql("DELETE FROM work_calendar WHERE work_date='2026-12-26'")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-26"), csrf=e03.csrf)
    expect_err("A23 缺 12/26 日历 → 409 CALENDAR_INCOMPLETE missing_dates [2026-12-26]",
               st, js, 409, "CALENDAR_INCOMPLETE", extra={"missing_dates": ["2026-12-26"]})
    st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-12"}, csrf=admin.csrf)
    d = data_of(js)
    check("A23 恢复 12 月日历 created=1 kept=30", st == 200 and d.get("created") == 1 and d.get("kept") == 30, (st, js))

    # 提交/撤回/驳回/重提/批准 流程（E03 12/23）
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-23", reason="月末结账"), csrf=e03.csrf)
    a = data_of(js)
    id_a = a.get("id")
    check(
        "A23 E03 提交 12/23 18:00–19:00 → 201 PENDING（有效卡 08:57/18:02、核定 null）",
        st == 201 and a.get("status") == "PENDING" and a.get("employee_no") == "E03"
        and a.get("verification_status") is None and a.get("effective_in") == "08:57:00"
        and a.get("effective_out") == "18:02:00" and a.get("overtime_minutes") is None
        and a.get("work_date") == "2026-12-23" and a.get("start_time") == "18:00:00" and a.get("end_time") == "19:00:00",
        (st, js),
    )
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-23"), csrf=e03.csrf)
    expect_err("A23 同员工同日重复有效 → 409 REQUEST_CONFLICT conflict_dates [2026-12-23]",
               st, js, 409, "REQUEST_CONFLICT", extra={"conflict_dates": ["2026-12-23"]})
    st, js, _ = e01.request("POST", "/overtime-requests/%s/cancel" % id_a, None, csrf=e01.csrf)
    expect_err("A23 非本人撤回 → 404 NOT_FOUND", st, js, 404, "NOT_FOUND")
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-23", reason="x"), csrf="")
    expect_err("A23 缺 CSRF 提交 → 403 FORBIDDEN", st, js, 403, "FORBIDDEN")
    st, js, _ = e03.request("POST", "/overtime-requests/%s/cancel" % id_a, None, csrf=e03.csrf)
    d = data_of(js)
    check("A23 本人撤回 12/23 加班 → 200 CANCELLED（处理人=陈雨）",
          st == 200 and d.get("status") == "CANCELLED" and d.get("handler_name") == "陈雨"
          and d.get("handled_by") is not None and bool(d.get("handled_at")), (st, js))
    st, js, _ = e03.request("POST", "/overtime-requests/%s/cancel" % id_a, None, csrf=e03.csrf)
    expect_err("A23 重复撤回 → 409 ALREADY_HANDLED", st, js, 409, "ALREADY_HANDLED")

    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-23", reason="月末结账"), csrf=e03.csrf)
    b = data_of(js)
    id_b = b.get("id")
    check("A23 撤回后重提 → 201（新 id）", st == 201 and id_b and str(id_b) != str(id_a), (st, js))
    st, js, _ = e01.request("POST", "/overtime-requests/%s/review" % id_b, {"decision": "APPROVED"}, csrf=e01.csrf)
    expect_err("A23 职工审批 → 403 FORBIDDEN", st, js, 403, "FORBIDDEN")
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_b, {"decision": "REJECTED", "comment": "x"}, csrf="")
    expect_err("A23 管理员缺 CSRF 审批 → 403 FORBIDDEN", st, js, 403, "FORBIDDEN")
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_b, {"decision": "REJECTED"}, csrf=admin.csrf)
    expect_err("A23 驳回缺意见 → 422 INVALID_FIELD field=comment", st, js, 422, "INVALID_FIELD", field="comment")
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_b, {"decision": "REJECTED", "comment": "   "}, csrf=admin.csrf)
    expect_err("A23 驳回空白意见 → 422 INVALID_FIELD field=comment", st, js, 422, "INVALID_FIELD", field="comment")
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_b, {"decision": "REJECTED", "comment": "无有效下班卡备查"}, csrf=admin.csrf)
    d = data_of(js)
    check("A23 带意见驳回 → 200 REJECTED 且意见保留",
          st == 200 and d.get("status") == "REJECTED" and d.get("review_comment") == "无有效下班卡备查"
          and d.get("handler_name") == "admin" and d.get("verification_status") is None, (st, js))
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_b, {"decision": "APPROVED"}, csrf=admin.csrf)
    expect_err("A23 重复审批 → 409 ALREADY_HANDLED", st, js, 409, "ALREADY_HANDLED")

    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-23", reason="月末结账"), csrf=e03.csrf)
    c = data_of(js)
    id_c = c.get("id")
    check("A23 驳回后重提 → 201", st == 201 and id_c, (st, js))
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_c, {"decision": "APPROVED", "comment": "核定 2 分钟"}, csrf=admin.csrf)
    d = data_of(js)
    check(
        "A23 批准 E03 12/23 → VERIFIED，重合 2 分钟/0.03h",
        st == 200 and d.get("status") == "APPROVED" and d.get("verification_status") == "VERIFIED"
        and d.get("effective_in") == "08:57:00" and d.get("effective_out") == "18:02:00"
        and d.get("overtime_minutes") == 2 and r2(d.get("overtime_hours")) == 0.03
        and d.get("handler_name") == "admin" and d.get("review_comment") == "核定 2 分钟",
        (st, js),
    )
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_c, {"decision": "APPROVED"}, csrf=admin.csrf)
    expect_err("A23 重复批准已通过 → 409 ALREADY_HANDLED", st, js, 409, "ALREADY_HANDLED")
    st, js, _ = e03.request("POST", "/overtime-requests/%s/cancel" % id_c, None, csrf=e03.csrf)
    expect_err("A23 撤回已批准 → 409 ALREADY_HANDLED", st, js, 409, "ALREADY_HANDLED")

    # E03 12/24 有效 OUT=18:00，与 18:00–19:00 重合 0 分钟
    st, js, _ = e03.request("POST", "/overtime-requests", ot_body("2026-12-24", reason="复核单据"), csrf=e03.csrf)
    id_d = data_of(js).get("id")
    check("A23 E03 12/24 提交 → 201", st == 201 and id_d, (st, js))
    st, js, _ = admin.request("POST", "/overtime-requests/%s/review" % id_d, {"decision": "APPROVED"}, csrf=admin.csrf)
    d = data_of(js)
    check("A23 批准 12/24 → VERIFIED 0 分钟/0.00h",
          st == 200 and d.get("status") == "APPROVED" and d.get("verification_status") == "VERIFIED"
          and d.get("effective_in") == "08:58:00" and d.get("effective_out") == "18:00:00"
          and d.get("overtime_minutes") == 0 and r2(d.get("overtime_hours")) == 0.0, (st, js))

    # 批准后月报：E03 2/0.03，合计 6/0.10；日状态不变
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-12")
    rep = data_of(js)
    rows = {r.get("employee_no"): r for r in rep.get("rows", [])}
    tot = rep.get("totals", {})
    check(
        "A23 审批后月报：E03 2/0.03、合计 6/0.10，其余统计列不变",
        st == 200 and (rows.get("E03", {}).get("overtime_minutes"), r2(rows.get("E03", {}).get("overtime_hours"))) == (2, 0.03)
        and (tot.get("overtime_minutes"), r2(tot.get("overtime_hours"))) == (6, 0.10)
        and (rows.get("E01", {}).get("overtime_minutes"), rows.get("E02", {}).get("overtime_minutes")) == (4, 0)
        and (rows.get("E03", {}).get("work_days"), rows.get("E03", {}).get("absent_days"), rows.get("E03", {}).get("missing_days")) == (19, 0, 1)
        and (tot.get("work_days"), tot.get("absent_days"), tot.get("missing_days")) == (57, 3, 2),
        {"rows": rows, "totals": tot},
    )
    st, js, _ = admin.request("GET", "/attendance/day?date=2026-12-23&employee_id=3")
    dd = data_of(js)
    check("A23 加班不改 E03 12/23 日状态（仍 NORMAL）", st == 200 and dd.get("day_status") == "NORMAL", dd)

    # 待审/已批加班日期禁止改休息（12/23 有 E03 已批加班与 E02 待审加班）
    # 注：日历仅可调整“明天及以后”，故把测试时钟拨到 12/22 再改 12/23，避免先命中日期范围错误。
    clock("2026-12-22T10:00:00+08:00")
    admin1222 = Client("a23-admin-1222"); admin1222.login("admin", "Admin@12345")
    st, js, _ = admin1222.request("PATCH", "/calendar/2026-12-23", {"is_workday": False, "note": "测试冲突"}, csrf=admin1222.csrf)
    ok = expect_err("A23 已批/待审加班日期改休息 → 409 REQUEST_CONFLICT",
                    st, js, 409, "REQUEST_CONFLICT", extra={"conflict_dates": ["2026-12-23"]})
    if not ok and st == 200:
        admin1222.request("PATCH", "/calendar/2026-12-23", {"is_workday": True, "note": "恢复"}, csrf=admin1222.csrf)
    clock("2026-12-28T10:00:00+08:00")

    # 自动重核：批准 E01 9101（12/10 补 OUT 18:05）→ 9302 从 WAIT_VERIFY 变 VERIFIED 0/0.00
    st, js, _ = admin.request("POST", "/requests/9101/review", {"decision": "APPROVED", "comment": "核实补卡"}, csrf=admin.csrf)
    check("A23 批准 E01 9101 补下班 18:05", st == 200 and data_of(js).get("status") == "APPROVED", (st, js))
    st, js, _ = admin.request("GET", "/overtime-requests?month=2026-12&employee_id=1&size=100")
    d = data_of(js)
    o2 = next((x for x in d.get("items", []) if str(x.get("id")) == "9302"), {})
    check(
        "A23 批准 9101 后 9302 自动重核：VERIFIED、effective_out=18:05、0/0.00",
        st == 200 and o2.get("status") == "APPROVED" and o2.get("verification_status") == "VERIFIED"
        and o2.get("effective_in") == "08:58:00" and o2.get("effective_out") == "18:05:00"
        and o2.get("overtime_minutes") == 0 and r2(o2.get("overtime_hours")) == 0.0,
        o2,
    )
    st, js, _ = admin.request("GET", "/attendance/day?date=2026-12-10&employee_id=1")
    dd = data_of(js)
    check(
        "A23 12/10 日结果 MISSING→NORMAL（FIX 9101 生效）",
        st == 200 and dd.get("day_status") == "NORMAL" and dd.get("out_source") == "FIX"
        and dd.get("out_request_id") == "9101" and dd.get("effective_out") == "18:05:00",
        dd,
    )
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-12")
    rep = data_of(js)
    rows = {r.get("employee_no"): r for r in rep.get("rows", [])}
    tot = rep.get("totals", {})
    e1 = rows.get("E01", {})
    check(
        "A23 批准 9101 后月报：E01 缺卡 1→0、正常 12→13、完整 16→17/94.44，合计 92.73，加班仍 4/0.07",
        st == 200 and (e1.get("missing_days"), e1.get("normal_days"), e1.get("complete_days")) == (0, 13, 17)
        and r2(e1.get("complete_rate")) == 94.44 and e1.get("expected_days") == 18 and e1.get("leave_days") == 1
        and (e1.get("work_days"), e1.get("abnormal_days"), e1.get("absent_days")) == (19, 4, 1)
        and (tot.get("normal_days"), tot.get("missing_days"), tot.get("complete_days"), r2(tot.get("complete_rate"))) == (41, 1, 51, 92.73)
        and (tot.get("work_days"), tot.get("leave_days"), tot.get("abnormal_days"), tot.get("absent_days"), tot.get("expected_days")) == (57, 2, 10, 3, 55)
        and (e1.get("overtime_minutes"), r2(e1.get("overtime_hours"))) == (4, 0.07),
        {"e1": e1, "totals": tot},
    )

    # 当前不在职（6/13 E03 尚未入职）→ NOT_EMPLOYED（R7 顺序先于工作日）
    clock("2026-06-13T10:00:00+08:00")
    e03j = Client("a23-e03-june"); e03j.login("e03", "Emp@123456")
    st, js, _ = e03j.request("POST", "/overtime-requests", ot_body("2026-06-13"), csrf=e03j.csrf)
    expect_err("A23 当前不在职 E03 提交加班 → 422 NOT_EMPLOYED field=work_date", st, js, 422, "NOT_EMPLOYED", field="work_date")
    clock("2026-12-28T10:00:00+08:00")


# ============================================================ A22 多日假与假种
def a22_leave():
    global CURRENT_CASE
    CURRENT_CASE = "A22"
    print("\n=== A22 多日假与假种 ===")
    clock("2026-06-13T10:00:00+08:00")
    admin = Client("a22-admin"); admin.login("admin", "Admin@12345")
    e01 = Client("a22-e01"); e01.login("e01", "Emp@123456")
    e02 = Client("a22-e02"); e02.login("e02", "Emp@123456")
    e03 = Client("a22-e03"); e03.login("e03", "Emp@123456")

    def post_leave(c, leave_type, start, end, reason="测试请假", extra=None, omit=None):
        body = {"kind": "LEAVE", "reason": reason, "start_date": start, "end_date": end}
        if omit != "leave_type":
            body["leave_type"] = leave_type
        if extra:
            body.update(extra)
        return c.request("POST", "/requests", body, csrf=c.csrf)

    # 1) E01 多日病假 6/18–6/22（6/19–21 休息）
    st, js, _ = post_leave(e01, "SICK", "2026-06-18", "2026-06-22", "住院治疗")
    d = data_of(js)
    gid = d.get("id")
    gid_s = str(gid) if gid is not None else "NULL"
    check(
        "A22 E01 多日病假 6/18–6/22 → 201 完整 RequestRecord",
        st == 201 and gid is not None and str(d.get("id")) == str(d.get("group_id"))
        and d.get("work_date") == "2026-06-18" and d.get("end_date") == "2026-06-22"
        and d.get("work_dates") == ["2026-06-18", "2026-06-22"] and d.get("days") == 2
        and d.get("leave_type") == "SICK" and d.get("kind") == "LEAVE" and d.get("proposed_time") is None
        and d.get("status") == "PENDING" and d.get("employee_no") == "E01",
        (st, js),
    )
    row_agg = sql(
        "SELECT CONCAT(COUNT(*),'/',COUNT(DISTINCT group_id),'/',COALESCE(MIN(group_id),0),'/',COUNT(DISTINCT leave_type),'/',COUNT(DISTINCT submitted_at)) "
        "FROM attendance_request WHERE employee_id=1 AND work_date IN ('2026-06-18','2026-06-22') AND kind='LEAVE' AND status='PENDING'"
    )
    check("A22 数据库仅落 6/18、6/22 两行同组同假种同提交时间", row_agg == "2/1/%s/1/1" % gid_s, row_agg)
    check("A22 6/19–6/21 休息日不产生请假行",
          sql("SELECT COUNT(*) FROM attendance_request WHERE employee_id=1 AND work_date BETWEEN '2026-06-19' AND '2026-06-21'") == "0", "rows")

    st, js, _ = e01.request("GET", "/requests?month=2026-06&size=100")
    items = data_of(js).get("items", [])
    mine = [x for x in items if str(x.get("id")) == gid_s]
    check("A22 GET /requests 组仅出现一次且字段完整",
          st == 200 and len(mine) == 1 and mine[0].get("days") == 2
          and mine[0].get("work_dates") == ["2026-06-18", "2026-06-22"]
          and mine[0].get("leave_type") == "SICK" and mine[0].get("end_date") == "2026-06-22", mine)
    st, js, _ = e01.request("GET", "/requests?month=2026-07&size=100")
    items7 = data_of(js).get("items", [])
    check("A22 GET /requests?month=2026-07 不含该组", st == 200 and not any(str(x.get("id")) == gid_s for x in items7), items7)

    st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-18")
    dd = data_of(js)
    rs = [x for x in dd.get("requests", []) if str(x.get("id")) == gid_s]
    check("A22 6/18 日详情含完整组记录且仅一次",
          st == 200 and len(rs) == 1 and rs[0].get("days") == 2
          and rs[0].get("work_dates") == ["2026-06-18", "2026-06-22"] and rs[0].get("end_date") == "2026-06-22"
          and rs[0].get("leave_type") == "SICK", dd)
    st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-22")
    dd = data_of(js)
    rs = [x for x in dd.get("requests", []) if str(x.get("id")) == gid_s]
    check("A22 6/22 日详情含完整组记录且仅一次", st == 200 and len(rs) == 1 and rs[0].get("days") == 2, dd)
    st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-19")
    dd = data_of(js)
    check("A22 6/19 休息日不产生假行（REST、leave_type null）",
          st == 200 and dd.get("day_status") == "REST" and dd.get("leave_type") is None and not dd.get("requests"), dd)

    # 2) 冲突与字段错误（6/13）
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-22", "2026-06-23", "冲突验证")
    expect_err("A22 与待审组冲突 6/22–6/23 → 409 REQUEST_CONFLICT conflict_dates [2026-06-22]",
               st, js, 409, "REQUEST_CONFLICT", extra={"conflict_dates": ["2026-06-22"]})
    check("A22 冲突提交不新增行", sql("SELECT COUNT(*) FROM attendance_request WHERE employee_id=1 AND work_date IN ('2026-06-22','2026-06-23') AND status='PENDING'") == "1", "count")
    st, js, _ = post_leave(e01, "BAD", "2026-06-24", "2026-06-24")
    expect_err("A22 非法 leave_type → 422 INVALID_FIELD field=leave_type", st, js, 422, "INVALID_FIELD", field="leave_type")
    st, js, _ = post_leave(e01, None, "2026-06-24", "2026-06-24", omit="leave_type")
    expect_err("A22 缺 leave_type → 422 INVALID_FIELD field=leave_type", st, js, 422, "INVALID_FIELD", field="leave_type")
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-24", "2026-06-23")
    expect_err("A22 end<start → 422 INVALID_FIELD field=end_date", st, js, 422, "INVALID_FIELD", field="end_date")
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-13", "2026-07-14")
    expect_err("A22 自然日跨度 32 天 → 422 INVALID_FIELD field=end_date", st, js, 422, "INVALID_FIELD", field="end_date")
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-12", "2026-06-12")
    expect_err("A22 start_date 早于今天 → 422 DATE_OUT_OF_RANGE field=start_date", st, js, 422, "DATE_OUT_OF_RANGE", field="start_date")
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-24", "2026-06-24", extra={"work_date": "2026-06-24"})
    expect_err("A22 LEAVE 带 work_date → 422 INVALID_FIELD field=work_date", st, js, 422, "INVALID_FIELD", field="work_date")
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-24", "2026-06-24", extra={"proposed_time": "09:00:00"})
    expect_err("A22 LEAVE 带 proposed_time → 422 INVALID_FIELD field=proposed_time", st, js, 422, "INVALID_FIELD", field="proposed_time")
    st, js, _ = e02.request("POST", "/requests", {"kind": "FIX_IN", "work_date": "2026-06-24", "proposed_time": "09:00:00",
                                                  "reason": "测试", "leave_type": "PERSONAL"}, csrf=e02.csrf)
    expect_err("A22 FIX 带 leave_type → 422 INVALID_FIELD field=leave_type", st, js, 422, "INVALID_FIELD", field="leave_type")
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-19", "2026-06-21")
    expect_err("A22 6/19–6/21 全休息 → 422 NOT_WORKDAY field=start_date", st, js, 422, "NOT_WORKDAY", field="start_date")
    st, js, _ = post_leave(e01, "PERSONAL", "2026-06-29", "2026-07-03")
    expect_err("A22 跨到未初始化 7 月 → 409 CALENDAR_INCOMPLETE missing [7/1,7/2,7/3]",
               st, js, 409, "CALENDAR_INCOMPLETE",
               extra={"missing_dates": ["2026-07-01", "2026-07-02", "2026-07-03"]})
    st, js, _ = post_leave(e03, "PERSONAL", "2026-06-15", "2026-06-15")
    expect_err("A22 E03 尚未入职 6/15 → 422 NOT_EMPLOYED field=start_date", st, js, 422, "NOT_EMPLOYED", field="start_date")

    # 3) 原子性：E02 6/25–6/26，注入原始卡后整组批准冲突
    st, js, _ = post_leave(e02, "PERSONAL", "2026-06-25", "2026-06-26", "家中事务")
    a1 = data_of(js).get("id")
    check("A22 E02 6/25–6/26 → 201（2 个工作日）", st == 201 and a1 is not None and data_of(js).get("days") == 2, (st, js))
    sql("INSERT INTO punch (employee_id, work_date, direction, punched_at) VALUES (2,'2026-06-26','OUT','2026-06-26 18:00:00')")
    st, js, _ = admin.request("POST", "/requests/%s/review" % a1, {"decision": "APPROVED", "comment": "原子性验证"}, csrf=admin.csrf)
    expect_err("A22 批准遇原始卡冲突 → 409 REQUEST_CONFLICT conflict_dates [2026-06-26]",
               st, js, 409, "REQUEST_CONFLICT", extra={"conflict_dates": ["2026-06-26"]})
    if a1 is not None:
        check("A22 冲突后整组保持 PENDING（两行）",
              sql("SELECT CONCAT(COUNT(*),'/',COUNT(DISTINCT status),'/',MAX(status)) FROM attendance_request WHERE group_id=%s" % int(a1)) == "2/1/PENDING", "rows")
    sql("DELETE FROM punch WHERE employee_id=2 AND work_date='2026-06-26' AND direction='OUT'")
    st, js, _ = admin.request("POST", "/requests/%s/review" % a1, {"decision": "REJECTED", "comment": "材料不足"}, csrf=admin.csrf)
    d = data_of(js)
    check("A22 删除冲突卡后整组驳回 → 200 REJECTED", st == 200 and d.get("status") == "REJECTED" and str(d.get("id")) == str(a1), (st, js))
    if a1 is not None:
        check("A22 驳回后整组两行同状态同处理人",
              sql("SELECT CONCAT(COUNT(*),'/',COUNT(DISTINCT status),'/',COUNT(DISTINCT handled_by)) FROM attendance_request WHERE group_id=%s" % int(a1)) == "2/1/1", "rows")

    # 4) 待审多日假联动：6/18 打卡与 6/22 改休息
    clock("2026-06-18T10:00:00+08:00")
    st, js, _ = e01.request("POST", "/punches", {"direction": "IN"}, csrf=e01.csrf)
    expect_err("A22 待审多日假阻止 E01 6/18 打卡 → 409 REQUEST_CONFLICT", st, js, 409, "REQUEST_CONFLICT")
    admin618 = Client("a22-admin-0618"); admin618.login("admin", "Admin@12345")
    st, js, _ = admin618.request("PATCH", "/calendar/2026-06-22", {"is_workday": False, "note": "测试冲突"}, csrf=admin618.csrf)
    ok = expect_err("A22 待审多日假日期 6/22 禁止改休息 → 409 REQUEST_CONFLICT conflict_dates [2026-06-22]",
                    st, js, 409, "REQUEST_CONFLICT", extra={"conflict_dates": ["2026-06-22"]})
    if not ok and st == 200:
        admin618.request("PATCH", "/calendar/2026-06-22", {"is_workday": True, "note": "恢复"}, csrf=admin618.csrf)

    # 5) 6/23 整组批准与统计联动
    clock("2026-06-23T10:00:00+08:00")
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06&employee_id=1")
    before = (data_of(js).get("rows") or [{}])[0]
    st, js, _ = admin.request("POST", "/requests/%s/review" % gid_s, {"decision": "APPROVED", "comment": "同意多日病假"}, csrf=admin.csrf)
    d = data_of(js)
    check("A22 整组批准 → 200 APPROVED（逻辑记录完整）",
          st == 200 and d.get("status") == "APPROVED" and str(d.get("id")) == gid_s and d.get("days") == 2
          and d.get("work_dates") == ["2026-06-18", "2026-06-22"] and d.get("leave_type") == "SICK"
          and d.get("handler_name") == "admin" and bool(d.get("handled_at")) and d.get("review_comment") == "同意多日病假",
          (st, js))
    if gid is not None:
        check("A22 组内两行同处理人/时间/假种",
              sql("SELECT CONCAT(COUNT(*),'/',COUNT(DISTINCT status),'/',COUNT(DISTINCT handled_by),'/',COUNT(DISTINCT handled_at),'/',COUNT(DISTINCT leave_type)) FROM attendance_request WHERE group_id=%s" % int(gid)) == "2/1/1/1/1", "rows")
    st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-18")
    dd = data_of(js)
    rs = [x for x in dd.get("requests", []) if str(x.get("id")) == gid_s]
    check("A22 批准后 6/18 = LEAVE/SICK，leave_request_id=组 id，组仅一次",
          st == 200 and dd.get("day_status") == "LEAVE" and dd.get("leave_approved") is True
          and dd.get("leave_type") == "SICK" and str(dd.get("leave_request_id")) == gid_s
          and len(rs) == 1 and rs[0].get("days") == 2, dd)
    st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-22")
    dd = data_of(js)
    check("A22 批准后 6/22 = LEAVE/SICK",
          st == 200 and dd.get("day_status") == "LEAVE" and dd.get("leave_approved") is True and dd.get("leave_type") == "SICK", dd)
    st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-19")
    dd = data_of(js)
    check("A22 批准后 6/19 仍 REST、无假种", st == 200 and dd.get("day_status") == "REST" and dd.get("leave_type") is None, dd)
    st, js, _ = e01.request("GET", "/attendance/month?month=2026-06")
    days = {x.get("work_date"): x for x in data_of(js).get("days", [])}
    check("A22 6 月月网格假种：6/18、6/22 SICK；6/11 PERSONAL；休息日 null",
          st == 200 and days.get("2026-06-18", {}).get("leave_type") == "SICK"
          and days.get("2026-06-22", {}).get("leave_type") == "SICK"
          and days.get("2026-06-11", {}).get("leave_type") == "PERSONAL"
          and all(days.get(x, {}).get("leave_type") is None for x in ("2026-06-19", "2026-06-20", "2026-06-21")),
          {k: days.get(k, {}).get("leave_type") for k in ("2026-06-11", "2026-06-18", "2026-06-19", "2026-06-20", "2026-06-21", "2026-06-22")})
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06&employee_id=1")
    after = (data_of(js).get("rows") or [{}])[0]
    check("A22 批准后 6 月月报：leave+2、expected−2、absent−2，其余不变",
          st == 200 and bool(before) and bool(after)
          and after.get("leave_days") == (before.get("leave_days") or 0) + 2
          and after.get("expected_days") == (before.get("expected_days") or 0) - 2
          and after.get("absent_days") == (before.get("absent_days") or 0) - 2
          and all(after.get(k) == before.get(k) for k in ("work_days", "normal_days", "abnormal_days", "complete_days")),
          {"before": before, "after": after})
    st, js, _ = admin.request("POST", "/requests/%s/review" % gid_s, {"decision": "APPROVED"}, csrf=admin.csrf)
    expect_err("A22 重复审批 → 409 ALREADY_HANDLED", st, js, 409, "ALREADY_HANDLED")
    second = sql("SELECT id FROM attendance_request WHERE group_id=%s ORDER BY id LIMIT 1,1" % int(gid)) if gid is not None else ""
    if second:
        st, js, _ = admin.request("POST", "/requests/%s/review" % second, {"decision": "APPROVED"}, csrf=admin.csrf)
        expect_err("A22 组内第二行 id 审批 → 404 NOT_FOUND", st, js, 404, "NOT_FOUND")
        st, js, _ = e01.request("POST", "/requests/%s/cancel" % second, {}, csrf=e01.csrf)
        expect_err("A22 组内第二行 id 撤回 → 404 NOT_FOUND", st, js, 404, "NOT_FOUND")
    else:
        check("A22 组内第二行 id 审批 → 404 NOT_FOUND", False, "SQL 未取到第二行")
        check("A22 组内第二行 id 撤回 → 404 NOT_FOUND", False, "SQL 未取到第二行")

    # 6) E02 驳回/撤回/重提
    st, js, _ = post_leave(e02, "PERSONAL", "2026-06-23", "2026-06-24", "家事")
    r1 = data_of(js).get("id")
    check("A22 E02 6/23–6/24 → 201", st == 201 and r1 is not None and data_of(js).get("work_dates") == ["2026-06-23", "2026-06-24"] and data_of(js).get("leave_type") == "PERSONAL", (st, js))
    st, js, _ = post_leave(e02, "ANNUAL", "2026-06-25", "2026-06-26", "年假")
    r_annual = data_of(js).get("id")
    check("A22 E02 年假 6/25–6/26 → 201", st == 201 and r_annual is not None and data_of(js).get("leave_type") == "ANNUAL" and data_of(js).get("days") == 2, (st, js))
    st, js, _ = admin.request("POST", "/requests/%s/review" % r1, {"decision": "REJECTED"}, csrf=admin.csrf)
    expect_err("A22 驳回缺意见 → 422 INVALID_FIELD field=comment", st, js, 422, "INVALID_FIELD", field="comment")
    st, js, _ = admin.request("POST", "/requests/%s/review" % r1, {"decision": "REJECTED", "comment": "   "}, csrf=admin.csrf)
    expect_err("A22 驳回空白意见 → 422 INVALID_FIELD field=comment", st, js, 422, "INVALID_FIELD", field="comment")
    st, js, _ = admin.request("POST", "/requests/%s/review" % r1, {"decision": "REJECTED", "comment": "材料不足"}, csrf=admin.csrf)
    d = data_of(js)
    ok_rej = st == 200 and d.get("status") == "REJECTED" and str(d.get("id")) == str(r1) and d.get("days") == 2
    if r1 is not None:
        ok_rej = ok_rej and sql("SELECT CONCAT(COUNT(*),'/',COUNT(DISTINCT status),'/',COUNT(DISTINCT handled_by)) FROM attendance_request WHERE group_id=%s" % int(r1)) == "2/1/1"
    check("A22 整组驳回 → 200 REJECTED（两行同处理人）", ok_rej, (st, js))
    st, js, _ = admin.request("POST", "/requests/%s/review" % r1, {"decision": "REJECTED", "comment": "再次"}, csrf=admin.csrf)
    expect_err("A22 重复驳回 → 409 ALREADY_HANDLED", st, js, 409, "ALREADY_HANDLED")
    st, js, _ = e02.request("POST", "/requests/%s/cancel" % r_annual, {}, csrf=e02.csrf)
    d = data_of(js)
    check("A22 整组撤回 → 200 CANCELLED（处理人=周宁）",
          st == 200 and d.get("status") == "CANCELLED" and d.get("handler_name") == "周宁" and str(d.get("id")) == str(r_annual), (st, js))
    st, js, _ = e02.request("POST", "/requests/%s/cancel" % r_annual, {}, csrf=e02.csrf)
    expect_err("A22 重复撤回 → 409 ALREADY_HANDLED", st, js, 409, "ALREADY_HANDLED")
    st, js, _ = e01.request("POST", "/requests/%s/cancel" % r1, {}, csrf=e01.csrf)
    expect_err("A22 非本人撤回他人组 → 404 NOT_FOUND", st, js, 404, "NOT_FOUND")
    st, js, _ = post_leave(e02, "ANNUAL", "2026-06-25", "2026-06-26", "年假")
    r3 = data_of(js).get("id")
    check("A22 撤回后重提同日期 → 201", st == 201 and r3 is not None and str(r3) != str(r_annual), (st, js))
    st, js, _ = e02.request("POST", "/requests/%s/cancel" % r3, {}, csrf=e02.csrf)
    check("A22 重提后撤回 → 200 CANCELLED", st == 200 and data_of(js).get("status") == "CANCELLED", (st, js))

    # 7) seed/API 逻辑组与分页
    st, js, _ = admin.request("GET", "/requests?month=2026-12&employee_id=1&size=100")
    d = data_of(js)
    dec1 = {str(x.get("id")): x for x in d.get("items", [])}
    i9101 = dec1.get("9101", {})
    check("A22 seed 9101 补卡：leave_type 为 null、group_id=id、work_dates 单日",
          st == 200 and d.get("total") == 4 and i9101.get("kind") == "FIX_OUT" and i9101.get("leave_type") is None
          and str(i9101.get("group_id")) == "9101" and i9101.get("work_date") == "2026-12-10" and i9101.get("end_date") == "2026-12-10"
          and i9101.get("work_dates") == ["2026-12-10"] and i9101.get("days") == 1 and i9101.get("proposed_time") == "18:05:00",
          {"total": d.get("total"), "item": i9101})
    i9102 = dec1.get("9102", {})
    check("A22 seed 9102 单日假：PERSONAL、group_id=id、days=1",
          i9102.get("leave_type") == "PERSONAL" and i9102.get("group_id") == "9102" and i9102.get("work_dates") == ["2026-12-11"]
          and i9102.get("end_date") == "2026-12-11" and i9102.get("days") == 1 and i9102.get("proposed_time") is None, i9102)
    st, js, _ = admin.request("GET", "/requests?month=2026-12&employee_id=2&size=100")
    d = data_of(js)
    dec2 = {str(x.get("id")): x for x in d.get("items", [])}
    i9201 = dec2.get("9201", {})
    check("A22 seed 9201 多日年假：整组单条、3 个工作日",
          st == 200 and d.get("total") == 2 and i9201.get("group_id") == "9201" and i9201.get("leave_type") == "ANNUAL"
          and i9201.get("work_date") == "2026-12-29" and i9201.get("end_date") == "2026-12-31"
          and i9201.get("work_dates") == ["2026-12-29", "2026-12-30", "2026-12-31"] and i9201.get("days") == 3
          and i9201.get("status") == "PENDING" and i9201.get("reason") == "年底休假，陪同家人。",
          {"total": d.get("total"), "item": i9201})
    st, js, _ = admin.request("GET", "/requests?month=2026-12&employee_id=2&size=1")
    d = data_of(js)
    check("A22 分页按逻辑组计数（E02 12 月 size=1 → total=2、1 条）",
          st == 200 and d.get("total") == 2 and len(d.get("items", [])) == 1, d)
    st, js, _ = admin.request("GET", "/requests?month=2026-12&employee_id=3&size=100")
    d = data_of(js)
    dec3 = {str(x.get("id")): x for x in d.get("items", [])}
    i9106 = dec3.get("9106", {})
    check("A22 seed 9106 病假：SICK、group_id=9106、单日",
          st == 200 and d.get("total") == 2 and i9106.get("leave_type") == "SICK" and i9106.get("group_id") == "9106"
          and i9106.get("work_dates") == ["2026-12-16"] and i9106.get("end_date") == "2026-12-16" and i9106.get("days") == 1, i9106)

    # 8) 并发：两连接同时提交同一多日假（E02 6/29–6/30）
    c1 = Client("a22-conc1"); c1.login("e02", "Emp@123456")
    c2 = Client("a22-conc2"); c2.login("e02", "Emp@123456")
    results = []
    barrier = threading.Barrier(2)

    def worker(c):
        try:
            barrier.wait(timeout=30)
            st_, js_, _ = post_leave(c, "SICK", "2026-06-29", "2026-06-30", "并发测试")
            results.append((st_, (js_ or {}).get("code")))
        except Exception as exc:  # noqa: BLE001
            results.append((-1, str(exc)))

    ts = [threading.Thread(target=worker, args=(c,)) for c in (c1, c2)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(timeout=90)
    statuses = sorted(x[0] for x in results)
    check("A22 并发提交同一多日假：一个 201、一个 409 REQUEST_CONFLICT",
          statuses == [201, 409] and any(x[1] == "REQUEST_CONFLICT" for x in results if x[0] == 409), results)
    cg = sql("SELECT COALESCE(MAX(group_id),0) FROM attendance_request WHERE employee_id=2 AND work_date IN ('2026-06-29','2026-06-30') AND kind='LEAVE' AND status='PENDING'")
    cnt = sql("SELECT COUNT(*) FROM attendance_request WHERE employee_id=2 AND work_date IN ('2026-06-29','2026-06-30') AND kind='LEAVE' AND status='PENDING'")
    check("A22 并发后数据库仅落一组两行", cnt == "2" and cg not in ("", "0"), {"count": cnt, "group": cg})
    if cg not in ("", "0"):
        st, js, _ = e02.request("POST", "/requests/%s/cancel" % cg, {}, csrf=e02.csrf)
        check("A22 并发成功组整组撤回 → 200 CANCELLED", st == 200 and data_of(js).get("status") == "CANCELLED", (st, js))

    # 9) 跨月：12/30–1/4（先初始化 2027-01）
    clock("2026-12-28T10:00:00+08:00")
    st, js, _ = admin.request("POST", "/calendar/init", {"month": "2027-01"}, csrf=admin.csrf)
    d = data_of(js)
    check("A22 初始化 2027-01 日历 created=31 kept=0", st == 200 and d.get("created") == 31 and d.get("kept") == 0, (st, js))
    st, js, _ = post_leave(e03, "ANNUAL", "2026-12-30", "2027-01-04", "跨年休假")
    d = data_of(js)
    cm_id = d.get("id")
    check("A22 E03 跨月年假 12/30–1/4 → 201（3 个工作日）",
          st == 201 and cm_id is not None and d.get("work_dates") == ["2026-12-30", "2026-12-31", "2027-01-04"]
          and d.get("days") == 3 and d.get("work_date") == "2026-12-30" and d.get("end_date") == "2027-01-04"
          and d.get("leave_type") == "ANNUAL", (st, js))
    if cm_id is not None:
        check("A22 跨月组数据库仅 3 行且 1/1–1/3 不落行",
              sql("SELECT CONCAT(COUNT(*),'/',COUNT(DISTINCT group_id),'/',COALESCE(SUM(work_date IN ('2027-01-01','2027-01-02','2027-01-03')),0)) FROM attendance_request WHERE group_id=%s" % int(cm_id)) == "3/1/0", "rows")
    st, js, _ = admin.request("GET", "/requests?month=2026-12&employee_id=3&size=100")
    dec = [x for x in data_of(js).get("items", []) if str(x.get("id")) == str(cm_id)]
    st2, js2, _ = admin.request("GET", "/requests?month=2027-01&employee_id=3&size=100")
    jan = [x for x in data_of(js2).get("items", []) if str(x.get("id")) == str(cm_id)]
    check("A22 跨月组在 2026-12 与 2027-01 各出现一次且 work_dates 完整",
          st == 200 and st2 == 200 and len(dec) == 1 and len(jan) == 1
          and dec[0].get("work_dates") == ["2026-12-30", "2026-12-31", "2027-01-04"]
          and jan[0].get("work_dates") == dec[0].get("work_dates") and dec[0].get("days") == 3 and jan[0].get("days") == 3,
          {"dec": dec, "jan": jan})
    st, js, _ = post_leave(e03, "PERSONAL", "2026-12-28", "2026-12-29", "冲突")
    expect_err("A22 与 E03 12/28 原始卡冲突 → 409 REQUEST_CONFLICT conflict_dates [2026-12-28]",
               st, js, 409, "REQUEST_CONFLICT", extra={"conflict_dates": ["2026-12-28"]})
    st, js, _ = post_leave(e02, "SICK", "2026-12-30", "2026-12-30", "冲突")
    expect_err("A22 与 9201 待审组 12/30 冲突 → 409 REQUEST_CONFLICT conflict_dates [2026-12-30]",
               st, js, 409, "REQUEST_CONFLICT", extra={"conflict_dates": ["2026-12-30"]})

    clock("2027-01-05T10:00:00+08:00")
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-12&employee_id=3")
    dec_before = (data_of(js).get("rows") or [{}])[0]
    st2, js2, _ = admin.request("GET", "/reports/monthly?month=2027-01&employee_id=3")
    jan_before = (data_of(js2).get("rows") or [{}])[0]
    check("A22 跨月批准前 12 月 E03：W23/L1/N15/B2/M2/A4/D22/P17/77.27",
          st == 200 and (dec_before.get("work_days"), dec_before.get("leave_days"), dec_before.get("normal_days"),
                         dec_before.get("abnormal_days"), dec_before.get("missing_days"), dec_before.get("absent_days"),
                         dec_before.get("expected_days"), dec_before.get("complete_days"), r2(dec_before.get("complete_rate")))
          == (23, 1, 15, 2, 2, 3, 22, 17, 77.27), dec_before)
    check("A22 跨月批准前 1 月 E03：W1/L0/N0/B0/M0/A1/D1/P0/0.00",
          st2 == 200 and (jan_before.get("work_days"), jan_before.get("leave_days"), jan_before.get("normal_days"),
                          jan_before.get("abnormal_days"), jan_before.get("missing_days"), jan_before.get("absent_days"),
                          jan_before.get("expected_days"), jan_before.get("complete_days"), r2(jan_before.get("complete_rate")))
          == (1, 0, 0, 0, 0, 1, 1, 0, 0.0), jan_before)
    st, js, _ = admin.request("POST", "/requests/%s/review" % cm_id, {"decision": "APPROVED", "comment": "跨月年假"}, csrf=admin.csrf)
    d = data_of(js)
    check("A22 跨月组整组批准 → 200 APPROVED",
          st == 200 and d.get("status") == "APPROVED" and str(d.get("id")) == str(cm_id) and d.get("days") == 3
          and d.get("end_date") == "2027-01-04", (st, js))
    if cm_id is not None:
        check("A22 跨月组 3 行同组 APPROVED",
              sql("SELECT CONCAT(COUNT(*),'/',COUNT(DISTINCT status),'/',COUNT(DISTINCT handled_by)) FROM attendance_request WHERE group_id=%s" % int(cm_id)) == "3/1/1", "rows")
    st, js, _ = admin.request("GET", "/reports/monthly?month=2026-12&employee_id=3")
    dec_after = (data_of(js).get("rows") or [{}])[0]
    st2, js2, _ = admin.request("GET", "/reports/monthly?month=2027-01&employee_id=3")
    jan_after = (data_of(js2).get("rows") or [{}])[0]
    check("A22 跨月批准后 12 月 E03：W23/L3/N15/B2/M2/A2/D20/P17/85.00",
          st == 200 and (dec_after.get("work_days"), dec_after.get("leave_days"), dec_after.get("normal_days"),
                         dec_after.get("abnormal_days"), dec_after.get("missing_days"), dec_after.get("absent_days"),
                         dec_after.get("expected_days"), dec_after.get("complete_days"), r2(dec_after.get("complete_rate")))
          == (23, 3, 15, 2, 2, 1, 20, 17, 85.0), dec_after)
    check("A22 跨月批准后 1 月 E03：W1/L1/A0/D0/P0/rate null",
          st2 == 200 and (jan_after.get("work_days"), jan_after.get("leave_days"), jan_after.get("absent_days"),
                          jan_after.get("expected_days"), jan_after.get("complete_days"), r2(jan_after.get("complete_rate")))
          == (1, 1, 0, 0, 0, None), jan_after)
    st, js, _ = admin.request("GET", "/attendance/month?month=2027-01&employee_id=3")
    days = {x.get("work_date"): x for x in data_of(js).get("days", [])}
    check("A22 1 月月网格：1/1–1/3 REST/null，1/4 LEAVE/ANNUAL",
          st == 200 and all(days.get(x, {}).get("day_status") == "REST" and days.get(x, {}).get("leave_type") is None
                            for x in ("2027-01-01", "2027-01-02", "2027-01-03"))
          and days.get("2027-01-04", {}).get("day_status") == "LEAVE" and days.get("2027-01-04", {}).get("leave_type") == "ANNUAL",
          {k: (days.get(k, {}).get("day_status"), days.get(k, {}).get("leave_type")) for k in ("2027-01-01", "2027-01-04")})
    st, js, _ = admin.request("GET", "/attendance/month?month=2026-12&employee_id=3")
    days = {x.get("work_date"): x for x in data_of(js).get("days", [])}
    check("A22 12 月月网格：12/30、12/31 LEAVE/ANNUAL",
          st == 200 and days.get("2026-12-30", {}).get("leave_type") == "ANNUAL" and days.get("2026-12-31", {}).get("leave_type") == "ANNUAL"
          and days.get("2026-12-30", {}).get("day_status") == "LEAVE" and days.get("2026-12-31", {}).get("day_status") == "LEAVE",
          {k: (days.get(k, {}).get("day_status"), days.get(k, {}).get("leave_type")) for k in ("2026-12-30", "2026-12-31")})
    clock("2026-06-13T10:00:00+08:00")


# ============================================================ A26 密码
def a26_password():
    global CURRENT_CASE
    CURRENT_CASE = "A26"
    print("\n=== A26 修改/重置密码与临时密码 ===")
    clock("2026-06-13T10:00:00+08:00")
    admin = Client("a26-admin")
    st, js, _ = admin.login("admin", "Admin@12345")
    check("A26 管理员登录成功", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    anon = Client("a26-anon")

    # ---- 修改本人密码（e01）
    e01 = Client("a26-e01")
    st, js, _ = e01.login("e01", "Emp@123456")
    check("A26 e01 登录成功且 must_change_password=false", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    e01b = Client("a26-e01b")
    st, js, _ = e01b.login("e01", "Emp@123456")
    check("A26 e01 第二会话登录成功", st == 200, (st, js))

    st, js, _ = anon.request("POST", "/session/password", {"old_password": "x", "new_password": "Whatever@123"}, csrf=False)
    expect_err("A26 匿名改密 → 401 SESSION_EXPIRED", st, js, 401, "SESSION_EXPIRED")
    st, js, _ = e01.request("POST", "/session/password", {"old_password": "Emp@123456", "new_password": "NewEmp@2026!"}, csrf="")
    expect_err("A26 改密缺 CSRF → 403 FORBIDDEN", st, js, 403, "FORBIDDEN")
    st, js, _ = e01.request("POST", "/session/password", {"old_password": "Emp@123456", "new_password": "NewEmp@2026!", "extra": "x"}, csrf=e01.csrf)
    expect_err("A26 改密未知字段 → 422 INVALID_FIELD", st, js, 422, "INVALID_FIELD")
    st, js, _ = e01.request("POST", "/session/password", {"old_password": "Emp@123456"}, csrf=e01.csrf)
    expect_err("A26 改密缺 new_password → 422 INVALID_FIELD", st, js, 422, "INVALID_FIELD")
    st, js, _ = e01.request("POST", "/session/password", {"old_password": "WrongPass_1", "new_password": "NewEmp@2026!"}, csrf=e01.csrf)
    expect_err("A26 旧密码错误 → 422 INVALID_OLD_PASSWORD field=old_password", st, js, 422, "INVALID_OLD_PASSWORD", field="old_password")
    st, js, _ = e01.request("POST", "/session/password", {"old_password": "Emp@123456", "new_password": "Short_123"}, csrf=e01.csrf)
    expect_err("A26 新密码 9 位 → 422 INVALID_FIELD field=new_password", st, js, 422, "INVALID_FIELD", field="new_password")
    st, js, _ = e01.request("POST", "/session/password", {"old_password": "Emp@123456", "new_password": "Emp@123456"}, csrf=e01.csrf)
    expect_err("A26 新密码同旧 → 422 INVALID_FIELD field=new_password", st, js, 422, "INVALID_FIELD", field="new_password")
    st, js, _ = e01.request("POST", "/session/password", {"old_password": "Emp@123456", "new_password": "          "}, csrf=e01.csrf)
    expect_err("A26 新密码全空白 → 422 INVALID_FIELD field=new_password", st, js, 422, "INVALID_FIELD", field="new_password")
    st, js, _ = e01.request("GET", "/session")
    st2, js2, _ = e01b.request("GET", "/session")
    check("A26 改密失败不撤销任何会话", st == 200 and st2 == 200, (st, st2))

    st, js, hdrs = e01.request("POST", "/session/password", {"old_password": "Emp@123456", "new_password": "NewEmp@2026!"}, csrf=e01.csrf)
    sc = hget(hdrs, "Set-Cookie")
    check("A26 e01 改密成功：data=null、Set-Cookie 清除", st == 200 and js.get("data") is None and "Max-Age=0" in sc, (st, js, sc))
    st, js, _ = e01.request("GET", "/session")
    st2, js2, _ = e01b.request("GET", "/session")
    check("A26 改密后两个旧会话均 401 SESSION_EXPIRED", st == 401 and js.get("code") == "SESSION_EXPIRED" and st2 == 401 and js2.get("code") == "SESSION_EXPIRED", (st, st2))
    oldc = Client("a26-old"); st, js, _ = oldc.login("e01", "Emp@123456")
    expect_err("A26 旧密码登录 → 401 INVALID_CREDENTIALS", st, js, 401, "INVALID_CREDENTIALS")
    e01n = Client("a26-e01-new")
    st, js, _ = e01n.login("e01", "NewEmp@2026!")
    check("A26 新密码登录 → 200 must_change_password=false", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    st, js, _ = e01n.request("GET", "/session")
    check("A26 GET /session 返回 must_change_password=false", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    st, js, _ = e01n.request("GET", "/requests?month=2026-06&size=100")
    check("A26 新会话可访问受保护接口（GET /requests 200）", st == 200, (st, js))
    check("A26 改密成功后 DB 两标志=0,0", sql("SELECT CONCAT(must_change_password,',',temp_password_used) FROM account WHERE username='e01'") == "0,0", "flags")

    # ---- 管理员重置 e02（错误路径先测）
    e02 = Client("a26-e02-old"); st, js, _ = e02.login("e02", "Emp@123456")
    check("A26 建立 e02 旧会话", st == 200, (st, js))
    st, js, _ = admin.request("POST", "/employees/abc/password-reset", None, csrf=admin.csrf)
    expect_err("A26 重置 employee_id 非法 → 422 INVALID_FIELD field=employee_id", st, js, 422, "INVALID_FIELD", field="employee_id")
    st, js, _ = admin.request("POST", "/employees/99999/password-reset", None, csrf=admin.csrf)
    expect_err("A26 重置不存在职工 → 404 NOT_FOUND", st, js, 404, "NOT_FOUND")
    st, js, _ = e01n.request("POST", "/employees/2/password-reset", None, csrf=e01n.csrf)
    expect_err("A26 职工调用重置 → 403 FORBIDDEN", st, js, 403, "FORBIDDEN")
    st, js, _ = admin.request("POST", "/employees/2/password-reset", None, csrf="")
    expect_err("A26 管理员重置缺 CSRF → 403 FORBIDDEN", st, js, 403, "FORBIDDEN")
    st, js, _ = anon.request("POST", "/employees/2/password-reset", None, csrf=False)
    expect_err("A26 未登录重置 → 401 SESSION_EXPIRED", st, js, 401, "SESSION_EXPIRED")
    st, js, _ = admin.request("POST", "/employees/2/password-reset", {"reason": "x"}, csrf=admin.csrf)
    expect_err("A26 重置带非空请求体 → 422 INVALID_FIELD", st, js, 422, "INVALID_FIELD")

    st, js, hdrs = admin.request("POST", "/employees/2/password-reset", None, csrf=admin.csrf)
    d = data_of(js)
    tp1 = d.get("temporary_password")
    tp_ok = isinstance(tp1, str) and re.fullmatch(r"[A-Za-z0-9]{12}", tp1 or "") is not None \
        and any(c.isupper() for c in (tp1 or "")) and any(c.islower() for c in (tp1 or "")) and any(c.isdigit() for c in (tp1 or ""))
    check("A26 重置 e02 → 200 data 仅三字段，临时密码 12 位含大小写数字",
          st == 200 and set(d.keys()) == {"employee_id", "username", "temporary_password"} and str(d.get("employee_id")) == "2"
          and d.get("username") == "e02" and tp_ok, (st, js))
    check("A26 重置响应 Cache-Control: no-store", "no-store" in hget(hdrs, "Cache-Control").lower(), hget(hdrs, "Cache-Control"))
    st, js, _ = e02.request("GET", "/session")
    check("A26 重置后 e02 旧会话立即 401", st == 401 and js.get("code") == "SESSION_EXPIRED", (st, js))
    old2 = Client("a26-e02-oldpw"); st, js, _ = old2.login("e02", "Emp@123456")
    expect_err("A26 重置后旧密码登录 → 401 INVALID_CREDENTIALS", st, js, 401, "INVALID_CREDENTIALS")
    check("A26 重置后 DB e02 两标志=1,0", sql("SELECT CONCAT(must_change_password,',',temp_password_used) FROM account WHERE username='e02'") == "1,0", "flags")

    # 临时密码首次登录 → 受限会话
    e02t = Client("a26-e02-temp")
    st, js, _ = e02t.login("e02", tp1 or "")
    check("A26 临时密码登录 → 200 must_change_password=true", st == 200 and data_of(js).get("must_change_password") is True, (st, js))
    st, js, _ = e02t.request("GET", "/session")
    check("A26 受限会话 GET /session → 200 且 must_change_password=true", st == 200 and data_of(js).get("must_change_password") is True, (st, js))
    for ep in ("/attendance/month?month=2026-06", "/reports/monthly?month=2026-06", "/requests", "/overtime-requests",
               "/dashboard/summary", "/employees"):
        st, js, _ = e02t.request("GET", ep)
        expect_err("A26 受限会话 %s → 403 PASSWORD_CHANGE_REQUIRED" % ep.split("?")[0], st, js, 403, "PASSWORD_CHANGE_REQUIRED")
    st, js, _ = e02t.request("POST", "/requests", {"kind": "BOGUS"}, csrf=e02t.csrf)
    expect_err("A26 受限会话 POST /requests（字段非法亦先 403）→ PASSWORD_CHANGE_REQUIRED", st, js, 403, "PASSWORD_CHANGE_REQUIRED")
    st, js, _ = e02t.request("POST", "/session/password", {"old_password": "WrongTemp_1", "new_password": "Reset@2026!"}, csrf=e02t.csrf)
    expect_err("A26 受限会话改密旧密码错误 → 422 INVALID_OLD_PASSWORD", st, js, 422, "INVALID_OLD_PASSWORD", field="old_password")
    st, js, hdrs = e02t.request("POST", "/session/password", {"old_password": tp1 or "", "new_password": "Reset@2026!"}, csrf=e02t.csrf)
    sc = hget(hdrs, "Set-Cookie")
    check("A26 受限会话改密成功 → 200 data=null 且清 Cookie", st == 200 and js.get("data") is None and "Max-Age=0" in sc, (st, js, sc))
    oldt = Client("a26-e02-tempold"); st, js, _ = oldt.login("e02", tp1 or "")
    expect_err("A26 改密后临时密码再登录 → 401 INVALID_CREDENTIALS", st, js, 401, "INVALID_CREDENTIALS")
    e02n = Client("a26-e02-new"); st, js, _ = e02n.login("e02", "Reset@2026!")
    check("A26 新密码登录 e02 → 200 must_change_password=false", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    st, js, _ = e02n.request("GET", "/attendance/month?month=2026-06")
    check("A26 e02 新会话业务接口可用（GET /attendance/month 200）", st == 200, (st, js))
    check("A26 首次改密后 DB e02 两标志=0,0", sql("SELECT CONCAT(must_change_password,',',temp_password_used) FROM account WHERE username='e02'") == "0,0", "flags")

    # ---- 方案 A：一次性临时密码
    st, js, _ = admin.request("POST", "/employees/2/password-reset", None, csrf=admin.csrf)
    tp2 = data_of(js).get("temporary_password")
    check("A26 再次重置 e02 → 200 新临时密码", st == 200 and isinstance(tp2, str) and len(tp2) == 12 and tp2 != tp1, (st, js))
    e02t2 = Client("a26-e02-temp2"); st, js, _ = e02t2.login("e02", tp2 or "")
    check("A26 方案 A：新临时密码首次登录 200 受限", st == 200 and data_of(js).get("must_change_password") is True, (st, js))
    st, js, hdrs = e02t2.request("DELETE", "/session", csrf=e02t2.csrf)
    check("A26 方案 A：受限会话允许 DELETE /session（200 data=null 清 Cookie）",
          st == 200 and js.get("data") is None and "Max-Age=0" in hget(hdrs, "Set-Cookie"), (st, js, hget(hdrs, "Set-Cookie")))
    again = Client("a26-e02-temp2-again"); st, js, _ = again.login("e02", tp2 or "")
    expect_err("A26 方案 A：同一临时密码再次登录 → 401 INVALID_CREDENTIALS", st, js, 401, "INVALID_CREDENTIALS")
    check("A26 方案 A：未改密退出后 DB e02 两标志=1,1", sql("SELECT CONCAT(must_change_password,',',temp_password_used) FROM account WHERE username='e02'") == "1,1", "flags")
    st, js, _ = admin.request("POST", "/employees/2/password-reset", None, csrf=admin.csrf)
    tp3 = data_of(js).get("temporary_password")
    check("A26 方案 A：管理员再重置 → 200 新临时密码（重置两标志）", st == 200 and isinstance(tp3, str) and len(tp3) == 12 and tp3 not in (tp1, tp2), (st, js))
    e02t3 = Client("a26-e02-temp3"); st, js, _ = e02t3.login("e02", tp3 or "")
    check("A26 方案 A：重置后新临时密码可登录（受限）", st == 200 and data_of(js).get("must_change_password") is True, (st, js))
    st, js, _ = e02t3.request("GET", "/attendance/month?month=2026-06")
    expect_err("A26 方案 A：改密前业务接口仍 403 PASSWORD_CHANGE_REQUIRED", st, js, 403, "PASSWORD_CHANGE_REQUIRED")
    st, js, _ = e02t3.request("POST", "/session/password", {"old_password": tp3 or "", "new_password": "Reset@2026!"}, csrf=e02t3.csrf)
    check("A26 方案 A：用新临时密码改密成功", st == 200 and js.get("data") is None, (st, js))
    oldt3 = Client("a26-e02-temp3old"); st, js, _ = oldt3.login("e02", tp3 or "")
    expect_err("A26 方案 A：第三个临时密码已消耗 → 401 INVALID_CREDENTIALS", st, js, 401, "INVALID_CREDENTIALS")
    e02n3 = Client("a26-e02-new3"); st, js, _ = e02n3.login("e02", "Reset@2026!")
    check("A26 方案 A：改密后新密码登录 200", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    check("A26 方案 A 后 DB e02 两标志=0,0", sql("SELECT CONCAT(must_change_password,',',temp_password_used) FROM account WHERE username='e02'") == "0,0", "flags")

    # ---- 停用账号 e04
    st, js, hdrs = admin.request("POST", "/employees/4/password-reset", None, csrf=admin.csrf)
    d = data_of(js)
    tp4 = d.get("temporary_password")
    check("A26 停用 e04 可重置 → 200（仅三字段）",
          st == 200 and set(d.keys()) == {"employee_id", "username", "temporary_password"} and str(d.get("employee_id")) == "4"
          and d.get("username") == "e04" and isinstance(tp4, str) and re.fullmatch(r"[A-Za-z0-9]{12}", tp4 or "") is not None,
          (st, js))
    e04t = Client("a26-e04-temp"); st, js, _ = e04t.login("e04", tp4 or "")
    expect_err("A26 停用账号用临时密码登录仍 → 401 INVALID_CREDENTIALS", st, js, 401, "INVALID_CREDENTIALS")
    check("A26 e04 仍停用，两标志=1,0",
          sql("SELECT CONCAT(enabled,',',must_change_password,',',temp_password_used) FROM account WHERE username='e04'") == "0,1,0", "db")

    # ---- 管理员改本人密码（最后，避免影响前面会话）
    admin2 = Client("a26-admin2"); st, js, _ = admin2.login("admin", "Admin@12345")
    check("A26 建立管理员第二会话", st == 200, (st, js))
    st, js, hdrs = admin.request("POST", "/session/password", {"old_password": "Admin@12345", "new_password": "Admin@New2026!"}, csrf=admin.csrf)
    check("A26 管理员改本人密码 → 200 data=null 且清 Cookie", st == 200 and js.get("data") is None and "Max-Age=0" in hget(hdrs, "Set-Cookie"), (st, js, hget(hdrs, "Set-Cookie")))
    st, js, _ = admin.request("GET", "/session")
    st2, js2, _ = admin2.request("GET", "/session")
    check("A26 管理员改密后两个旧会话均 401", st == 401 and st2 == 401, (st, st2))
    olda = Client("a26-admin-old"); st, js, _ = olda.login("admin", "Admin@12345")
    expect_err("A26 管理员旧密码登录 → 401 INVALID_CREDENTIALS", st, js, 401, "INVALID_CREDENTIALS")
    admin_new = Client("a26-admin-new"); st, js, _ = admin_new.login("admin", "Admin@New2026!")
    check("A26 管理员新密码登录 → 200 must_change_password=false", st == 200 and data_of(js).get("must_change_password") is False, (st, js))
    st, js, _ = admin_new.request("GET", "/session")
    check("A26 管理员新会话 GET /session → 200 false", st == 200 and data_of(js).get("must_change_password") is False, (st, js))

    # ---- 不泄露/不落明文/不落库
    st, js, _ = admin_new.request("GET", "/employees?size=100")
    body = json.dumps(js, ensure_ascii=False)
    temps = [x for x in (tp1, tp2, tp3, tp4) if isinstance(x, str) and x]
    check("A26 GET /employees 不回显 temporary_password 或临时密码明文",
          st == 200 and "temporary_password" not in body and not any(t in body for t in temps), (st, body[:300]))
    leak = []
    for t in temps:
        if sql("SELECT COUNT(*) FROM account WHERE password_hash LIKE '%%%s%%'" % t) != "0":
            leak.append("temp-in-hash")
    for p in ("Emp@123456", "NewEmp@2026!", "Reset@2026!", "Admin@New2026!", "Admin@12345"):
        if sql("SELECT COUNT(*) FROM account WHERE password_hash LIKE '%%%s%%'" % p) != "0":
            leak.append("plain-in-hash:" + p)
    check("A26 数据库 password_hash 不保存临时密码/明文", not leak, leak)
    nod = Client("a26-nouser"); st, js, _ = nod.login("no_such_user", "Whatever@12345")
    expect_err("A26 不存在账号登录 → 401 INVALID_CREDENTIALS（不泄露存在性）", st, js, 401, "INVALID_CREDENTIALS")
    if ARGS.server_log and os.path.exists(ARGS.server_log):
        with open(ARGS.server_log, "r", errors="replace") as f:
            log_text = f.read()
        secrets = temps + ["NewEmp@2026!", "Reset@2026!", "Admin@New2026!"]
        leaked = [s for s in secrets if s in log_text]
        check("A26 服务端日志不含临时密码/新密码明文", not leaked, leaked)
    else:
        note("服务端日志泄露检查跳过（未提供 --server-log 或文件不存在）")
    check("A26 最终 DB 两标志：e01=0,0 e02=0,0 e04=1,0 admin=0,0",
          all(sql("SELECT CONCAT(must_change_password,',',temp_password_used) FROM account WHERE username='%s'" % u) == exp
              for u, exp in (("e01", "0,0"), ("e02", "0,0"), ("e04", "1,0"), ("admin", "0,0"))), "flags")
    note("管理员重置非职工账号 → 409 REQUEST_CONFLICT（防御性）未覆盖：DB ck_account_role_binding 使异常绑定无法构造；"
         "管理账号无 employee_id，重置路径必然 404/422。")


def main():
    if not CLOCK:
        print("[ERROR] 需要 --clock-file 以驱动测试时钟")
        sys.exit(2)
    a24_dashboard()
    a25_export()
    a23_overtime()
    a22_leave()
    a26_password()
    clock("2026-06-13T10:00:00+08:00")
    print("\n=== 汇总 ===")
    print("total=%d passed=%d failed=%d" % (TOTAL, PASSED, FAILED))
    if ARGS.out:
        out = os.path.abspath(ARGS.out)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, "w", encoding="utf-8") as f:
            json.dump({"total": TOTAL, "passed": PASSED, "failed": FAILED, "results": RESULTS},
                      f, ensure_ascii=False, indent=2)
        print("evidence: " + out)
    sys.exit(1 if FAILED else 0)


if __name__ == "__main__":
    main()
