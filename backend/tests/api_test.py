#!/usr/bin/env python3
"""后端 /api/v1 自测脚本（docs/06 A01–A18 的主要可自动化部分）。

前置：
  * 服务以 ATTENDANCE_ENV=test 启动，且 ATTENDANCE_TEST_NOW_FILE 指向可写时钟文件；
  * 目标库是刚执行过 `db/init.sh --reset --demo` 的演示库（脚本开头会做 preflight 检查）；
  * 可选：设置 ATTENDANCE_TEST_DB_ADMIN_PASSWORD（及 HOST/PORT）后，会通过 mysql
    客户端删除一个日历日期，用于验证“缺一天日历 → 409 → 补齐后可查”。

用法：
  ATTENDANCE_BASE_URL=http://127.0.0.1:18080 \
  ATTENDANCE_CLOCK_FILE=/tmp/att-test/clock \
  ATTENDANCE_TEST_DB_PORT=3308 \
  ATTENDANCE_TEST_DB_ADMIN_USER=att_admin \
  ATTENDANCE_TEST_DB_ADMIN_PASSWORD='...' \
  python3 backend/tests/api_test.py
"""
from __future__ import annotations

import http.client
import json
import os
import subprocess
import sys
import threading
import urllib.parse

BASE = os.environ.get("ATTENDANCE_BASE_URL", "http://127.0.0.1:18080")
CLOCK_FILE = os.environ.get("ATTENDANCE_CLOCK_FILE", "/tmp/att-test/clock")
DB_HOST = os.environ.get("ATTENDANCE_TEST_DB_HOST", "127.0.0.1")
DB_PORT = os.environ.get("ATTENDANCE_TEST_DB_PORT", "")
DB_NAME = os.environ.get("ATTENDANCE_TEST_DB_NAME", "attendance")
DB_USER = os.environ.get("ATTENDANCE_TEST_DB_ADMIN_USER", "att_admin")
DB_PASSWORD = os.environ.get("ATTENDANCE_TEST_DB_ADMIN_PASSWORD", "")
DB_AVAILABLE = bool(DB_PORT and DB_PASSWORD)

PASSED = 0
FAILED: list[str] = []
_UNSET = object()


def check(cond: bool, name: str, extra: object = None) -> None:
    global PASSED
    if cond:
        PASSED += 1
    else:
        FAILED.append(name)
        print(f"FAIL: {name}" + (f" | {extra}" if extra is not None else ""))


def eq(actual, expected, name: str) -> None:
    check(actual == expected, name, f"expected={expected!r} actual={actual!r}")


def clock(ts: str) -> None:
    with open(CLOCK_FILE, "w", encoding="utf-8") as f:
        f.write(ts + "\n")


def db_exec(sql: str) -> None:
    env = os.environ.copy()
    env["MYSQL_PWD"] = DB_PASSWORD
    subprocess.run(
        [
            "mysql",
            "--protocol=TCP",
            f"-h{DB_HOST}",
            f"-P{DB_PORT}",
            f"-u{DB_USER}",
            "-D",
            DB_NAME,
            "-e",
            sql,
        ],
        check=True,
        env=env,
        stdout=subprocess.DEVNULL,
    )


class Client:
    def __init__(self) -> None:
        self.cookie: str | None = None
        self.csrf = ""
        self.last_headers: dict[str, str] = {}

    def request(
        self,
        method: str,
        path: str,
        body=None,
        *,
        csrf=True,
        origin=_UNSET,
        raw_body=None,
    ):
        u = urllib.parse.urlsplit(BASE)
        conn = http.client.HTTPConnection(u.hostname, u.port or 80, timeout=60)
        headers = {"Host": u.netloc}
        o = BASE if origin is _UNSET else origin
        if o is not None:
            headers["Origin"] = o
        data = None
        if raw_body is not None:
            data = raw_body.encode() if isinstance(raw_body, str) else raw_body
            headers["Content-Type"] = "application/json"
        elif body is not None:
            data = json.dumps(body, ensure_ascii=False).encode()
            headers["Content-Type"] = "application/json"
        if self.cookie:
            headers["Cookie"] = f"attendance_session={self.cookie}"
        if csrf is True and self.csrf and method != "GET":
            headers["X-CSRF-Token"] = self.csrf
        elif isinstance(csrf, str):
            headers["X-CSRF-Token"] = csrf
        conn.request(method, path, body=data, headers=headers)
        resp = conn.getresponse()
        raw = resp.read()
        status = resp.status
        set_cookie = resp.getheader("Set-Cookie")
        self.last_headers = {k.lower(): v for k, v in resp.getheaders()}
        conn.close()
        if set_cookie and set_cookie.startswith("attendance_session="):
            value = set_cookie.split(";", 1)[0].split("=", 1)[1]
            self.cookie = None if (not value or "Max-Age=0" in set_cookie) else value
        try:
            parsed = json.loads(raw.decode()) if raw else None
        except Exception:
            parsed = {"_raw": raw.decode(errors="replace")}
        if (
            isinstance(parsed, dict)
            and isinstance(parsed.get("data"), dict)
            and "csrf_token" in parsed["data"]
        ):
            self.csrf = parsed["data"]["csrf_token"]
        return status, parsed

    def login(self, username: str, password: str, **kw):
        return self.request(
            "POST", "/api/v1/session", {"username": username, "password": password},
            csrf=False, **kw,
        )


def expect_ok(res, status: int, name: str) -> dict:
    st, j = res
    ok = st == status and isinstance(j, dict) and "data" in j and "as_of" in j
    check(ok, name, f"status={st} body={str(j)[:300]}")
    return j if ok else {"data": None, "as_of": ""}


def expect_err(res, status: int, code: str, name: str, *, field=_UNSET,
               missing_dates=_UNSET, conflict_dates=_UNSET):
    st, j = res
    ok = st == status and isinstance(j, dict) and j.get("code") == code
    if ok and field is not _UNSET:
        ok = j.get("field") == field
    if ok and missing_dates is not _UNSET:
        ok = j.get("missing_dates") == missing_dates
    if ok and conflict_dates is not _UNSET:
        ok = j.get("conflict_dates") == conflict_dates
    check(ok, name, f"status={st} body={str(j)[:300]}")


def login_client(username: str, password: str, name: str = "") -> Client:
    c = Client()
    res = c.login(username, password)
    expect_ok(res, 200, f"login {name or username}")
    return c


def month_days(client: Client, month: str, employee_id=None) -> tuple[int, dict, dict]:
    q = f"/api/v1/attendance/month?month={month}"
    if employee_id is not None:
        q += f"&employee_id={employee_id}"
    st, j = client.request("GET", q)
    days = {}
    if st == 200 and j and isinstance(j.get("data"), dict):
        days = {d["work_date"]: d for d in j["data"]["days"]}
    return st, j, days


def day_of(client: Client, date: str, employee_id=None) -> tuple[int, dict, dict]:
    q = f"/api/v1/attendance/day?date={date}"
    if employee_id is not None:
        q += f"&employee_id={employee_id}"
    st, j = client.request("GET", q)
    return st, j, (j.get("data") if isinstance(j, dict) and isinstance(j.get("data"), dict) else {})


def report(client: Client, query: str) -> tuple[int, dict]:
    st, j = client.request("GET", "/api/v1/reports/monthly?" + query)
    return st, j


def row_by_no(data: dict, employee_no: str) -> dict | None:
    for r in data.get("rows", []):
        if r.get("employee_no") == employee_no:
            return r
    return None


def preflight(admin: Client) -> bool:
    st, j = admin.request("GET", "/api/v1/employees?size=100")
    if st != 200 or j["data"]["total"] != 4:
        print("preflight 失败：目标库不是干净的演示库（employee 应为 4 人）。"
              "请先执行 db/init.sh --reset --demo 并重启服务。", file=sys.stderr)
        return False
    st, j = admin.request("GET", "/api/v1/requests?employee_id=1&month=2026-06&size=100")
    items = {r["id"]: r for r in (j["data"]["items"] if st == 200 else [])}
    ok = (
        st == 200
        and items.get("1", {}).get("kind") == "FIX_OUT"
        and items.get("1", {}).get("status") == "PENDING"
        and items.get("2", {}).get("kind") == "LEAVE"
        and items.get("2", {}).get("status") == "APPROVED"
    )
    if not ok:
        print("preflight 失败：演示申请应为 #1 FIX_OUT PENDING、#2 LEAVE APPROVED。"
              "请先重置演示库。", file=sys.stderr)
        return False
    st, j = admin.request("GET", "/api/v1/calendar?month=2026-06")
    if st != 200 or j["data"]["missing_dates"]:
        print("preflight 失败：2026-06 日历不完整。", file=sys.stderr)
        return False
    return True


def main() -> int:
    clock("2026-06-13T10:00:00+08:00")

    # ================= 阶段 0：入口、未登录、登录、同源/CSRF、角色 =================
    anon = Client()
    st, j = anon.request("GET", "/api/v1/session")
    expect_err((st, j), 401, "SESSION_EXPIRED", "GET /session 未登录 → 401 SESSION_EXPIRED")
    st, j = anon.request("GET", "/api/v1/nope")
    check(st == 404 and j.get("code") == "NOT_FOUND", "未知 API → JSON 404", (st, j))

    st, j = anon.request("GET", "/")
    check(st == 200 and "<!doctype html" in j.get("_raw", "").lower(), "GET / 返回前端 index.html", st)
    st, j = anon.request("GET", "/login")
    check(st == 200 and "<!doctype html" in j.get("_raw", "").lower(), "SPA 路由 /login 回退 index.html", st)

    # 登录同源与参数校验
    expect_err(Client().login("admin", "Admin@12345", origin=None), 403, "FORBIDDEN",
               "登录缺少 Origin → 403")
    expect_err(Client().login("admin", "Admin@12345", origin="http://evil.example"), 403, "FORBIDDEN",
               "登录跨源 Origin → 403")
    expect_err(Client().request("POST", "/api/v1/session", raw_body="{bad", csrf=False),
               400, "INVALID_FIELD", "登录非法 JSON → 400")
    expect_err(Client().login("admin", "wrong-password"), 401, "INVALID_CREDENTIALS",
               "错误口令 → 401 INVALID_CREDENTIALS")
    expect_err(Client().login("nobody", "whatever-123"), 401, "INVALID_CREDENTIALS",
               "不存在账号 → 401 INVALID_CREDENTIALS")
    expect_err(Client().login("e04", "Emp@123456"), 401, "INVALID_CREDENTIALS",
               "禁用账号 e04 登录 → 401 INVALID_CREDENTIALS")

    admin = login_client("admin", "Admin@12345")
    e01 = login_client("e01", "Emp@123456")
    e02 = login_client("e02", "Emp@123456")
    e03 = login_client("e03", "Emp@123456")

    st, j = e01.request("GET", "/api/v1/session")
    expect_ok((st, j), 200, "GET /session 已登录")
    check(j["data"]["employee_id"] == "1" and j["data"]["name"] == "林青"
          and j["data"]["department_id"] == "1" and j["data"]["role"] == "EMPLOYEE",
          "GET /session 职工身份字段", j)

    # 角色边界
    expect_err(e01.request("GET", "/api/v1/departments"), 403, "FORBIDDEN", "职工查部门 → 403")
    expect_ok(e01.request("GET", "/api/v1/calendar?month=2026-06"), 200, "职工可查工作日历")
    expect_err(admin.request("POST", "/api/v1/punches", {"direction": "IN"}), 403, "FORBIDDEN",
               "管理员打卡 → 403")
    expect_err(e01.request("GET", "/api/v1/attendance/month?month=2026-06&employee_id=1"),
               403, "FORBIDDEN", "职工传 employee_id → 403")
    expect_err(e01.request("GET", "/api/v1/reports/monthly?month=2026-06&department_id=1"),
               403, "FORBIDDEN", "职工月报传 department_id → 403")
    expect_err(e01.request("GET", "/api/v1/requests?employee_id=2"), 403, "FORBIDDEN",
               "职工查他人申请 → 403")
    expect_err(e02.request("POST", "/api/v1/requests/1/cancel", {}), 404, "NOT_FOUND",
               "撤回他人申请 → 404（不泄露存在性）")
    expect_err(e02.request("POST", "/api/v1/requests/1/review", {"decision": "APPROVED"}),
               403, "FORBIDDEN", "职工审批 → 403")
    expect_err(admin.request("POST", "/api/v1/requests", {"kind": "LEAVE", "leave_type": "PERSONAL",
                                                         "start_date": "2026-06-16",
                                                         "end_date": "2026-06-16",
                                                         "reason": "x"}), 403, "FORBIDDEN",
               "管理员提交申请 → 403")
    expect_err(admin.request("GET", "/api/v1/attendance/month?month=2026-06"),
               422, "INVALID_FIELD", "管理员月历缺少 employee_id → 422", field="employee_id")
    expect_err(admin.request("GET", "/api/v1/attendance/month?month=2026-06&employee_id=9999"),
               404, "NOT_FOUND", "管理员查询不存在职工 → 404")
    expect_err(admin.request("GET", "/api/v1/attendance/day?date=2026-06-10"),
               422, "INVALID_FIELD", "管理员日详情缺少 employee_id → 422", field="employee_id")

    # CSRF 与同源（写操作）
    expect_err(e01.request("POST", "/api/v1/requests", {"kind": "LEAVE", "leave_type": "PERSONAL",
                                                       "start_date": "2026-06-16",
                                                       "end_date": "2026-06-16",
                                                       "reason": "csrf test"}, csrf=False),
               403, "FORBIDDEN", "缺少 CSRF 头的写请求 → 403")
    expect_err(e01.request("POST", "/api/v1/requests", {"kind": "LEAVE", "leave_type": "PERSONAL",
                                                       "start_date": "2026-06-16",
                                                       "end_date": "2026-06-16",
                                                       "reason": "csrf test"}, csrf="bad-token"),
               403, "FORBIDDEN", "错误 CSRF 头 → 403")
    expect_err(e01.request("POST", "/api/v1/requests", {"kind": "LEAVE", "leave_type": "PERSONAL",
                                                       "start_date": "2026-06-16",
                                                       "end_date": "2026-06-16",
                                                       "reason": "origin test"},
                           origin="http://evil.example"),
               403, "FORBIDDEN", "跨源写请求 → 403")
    st, j = e01.request("GET", "/api/v1/requests?size=100")
    eq(len(j["data"]["items"]), 2, "CSRF/跨源失败未产生写入")

    # 退出后旧会话失效
    e_tmp = login_client("e03", "Emp@123456")
    old_cookie = e_tmp.cookie
    expect_ok(e_tmp.request("DELETE", "/api/v1/session", {}), 200, "退出登录")
    expect_err(e_tmp.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED", "退出后旧会话 → 401")
    e_tmp.cookie = old_cookie
    expect_err(e_tmp.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED", "重放旧 Cookie → 401")

    # ================= 阶段 1：基准月读取与 A15 =================
    st, j, days = month_days(e01, "2026-06")
    expect_ok((st, j), 200, "e01 查询 2026-06 月历")
    eq(len(j["data"]["days"]), 30, "月历返回整月 30 天")
    d08, d09, d10, d11, d12 = (days[d] for d in
                               ("2026-06-08", "2026-06-09", "2026-06-10", "2026-06-11", "2026-06-12"))
    eq(d08["day_status"], "NORMAL", "6/8 正常")
    eq((d08["late_minutes"], d08["early_minutes"]), (0, 0), "6/8 迟到/早退 0")
    eq(d09["day_status"], "ABNORMAL", "6/9 异常出勤")
    eq((d09["late_minutes"], d09["early_minutes"]), (5, 10), "6/9 迟到 5 / 早退 10")
    eq(d10["day_status"], "MISSING", "6/10 缺卡")
    eq((d10["raw_in"], d10["raw_out"], d10["effective_in"], d10["effective_out"]),
       ("08:55:00", None, "08:55:00", None), "6/10 原始/有效卡")
    eq((d10["in_source"], d10["missing_direction"], d10["pending_kinds"], d10["allowed_actions"]),
       ("RAW", "OUT", ["FIX_OUT"], []), "6/10 来源/缺向/待审/可操作项")
    eq((d10["late_minutes"], d10["early_minutes"]), (None, None), "6/10 单卡不计迟到早退分钟")
    eq((d11["day_status"], d11["leave_approved"], d11["leave_request_id"]),
       ("LEAVE", True, "2"), "6/11 已批准整日假")
    eq((d12["day_status"], d12["allowed_actions"]),
       ("ABSENT", ["APPLY_FIX_IN", "APPLY_FIX_OUT"]), "6/12 缺勤且可申请双向补卡")
    eq(days["2026-06-13"]["day_status"], "REST", "6/13 休息日")
    eq((days["2026-06-15"]["day_status"], days["2026-06-15"]["allowed_actions"]),
       ("FUTURE", ["APPLY_LEAVE"]), "6/15 未来工作日可申请整日假")
    eq(days["2026-06-07"]["day_status"], "OUTSIDE", "6/7 入职前不在职")

    st, j, dc10 = day_of(e01, "2026-06-10")
    expect_ok((st, j), 200, "e01 日详情 6/10")
    eq(len(dc10.get("requests", [])), 1, "6/10 日详情含 1 条申请")
    req10 = dc10["requests"][0]
    eq((req10["id"], req10["kind"], req10["status"], req10["proposed_time"]),
       ("1", "FIX_OUT", "PENDING", "18:01:00"), "6/10 待审补下班申请字段")
    eq((req10["employee_no"], req10["employee_name"], req10["department_name"]),
       ("E01", "林青", "运营部"), "申请记录含人员/部门")
    st, j, dc11 = day_of(e01, "2026-06-11")
    eq((dc11["requests"][0]["id"], dc11["requests"][0]["status"],
        dc11["requests"][0]["handler_name"], dc11["requests"][0]["review_comment"]),
       ("2", "APPROVED", "admin", "已确认，准假。"), "6/11 已批申请的审核信息")
    st, j, d_out = day_of(e01, "2026-06-07")
    eq((d_out["day_status"], d_out["requests"]), ("OUTSIDE", []), "入职前日详情 OUTSIDE 且无申请")
    st, j, d_rest = day_of(e01, "2026-06-13")
    eq(d_rest["day_status"], "REST", "日详情 6/13 休息日")
    st, j, d_fut = day_of(e01, "2026-06-15")
    eq((d_fut["day_status"], d_fut["allowed_actions"]), ("FUTURE", ["APPLY_LEAVE"]), "日详情 6/15 未来")

    # 月报基准（尚未批准补卡）
    st, j = admin.request("GET", "/api/v1/reports/monthly?month=2026-06")
    expect_ok((st, j), 200, "管理员 2026-06 月报")
    rep = j["data"]
    eq((rep["month"], rep["cutoff_date"]), ("2026-06", "2026-06-12"), "月报 month/cutoff_date")
    eq(len(rep["rows"]), 3, "月报只含 3 名有交集职工（E04 不进入 6 月）")
    r1, r2, r3 = (row_by_no(rep, x) for x in ("E01", "E02", "E03"))
    eq((r1["work_days"], r1["leave_days"], r1["normal_days"], r1["abnormal_days"],
        r1["missing_days"], r1["absent_days"], r1["expected_days"], r1["complete_days"],
        r1["complete_rate"]), (5, 1, 1, 1, 1, 1, 4, 2, 50.0), "E01 基准行（待审 50.00%）")
    eq((r1["late_days"], r1["early_days"], r1["late_minutes"], r1["early_minutes"]),
       (1, 1, 5, 10), "E01 迟到/早退天数与分钟")
    eq((r2["work_days"], r2["absent_days"], r2["expected_days"], r2["complete_days"],
        r2["complete_rate"]), (5, 5, 5, 0, 0.0), "E02 基准行（0.00%）")
    eq((r3["work_days"], r3["expected_days"], r3["complete_days"], r3["complete_rate"]),
       (0, 0, 0, None), "E03 基准行（零分母 → null）")
    t = rep["totals"]
    eq((t["work_days"], t["leave_days"], t["normal_days"], t["abnormal_days"],
        t["missing_days"], t["absent_days"], t["expected_days"], t["complete_days"],
        t["complete_rate"]), (10, 1, 1, 1, 1, 6, 9, 2, 22.22), "全体基准合计（22.22%）")
    eq((t["late_days"], t["early_days"], t["late_minutes"], t["early_minutes"]),
       (1, 1, 5, 10), "全体迟到/早退合计")
    eq(r1["work_days"] - r1["leave_days"], r1["expected_days"], "E01 守恒 D = W - L")
    eq(t["normal_days"] + t["abnormal_days"], t["complete_days"], "全体守恒 P = N + B")

    # 部门筛选、个人月报
    st, j = report(admin, "month=2026-06&department_id=2")
    eq([r["employee_no"] for r in j["data"]["rows"]], ["E03"], "部门筛选 研发部")
    eq((j["data"]["totals"]["work_days"], j["data"]["totals"]["complete_rate"]), (0, None),
       "研发部合计零分母 null")
    st, j = report(admin, "month=2026-06&department_id=1")
    eq([r["employee_no"] for r in j["data"]["rows"]], ["E01", "E02"], "部门筛选 运营部")
    st, j = report(admin, "month=2026-06&employee_id=1")
    eq([r["employee_no"] for r in j["data"]["rows"]], ["E01"], "管理员按月报 employee_id 过滤")
    st, j = report(e01, "month=2026-06")
    eq([r["employee_no"] for r in j["data"]["rows"]], ["E01"], "职工只看本人月报")
    eq(j["data"]["totals"]["complete_rate"], 50.0, "职工个人月报合计")
    expect_err(report(e01, "month=2026-06&employee_id=2"), 403, "FORBIDDEN", "职工月报传 employee_id → 403")
    st, j = report(admin, "month=2026-06&department_id=9999")
    eq((j["data"]["rows"], j["data"]["totals"]["work_days"], j["data"]["totals"]["complete_rate"]),
       ([], 0, None), "未知部门筛选为空")

    # 日历查询与缺日历
    st, j = admin.request("GET", "/api/v1/calendar?month=2026-06")
    expect_ok((st, j), 200, "GET /calendar 2026-06")
    eq((len(j["data"]["days"]), j["data"]["missing_dates"]), (30, []), "6 月日历完整")
    st, j = admin.request("GET", "/api/v1/calendar?month=2026-07")
    eq((len(j["data"]["days"]), len(j["data"]["missing_dates"])), (0, 31), "7 月日历未初始化（31 天缺失）")
    expect_err(month_days(e01, "2026-07")[:2], 409, "CALENDAR_INCOMPLETE", "月历缺日历 → 409")
    st, j, july_attempt = month_days(e01, "2026-07")
    check(st == 409 and len(j.get("missing_dates", [])) == 31 and "2026-07-01" in j["missing_dates"],
          "月历 409 带 missing_dates", j)
    expect_err(report(admin, "month=2026-07&employee_id=1"), 409, "CALENDAR_INCOMPLETE",
               "月报缺日历 → 409")
    st, j, may = month_days(e01, "2026-05")
    check(st == 200 and all(d["day_status"] == "OUTSIDE" for d in j["data"]["days"]),
          "入职前月份全部 OUTSIDE（不因缺日历报错）", st)

    # 申请列表
    st, j = e01.request("GET", "/api/v1/requests")
    items = j["data"]["items"]
    eq((len(items), items[0]["id"], items[1]["id"]), (2, "1", "2"), "我的申请默认最新在前")
    eq((j["data"]["total"], j["data"]["page"], j["data"]["size"]), (2, 1, 20), "申请列表分页字段")
    eq((items[0]["handler_name"], items[0]["review_comment"]), (None, None), "待审申请处理信息为空")
    st, j = e01.request("GET", "/api/v1/requests?status=APPROVED")
    eq([r["id"] for r in j["data"]["items"]], ["2"], "status 过滤")
    st, j = e01.request("GET", "/api/v1/requests?month=2026-06&kind=FIX_OUT")
    eq([r["id"] for r in j["data"]["items"]], ["1"], "month+kind 过滤")
    st, j = e01.request("GET", "/api/v1/requests?size=1&page=2")
    eq((len(j["data"]["items"]), j["data"]["items"][0]["id"], j["data"]["total"]), (1, "2", 2),
       "分页 page=2&size=1")
    st, j = admin.request("GET", "/api/v1/requests?employee_id=2")
    eq(j["data"]["total"], 0, "管理员按 employee_id 过滤申请")
    expect_err(admin.request("GET", "/api/v1/requests?size=101"), 422, "INVALID_FIELD",
               "size=101 → 422", field="size")
    expect_err(admin.request("GET", "/api/v1/requests?status=BAD"), 422, "INVALID_FIELD",
               "非法 status → 422", field="status")

    # 名册与部门
    st, j = admin.request("GET", "/api/v1/employees")
    eq((j["data"]["total"], len(j["data"]["items"]), j["data"]["page"], j["data"]["size"]),
       (4, 4, 1, 20), "名册分页")
    e04row = [r for r in j["data"]["items"] if r["employee_no"] == "E04"][0]
    eq((e04row["enabled"], e04row["last_work_date"], e04row["department_name"]),
       (False, "2026-05-31", "运营部"), "E04 停用/离职字段")
    st, j = admin.request("GET", "/api/v1/employees?keyword=e03")
    eq([r["employee_no"] for r in j["data"]["items"]], ["E03"], "keyword 不区分大小写")
    st, j = admin.request("GET", "/api/v1/employees?department_id=1&page=1&size=2")
    eq((j["data"]["total"], len(j["data"]["items"])), (3, 2), "部门筛选+分页")
    st, j = admin.request("GET", "/api/v1/employees?keyword=%25")
    check(st == 200 and j["data"]["total"] == 0, "keyword 通配符按字面处理", j)
    expect_err(admin.request("GET", "/api/v1/employees?bogus=1"), 422, "INVALID_FIELD",
               "未知查询参数 → 422", field="bogus")
    st, j = admin.request("GET", "/api/v1/departments")
    expect_ok((st, j), 200, "GET /departments")
    eq([d["name"] for d in j["data"]], ["运营部", "研发部", "综合办公室"], "部门列表")

    # A15：批准 E01 6/10 补下班卡
    st, j = admin.request("POST", "/api/v1/requests/1/review",
                          {"decision": "APPROVED", "comment": "同意补卡"})
    expect_ok((st, j), 200, "A15 批准补下班卡")
    eq((j["data"]["status"], j["data"]["handled_by"], j["data"]["handler_name"],
        j["data"]["review_comment"]), ("APPROVED", "1", "admin", "同意补卡"), "审批结果字段")
    st, j, dc10b = day_of(e01, "2026-06-10")
    eq((dc10b["day_status"], dc10b["raw_out"], dc10b["effective_out"], dc10b["out_source"],
        dc10b["out_request_id"], dc10b["late_minutes"], dc10b["early_minutes"],
        dc10b["pending_kinds"]),
       ("NORMAL", None, "18:01:00", "FIX", "1", 0, 0, []), "A15 原始 OUT 仍空、有效 OUT=18:01")
    check(any("已批准补卡" in x for x in dc10b["reasons"]), "A15 有效卡来源说明", dc10b["reasons"])
    st, j = report(admin, "month=2026-06")
    r1 = row_by_no(j["data"], "E01")
    eq((r1["normal_days"], r1["missing_days"], r1["complete_days"], r1["complete_rate"]),
       (2, 0, 3, 75.0), "A15 E01 批准后 75.00%")
    eq((j["data"]["totals"]["complete_days"], j["data"]["totals"]["complete_rate"]),
       (3, 33.33), "A15 全体批准后 33.33%")
    eq((j["data"]["totals"]["work_days"], j["data"]["totals"]["leave_days"],
        j["data"]["totals"]["missing_days"]), (10, 1, 0), "A15 全体合计守恒")
    expect_err(admin.request("POST", "/api/v1/requests/1/review",
                             {"decision": "APPROVED"}), 409, "ALREADY_HANDLED",
               "重复审批 → 409 ALREADY_HANDLED")
    expect_err(admin.request("POST", "/api/v1/requests/1/review",
                             {"decision": "REJECTED", "comment": "改驳回"}), 409, "ALREADY_HANDLED",
               "已批申请再驳回 → 409")
    expect_err(e01.request("POST", "/api/v1/requests/2/cancel", {}), 409, "ALREADY_HANDLED",
               "撤回已批准申请 → 409")

    # 参数校验
    expect_err(admin.request("GET", "/api/v1/calendar?month=2026-13"), 422, "INVALID_FIELD",
               "非法 month → 422", field="month")
    expect_err(e01.request("GET", "/api/v1/attendance/month?month=2026/06"), 422,
               "INVALID_FIELD", "非法 month 格式 → 422")
    expect_err(e01.request("GET", "/api/v1/attendance/day?date=2026-02-30"), 422,
               "INVALID_FIELD", "非法日期 → 422")

    # ================= 阶段 2：部门/职工建档、启停、A02 =================
    st, j = admin.request("POST", "/api/v1/departments", {"name": "测试部"})
    expect_ok((st, j), 201, "新建部门")
    dept_test_id = j["data"]["id"]
    expect_err(admin.request("POST", "/api/v1/departments", {"name": "测试部"}),
               409, "DUPLICATE_DEPARTMENT", "重复部门名 → 409")
    expect_err(admin.request("POST", "/api/v1/departments", {"name": "  "}),
               422, "INVALID_FIELD", "空白部门名 → 422", field="name")

    def create_employee(no, name, dept, hire, username, **extra):
        body = {"employee_no": no, "name": name, "department_id": dept,
                "hire_date": hire, "username": username, "password": "Test@123456"}
        body.update(extra)
        return admin.request("POST", "/api/v1/employees", body)

    # 新工号 + 重复用户名：两表均不新增
    expect_err(create_employee("T01", "测试一", "1", "2026-06-01", "e01"),
               409, "DUPLICATE_USERNAME", "A02 重复用户名 → 409", field="username")
    st, j = admin.request("GET", "/api/v1/employees?keyword=T01")
    eq(j["data"]["total"], 0, "A02 失败后无职工残留")
    # 合法重试
    st, j = create_employee("T01", "测试一", "1", "2026-06-01", "t01")
    expect_ok((st, j), 201, "A02 合法重试建档")
    t01_id = j["data"]["id"]
    st, j = create_employee("T01", "重复", "1", "2026-06-01", "t01b")
    expect_err((st, j), 409, "DUPLICATE_EMPLOYEE_NO", "重复工号 → 409", field="employee_no")
    st, j = admin.request("GET", "/api/v1/employees?keyword=t01b")
    eq(j["data"]["total"], 0, "重复工号失败后无账号残留")
    expect_err(create_employee("T02", "测试二", "2", "2026-07-01", "t02b", password="short"),
               422, "INVALID_FIELD", "密码过短 → 422", field="password")
    expect_err(create_employee("T02", "测试二", "9999", "2026-07-01", "t02b"),
               422, "INVALID_FIELD", "部门不存在 → 422", field="department_id")
    expect_err(create_employee("t02", "测试二", "2", "2026-07-01", "t02b", extra="x"),
               422, "INVALID_FIELD", "未知字段 → 422", field="extra")

    st, j = create_employee("t02", "测试二", "2", "2026-07-01", "t02")
    expect_ok((st, j), 201, "创建 T02（工号小写输入被规范化）")
    t02_id = j["data"]["id"]
    st, j = admin.request("GET", "/api/v1/employees?keyword=T02")
    eq(j["data"]["items"][0]["employee_no"], "T02", "工号存储为大写")
    st, j = create_employee("T03", "测试三", "2", "2026-07-01", "t03")
    t03_id = j["data"]["id"]
    st, j = create_employee("T04", "测试四", "1", "2026-07-10", "t04")
    t04_id = j["data"]["id"]
    st, j = create_employee("T05", "测试五", "1", "2026-08-01", "t05")
    t05_id = j["data"]["id"]
    st, j = create_employee("T06", "王'小明", "1", "2026-07-01", "t06")
    t06_id = j["data"]["id"]
    st, j = admin.request("GET", "/api/v1/employees?keyword=T06")
    eq(j["data"]["items"][0]["name"], "王'小明", "A18 姓名含单引号按原义保存")

    # PATCH last_work_date / enabled
    st, j = admin.request("PATCH", f"/api/v1/employees/{t04_id}",
                          {"last_work_date": "2026-07-20"})
    expect_ok((st, j), 200, "登记 T04 最后在职日")
    eq(j["data"]["last_work_date"], "2026-07-20", "PATCH 返回更新后名册行")
    expect_err(admin.request("PATCH", f"/api/v1/employees/{t04_id}",
                             {"last_work_date": "2026-07-21"}),
               422, "INVALID_FIELD", "已登记最后在职日不可修改")
    expect_err(admin.request("PATCH", f"/api/v1/employees/{t05_id}",
                             {"last_work_date": "2026-07-21"}),
               422, "INVALID_FIELD", "最后在职日早于入职日（T05 入职 8/1）")
    expect_err(admin.request("PATCH", f"/api/v1/employees/{t01_id}",
                             {"last_work_date": "2026-06-01"}),
               422, "INVALID_FIELD", "最后在职日早于今天")
    expect_err(admin.request("PATCH", f"/api/v1/employees/{t01_id}",
                             {"last_work_date": "2026-06-20", "enabled": True}),
               422, "INVALID_FIELD", "PATCH 同时传两个字段 → 422")

    # 禁用/启用与 A03（旧会话失效，重新启用不恢复）
    t01 = login_client("t01", "Test@123456")
    old_cookie = t01.cookie
    st, j = admin.request("PATCH", f"/api/v1/employees/{t01_id}", {"enabled": False})
    expect_ok((st, j), 200, "禁用 T01")
    eq(j["data"]["enabled"], False, "PATCH enabled=false 返回")
    expect_err(t01.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED", "禁用后旧会话 → 401")
    expect_err(Client().login("t01", "Test@123456"), 401, "INVALID_CREDENTIALS", "禁用后登录 → 401")
    st, j = admin.request("PATCH", f"/api/v1/employees/{t01_id}", {"enabled": True})
    expect_ok((st, j), 200, "重新启用 T01")
    t01.cookie = old_cookie
    expect_err(t01.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED", "重新启用不恢复旧会话")
    t01 = login_client("t01", "Test@123456")

    # 未来入职员工：今天不在职，禁止打卡/新申请
    t02 = login_client("t02", "Test@123456")
    expect_err(t02.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-07-02", "end_date": "2026-07-02",
                            "reason": "未入职测试"}),
               422, "NOT_EMPLOYED", "未入职职工提交申请 → 422 NOT_EMPLOYED", field="start_date")
    expect_err(t02.request("POST", "/api/v1/punches", {"direction": "IN"}),
               422, "NOT_EMPLOYED", "未入职职工打卡 → 422 NOT_EMPLOYED")

    # A18 申请理由含尖括号/单引号，原义保存
    special_reason = "<script>alert('x') & \"测试\"</script>"
    st, j = t01.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "PERSONAL",
                         "start_date": "2026-06-22", "end_date": "2026-06-22",
                         "reason": special_reason})
    expect_ok((st, j), 201, "A18 特殊字符申请提交")
    special_id = j["data"]["id"]
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={t01_id}&month=2026-06&kind=LEAVE&size=100")
    matched = [r for r in j["data"]["items"] if r["id"] == special_id]
    check(len(matched) == 1 and matched[0]["reason"] == special_reason,
          "A18 申请理由按原义保存", matched)
    expect_ok(t01.request("POST", f"/api/v1/requests/{special_id}/cancel", {}), 200,
              "A18 清理特殊字符申请")

    # ================= A22：多日假与假种（隔离使用 E01，6/18–6/22 跨休息日） =================
    st, j = admin.request("GET", "/api/v1/employees?keyword=E01")
    e01_id = j["data"]["items"][0]["id"]
    e01 = login_client("e01", "Emp@123456")
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={e01_id}&size=100")
    e01_initial_total = j["data"]["total"]
    eq(e01_initial_total, 2, "A22 隔离职工初始仅有 2 条种子申请")

    # 字段与区间校验
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "start_date": "2026-06-18",
                            "end_date": "2026-06-18", "reason": "缺假种"}),
               422, "INVALID_FIELD", "A22 缺 leave_type → 422", field="leave_type")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "X",
                            "start_date": "2026-06-18", "end_date": "2026-06-18",
                            "reason": "非法假种"}),
               422, "INVALID_FIELD", "A22 非法 leave_type → 422", field="leave_type")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-22", "end_date": "2026-06-18",
                            "reason": "倒序"}),
               422, "INVALID_FIELD", "A22 end_date<start_date → 422", field="end_date")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-18", "end_date": "2026-07-19",
                            "reason": "超 31 天"}),
               422, "INVALID_FIELD", "A22 超过 31 个自然日 → 422", field="end_date")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-18", "end_date": "2026-06-18",
                            "work_date": "2026-06-18", "reason": "旧请求体"}),
               422, "INVALID_FIELD", "A22 多日假带 work_date → 422", field="work_date")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "FIX_IN", "work_date": "2026-06-19",
                            "proposed_time": "09:00:00", "leave_type": "SICK",
                            "reason": "补卡带假种"}),
               422, "INVALID_FIELD", "A22 补卡带 leave_type → 422", field="leave_type")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-12", "end_date": "2026-06-12",
                            "reason": "追补"}),
               422, "DATE_OUT_OF_RANGE", "A22 过去日期请假 → 422", field="start_date")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-20", "end_date": "2026-06-21",
                            "reason": "全休息日"}),
               422, "NOT_WORKDAY", "A22 全休息日 → 422 NOT_WORKDAY", field="start_date")
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-07-18", "end_date": "2026-07-20",
                            "reason": "跨未初始化月份"}),
               409, "CALENDAR_INCOMPLETE", "A22 区间缺日历 → 409",
               missing_dates=["2026-07-18", "2026-07-19", "2026-07-20"])

    # 提交多日病假：6/19 端午、6/20–21 周末不计入
    st, j = e01.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "SICK",
                         "start_date": "2026-06-18", "end_date": "2026-06-22",
                         "reason": "A22 多日病假"})
    multi = expect_ok((st, j), 201, "A22 提交多日病假")
    logical_id = multi["data"]["id"]
    check(multi["data"]["id"] == multi["data"]["group_id"]
          and multi["data"]["work_date"] == "2026-06-18"
          and multi["data"]["end_date"] == "2026-06-22"
          and multi["data"]["work_dates"] == ["2026-06-18", "2026-06-22"]
          and multi["data"]["days"] == 2
          and multi["data"]["leave_type"] == "SICK"
          and multi["data"]["proposed_time"] is None
          and multi["data"]["status"] == "PENDING",
          "A22 多日假逻辑记录字段", multi["data"])

    # 组内非首行 id 不对外可见
    second_row_id = str(int(logical_id) + 1)
    expect_err(e01.request("POST", f"/api/v1/requests/{second_row_id}/cancel", {}),
               404, "NOT_FOUND", "A22 组内非首行 id 撤回 → 404")

    # 列表按逻辑组聚合并按工作日月份过滤
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={e01_id}&month=2026-06&size=100")
    items = j["data"]["items"]
    eq((j["data"]["total"], len(items), items[0]["id"], len(items[0]["work_dates"])),
       (e01_initial_total + 1, e01_initial_total + 1, logical_id, 2),
       "A22 列表按逻辑组计 1 条并含完整工作日")
    eq(items[0]["work_dates"], ["2026-06-18", "2026-06-22"], "A22 列表返回完整 work_dates")
    eq(len([r for r in items if r["id"] == logical_id]), 1, "A22 同组仅返回一条逻辑记录")
    fix_seed = next(r for r in items if r["id"] == "1")
    eq((fix_seed["group_id"], fix_seed["end_date"], fix_seed["work_dates"],
        fix_seed["days"], fix_seed["leave_type"], fix_seed["proposed_time"]),
       ("1", "2026-06-10", ["2026-06-10"], 1, None, "18:01:00"),
       "A22 补卡逻辑记录字段（group_id=自身、days=1、leave_type=null）")
    leave_seed = next(r for r in items if r["id"] == "2")
    eq((leave_seed["group_id"], leave_seed["end_date"], leave_seed["work_dates"],
        leave_seed["days"], leave_seed["leave_type"], leave_seed["proposed_time"]),
       ("2", "2026-06-11", ["2026-06-11"], 1, "PERSONAL", None),
       "A22 旧单日请假逻辑记录字段（假种 PERSONAL）")
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={e01_id}&month=2026-07")
    eq(j["data"]["total"], 0, "A22 只落在其他月份不返回整组")
    st, j = admin.request(
        "GET", f"/api/v1/requests?employee_id={e01_id}&status=PENDING&kind=LEAVE")
    eq([r["id"] for r in j["data"]["items"]], [logical_id], "A22 status+kind 过滤按组")
    st, j, d618_future = day_of(e01, "2026-06-18")
    eq((d618_future["day_status"], len(d618_future["requests"]),
        d618_future["requests"][0]["work_dates"], d618_future["requests"][0]["end_date"]),
       ("FUTURE", 1, ["2026-06-18", "2026-06-22"], "2026-06-22"), "A22 日详情显示完整多日范围")

    # 待审期间整日改休息、重复提交冲突
    expect_err(admin.request("PATCH", "/api/v1/calendar/2026-06-18",
                             {"is_workday": False, "note": "A22 冲突"}),
               409, "REQUEST_CONFLICT", "A22 待审多日假期间改休息 → 409",
               conflict_dates=["2026-06-18"])
    expect_err(e01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-22", "end_date": "2026-06-23",
                            "reason": "重叠冲突"}),
               409, "REQUEST_CONFLICT", "A22 重叠日期提交 → 409",
               conflict_dates=["2026-06-22"])
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={e01_id}&size=100")
    eq(j["data"]["total"], e01_initial_total + 1, "A22 冲突请求未落库")

    # 管理员整组批准
    st, j = admin.request("POST", f"/api/v1/requests/{logical_id}/review",
                          {"decision": "APPROVED", "comment": "同意多日假"})
    approved = expect_ok((st, j), 200, "A22 整组批准多日病假")
    eq((approved["data"]["status"], approved["data"]["handler_name"],
        len(approved["data"]["work_dates"]), approved["data"]["leave_type"]),
       ("APPROVED", "admin", 2, "SICK"), "A22 整组批准返回逻辑记录")
    # 未来已批假仍显示 FUTURE（仅 leave_approved=true）；日期结束后才成为 LEAVE 并带假种
    st, j, d618_future2 = day_of(e01, "2026-06-18")
    eq((d618_future2["day_status"], d618_future2["leave_approved"],
        d618_future2["leave_type"], d618_future2["leave_request_id"]),
       ("FUTURE", True, None, logical_id), "A22 未来已批假为 FUTURE 且 leave_approved=true")
    clock("2026-06-23T10:00:00+08:00")
    st, j, d618_leave = day_of(e01, "2026-06-18")
    eq((d618_leave["day_status"], d618_leave["leave_approved"],
        d618_leave["leave_type"], d618_leave["leave_request_id"]),
       ("LEAVE", True, "SICK", logical_id), "A22 日期结束后 6/18 为 LEAVE 并带假种")
    st, j, d622_leave = day_of(e01, "2026-06-22")
    eq((d622_leave["day_status"], d622_leave["leave_type"]),
       ("LEAVE", "SICK"), "A22 日期结束后 6/22 为 LEAVE 并带假种")
    for d in ("2026-06-19", "2026-06-20", "2026-06-21"):
        st, j, d_rest = day_of(e01, d)
        eq((d_rest["day_status"], d_rest["leave_type"]), ("REST", None),
           f"A22 {d} 保持 REST 且无假种")
    st, j, d622_leaves = day_of(e01, "2026-06-22")
    eq(d622_leaves["requests"][0]["status"], "APPROVED", "A22 6/22 日详情含整组已批申请")
    st, j, month_after = month_days(admin, "2026-06", e01_id)
    expect_ok((st, j), 200, "A22 管理员查询 6 月月历")
    eq((month_after["2026-06-18"]["day_status"], month_after["2026-06-18"]["leave_type"],
        month_after["2026-06-22"]["leave_type"], month_after["2026-06-19"]["leave_type"]),
       ("LEAVE", "SICK", "SICK", None), "A22 月历返回 leave_type（仅 LEAVE 日非空）")
    st, j = report(admin, f"month=2026-06&employee_id={e01_id}")
    r_e01 = j["data"]["rows"][0]
    eq((r_e01["work_days"], r_e01["leave_days"], r_e01["expected_days"],
        r_e01["complete_days"]),
       (10, 3, 7, 3), "A22 多日假两个工作日计入月报 L 与 D(减 2)，P 不变")
    clock("2026-06-13T10:00:00+08:00")
    expect_err(admin.request("POST", f"/api/v1/requests/{logical_id}/review",
                              {"decision": "APPROVED"}),
               409, "ALREADY_HANDLED", "A22 重复批准 → 409 ALREADY_HANDLED")
    expect_err(e01.request("POST", f"/api/v1/requests/{logical_id}/cancel", {}),
               409, "ALREADY_HANDLED", "A22 批准后撤回 → 409 ALREADY_HANDLED")
    expect_err(admin.request("POST", f"/api/v1/requests/{second_row_id}/review",
                              {"decision": "REJECTED", "comment": "x"}),
               404, "NOT_FOUND", "A22 组内非首行 id 审批 → 404")

    # 驳回必填意见，整组进入 REJECTED；驳回后可重提
    st, j = e01.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "ANNUAL",
                         "start_date": "2026-06-24", "end_date": "2026-06-26",
                         "reason": "A22 待驳回"})
    reject_id = expect_ok((st, j), 201, "A22 提交待驳回多日年假")["data"]["id"]
    expect_err(admin.request("POST", f"/api/v1/requests/{reject_id}/review",
                              {"decision": "REJECTED"}),
               422, "INVALID_FIELD", "A22 驳回缺意见 → 422", field="comment")
    st, j = admin.request("POST", f"/api/v1/requests/{reject_id}/review",
                          {"decision": "REJECTED", "comment": "材料不全"})
    rejected = expect_ok((st, j), 200, "A22 整组驳回多日年假")
    eq((rejected["data"]["status"], rejected["data"]["work_dates"],
        rejected["data"]["days"], rejected["data"]["review_comment"]),
       ("REJECTED", ["2026-06-24", "2026-06-25", "2026-06-26"], 3, "材料不全"),
       "A22 整组驳回记录")
    st, j = e01.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "PERSONAL",
                         "start_date": "2026-06-24", "end_date": "2026-06-26",
                         "reason": "A22 驳回后重提"})
    re_id = expect_ok((st, j), 201, "A22 驳回后重提成功")["data"]["id"]
    check(int(re_id) > int(reject_id), "A22 重提生成新逻辑申请", (reject_id, re_id))
    expect_err(e02.request("POST", f"/api/v1/requests/{re_id}/cancel", {}),
               404, "NOT_FOUND", "A22 撤回他人申请 → 404")
    st, j = e01.request("POST", f"/api/v1/requests/{re_id}/cancel", {})
    cancelled = expect_ok((st, j), 200, "A22 本人整组撤回")
    eq((cancelled["data"]["status"], cancelled["data"]["days"],
        cancelled["data"]["work_dates"]),
       ("CANCELLED", 3, ["2026-06-24", "2026-06-25", "2026-06-26"]), "A22 整组撤回记录")
    expect_err(e01.request("POST", f"/api/v1/requests/{re_id}/cancel", {}),
               409, "ALREADY_HANDLED", "A22 撤回已终态申请 → 409")
    st, j = e01.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "ANNUAL",
                         "start_date": "2026-06-24", "end_date": "2026-06-26",
                         "reason": "A22 撤回后重提"})
    recancel_id = expect_ok((st, j), 201, "A22 撤回后可重提")["data"]["id"]
    expect_ok(e01.request("POST", f"/api/v1/requests/{recancel_id}/cancel", {}), 200,
              "A22 清理重提申请")

    # 并发提交同一多日假只有一组落库
    e01_race_b = login_client("e01", "Emp@123456")
    barrier = threading.Barrier(2)
    race_results: dict[str, tuple] = {}

    def submit_multi(key, client):
        barrier.wait()
        race_results[key] = client.request(
            "POST", "/api/v1/requests",
            {"kind": "LEAVE", "leave_type": "ANNUAL",
             "start_date": "2026-06-29", "end_date": "2026-06-30",
             "reason": f"A22 并发 {key}"})

    th1 = threading.Thread(target=submit_multi, args=("a", e01))
    th2 = threading.Thread(target=submit_multi, args=("b", e01_race_b))
    th1.start(); th2.start(); th1.join(); th2.join()
    eq(sorted([race_results["a"][0], race_results["b"][0]]), [201, 409],
       "A22 并发提交同一多日假仅一组成功")
    winner_key = "a" if race_results["a"][0] == 201 else "b"
    loser = race_results["b" if winner_key == "a" else "a"]
    eq(loser[1].get("code"), "REQUEST_CONFLICT", "A22 并发失败方 REQUEST_CONFLICT")
    eq(loser[1].get("conflict_dates"), ["2026-06-29", "2026-06-30"],
       "A22 并发失败方冲突日期")
    winner_client = e01 if winner_key == "a" else e01_race_b
    race_id = race_results[winner_key][1]["data"]["id"]
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={e01_id}&month=2026-06&size=100")
    eq(len([r for r in j["data"]["items"] if r["work_dates"] == ["2026-06-29", "2026-06-30"]]),
       1, "A22 并发只落库一组逻辑记录")
    expect_ok(winner_client.request("POST", f"/api/v1/requests/{race_id}/cancel", {}), 200,
              "A22 清理并发成功申请")

    # 批准复核：待审多日假期间某工作日被改为休息，整组保持 PENDING
    if DB_AVAILABLE:
        st, j = e02.request("POST", "/api/v1/requests",
                            {"kind": "LEAVE", "leave_type": "ANNUAL",
                             "start_date": "2026-06-29", "end_date": "2026-06-30",
                             "reason": "A22 审批复核"})
        recheck_id = expect_ok((st, j), 201, "A22 提交待复核多日假")["data"]["id"]
        db_exec("UPDATE work_calendar SET is_workday = 0 WHERE work_date = '2026-06-30'")
        expect_err(admin.request("POST", f"/api/v1/requests/{recheck_id}/review",
                                 {"decision": "APPROVED"}),
                   409, "REQUEST_CONFLICT", "A22 批准复核发现工作日已改休息 → 409 整组不生效",
                   conflict_dates=["2026-06-30"])
        st, j = e02.request("GET", "/api/v1/requests?month=2026-06&status=PENDING")
        check(len(j["data"]["items"]) == 1 and j["data"]["items"][0]["id"] == recheck_id
              and j["data"]["items"][0]["status"] == "PENDING",
              "A22 批准复核失败后整组保持 PENDING", j["data"]["items"])
        db_exec("UPDATE work_calendar SET is_workday = 1 WHERE work_date = '2026-06-30'")
        expect_ok(admin.request("POST", f"/api/v1/requests/{recheck_id}/review",
                                {"decision": "REJECTED", "comment": "复核失败后驳回"}),
                  200, "A22 清理待复核申请")
    else:
        print("SKIP: 未配置 DB 管理口令，跳过 A22 批准复核用例")

    # ================= 阶段 3：日历初始化/调整/缺失 =================
    st, j = admin.request("POST", "/api/v1/calendar/init", {"month": "2026-07"})
    expect_ok((st, j), 200, "初始化 2026-07 日历")
    eq((j["data"]["created"], j["data"]["kept"]), (31, 0), "7 月新增 31 天")
    st, j = admin.request("POST", "/api/v1/calendar/init", {"month": "2026-07"})
    eq((j["data"]["created"], j["data"]["kept"]), (0, 31), "重复初始化只补缺（新增 0 保留 31）")
    st, j = admin.request("GET", "/api/v1/calendar?month=2026-07")
    eq((len(j["data"]["days"]), j["data"]["missing_dates"]), (31, []), "7 月日历已完整")
    st, j = admin.request("PATCH", "/api/v1/calendar/2026-07-04",
                          {"is_workday": True, "note": "调休上班"})
    expect_ok((st, j), 200, "调整 7/4 周六为工作日")
    eq((j["data"]["is_workday"], j["data"]["note"]), (True, "调休上班"), "日历调整返回")
    admin.request("POST", "/api/v1/calendar/init", {"month": "2026-07"})
    st, j = admin.request("GET", "/api/v1/calendar?month=2026-07")
    day704 = [d for d in j["data"]["days"] if d["work_date"] == "2026-07-04"][0]
    eq((day704["is_workday"], day704["note"]), (True, "调休上班"), "重复初始化不覆盖人工调整")
    expect_err(admin.request("PATCH", "/api/v1/calendar/2026-07-04",
                             {"is_workday": False}), 422, "INVALID_FIELD",
               "日历调整缺说明 → 422", field="note")
    expect_err(admin.request("PATCH", "/api/v1/calendar/2026-06-12",
                             {"is_workday": True, "note": "过去"}), 422, "DATE_OUT_OF_RANGE",
               "调整过去日期 → 422")
    expect_err(admin.request("PATCH", "/api/v1/calendar/2026-06-13",
                             {"is_workday": True, "note": "今天"}), 422, "DATE_OUT_OF_RANGE",
               "调整今天 → 422")
    expect_err(admin.request("PATCH", "/api/v1/calendar/2026-08-01",
                             {"is_workday": False, "note": "未初始化"}), 409, "CALENDAR_INCOMPLETE",
               "调整未初始化日期 → 409 CALENDAR_INCOMPLETE")
    expect_err(e01.request("POST", "/api/v1/calendar/init", {"month": "2026-08"}),
               403, "FORBIDDEN", "职工初始化日历 → 403")

    # 初始化历史月（只影响 5 月月报，不动 6 月）
    st, j = admin.request("POST", "/api/v1/calendar/init", {"month": "2026-05"})
    expect_ok((st, j), 200, "补历史月 2026-05 日历")
    st, j = report(admin, "month=2026-05")
    expect_ok((st, j), 200, "2026-05 月报（含已离职停用 E04）")
    eq([r["employee_no"] for r in j["data"]["rows"]], ["E04"], "5 月仅 E04 有在职交集")
    may_e04 = j["data"]["rows"][0]
    check(may_e04["work_days"] > 0 and may_e04["absent_days"] == may_e04["work_days"]
          and may_e04["complete_rate"] == 0.0, "停用离职职工历史应到保留", may_e04)

    # 缺一天：初始化 9 月后删除 2026-09-15
    if DB_AVAILABLE:
        admin.request("POST", "/api/v1/calendar/init", {"month": "2026-09"})
        db_exec("DELETE FROM work_calendar WHERE work_date = '2026-09-15'")
        st, j = admin.request("GET", "/api/v1/calendar?month=2026-09")
        eq(j["data"]["missing_dates"], ["2026-09-15"], "A04 缺一天日历被列出")
        expect_err(day_of(admin, "2026-09-15", employee_id=1)[:2], 409, "CALENDAR_INCOMPLETE",
                   "A04 缺日历日详情 → 409", missing_dates=["2026-09-15"])
        expect_err(report(admin, "month=2026-09&employee_id=1"), 409, "CALENDAR_INCOMPLETE",
                   "A04 缺一天月报 → 409", missing_dates=["2026-09-15"])
        st, j = admin.request("POST", "/api/v1/calendar/init", {"month": "2026-09"})
        eq((j["data"]["created"], j["data"]["kept"]), (1, 29), "补齐缺的 1 天")
        st, j, d915 = day_of(admin, "2026-09-15", employee_id=1)
        expect_ok((st, j), 200, "补齐后日详情可查")
        eq(d915["day_status"], "FUTURE", "补齐后 9/15 为未来工作日")
        st, j = report(admin, "month=2026-09&employee_id=1")
        expect_ok((st, j), 200, "补齐后月报可查")
        eq((j["data"]["cutoff_date"], j["data"]["totals"]["work_days"]), (None, 0),
           "未来月月报 cutoff null、无统计")
    else:
        print("SKIP: 未配置 ATTENDANCE_TEST_DB_PORT/ADMIN_PASSWORD，跳过缺一天日历用例")

    # ================= 阶段 4：6/15–6/17 打卡、申请、审批、并发 =================
    clock("2026-06-15T09:05:00+08:00")
    t01 = login_client("t01", "Test@123456")
    st, j = t01.request("POST", "/api/v1/punches", {"direction": "IN"})
    expect_ok((st, j), 201, "6/15 T01 打上班卡")
    eq((j["data"]["direction"], j["data"]["punched_at"]), ("IN", "2026-06-15T09:05:00+08:00"),
       "打卡返回方向/服务器时间")
    d = j["data"]["day"]
    eq((d["day_status"], d["raw_in"], d["effective_in"], d["late_minutes"], d["allowed_actions"]),
       ("TODAY", "09:05:00", "09:05:00", None, []), "打卡后当日详情（单卡不计迟到分钟）")
    check(any("预计迟到 5 分钟" in x for x in d["reasons"]), "当日预计迟到提示", d["reasons"])
    expect_err(t01.request("POST", "/api/v1/punches", {"direction": "IN"}),
               409, "DUPLICATE_PUNCH", "重复点击 IN → 409 DUPLICATE_PUNCH")
    expect_err(t01.request("POST", "/api/v1/punches", {"direction": "OUT"}),
               422, "INVALID_TIME_ORDER", "同一秒打 OUT → 422 INVALID_TIME_ORDER")
    expect_err(t01.request("POST", "/api/v1/punches",
                           {"direction": "OUT", "punched_at": "2026-06-15T18:00:00+08:00"}),
               422, "INVALID_FIELD", "打卡伪造时间字段 → 422", field="punched_at")
    clock("2026-06-15T18:00:00+08:00")
    st, j = t01.request("POST", "/api/v1/punches", {"direction": "OUT"})
    expect_ok((st, j), 201, "6/15 T01 打下班卡")
    eq((j["data"]["day"]["day_status"], j["data"]["day"]["late_minutes"],
        j["data"]["day"]["early_minutes"]), ("TODAY", 5, 0), "双卡后 TODAY 迟到 5 分钟")
    expect_err(t01.request("POST", "/api/v1/punches", {"direction": "OUT"}),
               409, "DUPLICATE_PUNCH", "重复点击 OUT → 409 DUPLICATE_PUNCH")

    clock("2026-06-16T09:00:00+08:00")
    st, j, d615 = day_of(t01, "2026-06-15")
    eq((d615["day_status"], d615["late_minutes"], d615["early_minutes"], d615["allowed_actions"]),
       ("ABNORMAL", 5, 0, []), "次日 6/15 结算为异常出勤")
    # A07：先打 OUT，不能再打 IN
    st, j = e02.request("POST", "/api/v1/punches", {"direction": "OUT"})
    expect_ok((st, j), 201, "A07 E02 先打下班卡")
    eq(j["data"]["day"]["raw_out"], "09:00:00", "A07 OUT 保留")
    expect_err(e02.request("POST", "/api/v1/punches", {"direction": "IN"}),
               409, "REQUEST_CONFLICT", "A07 已有 OUT 再打 IN → 409")
    clock("2026-06-17T09:00:00+08:00")
    st, j, d616 = day_of(e02, "2026-06-16")
    eq((d616["day_status"], d616["missing_direction"], d616["allowed_actions"]),
       ("MISSING", "IN", ["APPLY_FIX_IN"]), "A07 次日显示缺上班卡")

    # A10：今日请假待审阻止打卡，撤回后可打；已有卡不能再请假
    clock("2026-06-17T10:00:00+08:00")
    t01 = login_client("t01", "Test@123456")
    st, j = t01.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "PERSONAL",
                         "start_date": "2026-06-17", "end_date": "2026-06-17",
                         "reason": "今日请假"})
    expect_ok((st, j), 201, "A10 今日整日假提交")
    leave_today_id = j["data"]["id"]
    expect_err(t01.request("POST", "/api/v1/punches", {"direction": "IN"}),
               409, "REQUEST_CONFLICT", "A10 待审请假阻止打卡")
    st, j, d617p = day_of(t01, "2026-06-17")
    eq((d617p["pending_kinds"], d617p["allowed_actions"], d617p["day_status"]),
       (["LEAVE"], [], "TODAY"), "A10 今日待审请假提示")
    expect_ok(t01.request("POST", f"/api/v1/requests/{leave_today_id}/cancel", {}), 200,
              "A10 撤回待审请假")
    st, j, d617c = day_of(t01, "2026-06-17")
    eq(d617c["allowed_actions"], ["PUNCH_IN", "PUNCH_OUT", "APPLY_LEAVE"], "A10 撤回后恢复打卡/请假")
    expect_ok(t01.request("POST", "/api/v1/punches", {"direction": "IN"}), 201, "A10 撤回后打卡")
    expect_err(t01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-17", "end_date": "2026-06-17",
                            "reason": "已有卡再请假"}),
               409, "REQUEST_CONFLICT", "A10 已有原始卡再请假 → 409")
    expect_err(t01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-16", "end_date": "2026-06-16",
                            "reason": "追补过去"}),
               422, "DATE_OUT_OF_RANGE", "A10 过去日期请假 → 422", field="start_date")
    expect_err(t01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-18", "end_date": "2026-06-18",
                            "proposed_time": "10:00:00", "reason": "整日假带时间"}),
               422, "INVALID_FIELD", "整日假填写补卡时间 → 422", field="proposed_time")
    expect_err(t01.request("POST", "/api/v1/requests",
                           {"work_date": "2026-06-16", "kind": "FIX_OUT", "reason": "补卡缺时间"}),
               422, "INVALID_FIELD", "补卡缺 proposed_time → 422", field="proposed_time")
    expect_err(t01.request("POST", "/api/v1/requests",
                           {"kind": "LEAVE", "leave_type": "PERSONAL",
                            "start_date": "2026-06-20", "end_date": "2026-06-20",
                            "reason": "休息日请假"}),
               422, "NOT_WORKDAY", "休息日申请整日假 → 422 NOT_WORKDAY", field="start_date")

    # A12：同向重复、驳回意见、驳回后重提、已有原始卡方向不能补
    st, j = t01.request("POST", "/api/v1/requests",
                        {"work_date": "2026-06-16", "kind": "FIX_IN", "proposed_time": "09:00:00",
                         "reason": "忘记打上班卡"})
    expect_ok((st, j), 201, "A12 提交 FIX_IN")
    fix_pending_id = j["data"]["id"]
    expect_err(t01.request("POST", "/api/v1/requests",
                           {"work_date": "2026-06-16", "kind": "FIX_IN",
                            "proposed_time": "09:30:00", "reason": "重复"}),
               409, "REQUEST_CONFLICT", "A12 同日同方向重复提交 → 409")
    expect_err(t01.request("POST", "/api/v1/requests",
                           {"work_date": "2026-06-15", "kind": "FIX_OUT",
                            "proposed_time": "19:00:00", "reason": "已有卡方向补卡"}),
               409, "REQUEST_CONFLICT", "A12 已有原始卡方向不能补 → 409")
    expect_err(admin.request("POST", f"/api/v1/requests/{fix_pending_id}/review",
                             {"decision": "REJECTED"}),
               422, "INVALID_FIELD", "A12 驳回必须填意见 → 422", field="comment")
    expect_err(admin.request("POST", f"/api/v1/requests/{fix_pending_id}/review",
                             {"decision": "REJECTED", "comment": "   "}),
               422, "INVALID_FIELD", "A12 空白驳回意见 → 422", field="comment")
    st, j = admin.request("POST", f"/api/v1/requests/{fix_pending_id}/review",
                          {"decision": "REJECTED", "comment": "材料不足"})
    expect_ok((st, j), 200, "A12 带意见驳回")
    eq((j["data"]["status"], j["data"]["handler_name"], j["data"]["review_comment"]),
       ("REJECTED", "admin", "材料不足"), "驳回结果字段")
    st, j = t01.request("POST", "/api/v1/requests",
                        {"work_date": "2026-06-16", "kind": "FIX_IN", "proposed_time": "09:00:00",
                         "reason": "再次提交"})
    expect_ok((st, j), 201, "A12 驳回后重提成功")
    refix_id = j["data"]["id"]

    # A13：双缺分两次申请，先批 IN 10:00 再批 OUT 09:00 → 第二次冲突且仍待审
    st, j = t01.request("POST", "/api/v1/requests",
                        {"work_date": "2026-06-12", "kind": "FIX_IN", "proposed_time": "10:00:00",
                         "reason": "补上班"})
    fixin_id = j["data"]["id"]
    expect_ok((st, j), 201, "A13 提交补上班 10:00")
    st, j = t01.request("POST", "/api/v1/requests",
                        {"work_date": "2026-06-12", "kind": "FIX_OUT", "proposed_time": "09:00:00",
                         "reason": "补下班"})
    fixout_id = j["data"]["id"]
    expect_ok((st, j), 201, "A13 提交补下班 09:00")
    expect_ok(admin.request("POST", f"/api/v1/requests/{fixin_id}/review",
                            {"decision": "APPROVED", "comment": "先批补上班"}), 200,
              "A13 先批准补上班 10:00")
    expect_err(admin.request("POST", f"/api/v1/requests/{fixout_id}/review",
                             {"decision": "APPROVED"}),
               409, "REQUEST_CONFLICT", "A13 后批补下班 09:00 → 409 顺序冲突")
    st, j, d612 = day_of(t01, "2026-06-12")
    eq((d612["day_status"], d612["effective_in"], d612["in_source"], d612["missing_direction"],
        d612["pending_kinds"], d612["allowed_actions"]),
       ("MISSING", "10:00:00", "FIX", "OUT", ["FIX_OUT"], []), "A13 冲突后仍缺 OUT 且待审保留")
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={t01_id}&month=2026-06&size=100")
    item = [r for r in j["data"]["items"] if r["id"] == fixout_id][0]
    eq(item["status"], "PENDING", "A13 冲突后申请仍 PENDING")
    expect_ok(admin.request("POST", f"/api/v1/requests/{fixout_id}/review",
                            {"decision": "REJECTED", "comment": "时间顺序不符"}), 200,
              "A13 驳回冲突申请")
    st, j = t01.request("POST", "/api/v1/requests",
                        {"work_date": "2026-06-12", "kind": "FIX_OUT", "proposed_time": "11:00:00",
                         "reason": "改补下班 11:00"})
    fixout2_id = j["data"]["id"]
    expect_ok((st, j), 201, "A13 按正确顺序重新申请补下班")
    expect_ok(admin.request("POST", f"/api/v1/requests/{fixout2_id}/review",
                            {"decision": "APPROVED"}), 200, "A13 批准补下班 11:00")
    st, j, d612b = day_of(t01, "2026-06-12")
    eq((d612b["day_status"], d612b["late_minutes"], d612b["early_minutes"],
        d612b["effective_in"], d612b["effective_out"], d612b["in_source"], d612b["out_source"]),
       ("ABNORMAL", 60, 420, "10:00:00", "11:00:00", "FIX", "FIX"), "A13 补齐后 6/12 异常 60/420")
    eq(len(d612b["requests"]), 3, "A17 6/12 日详情保留全部 3 条申请（含驳回/批准）")
    eq([r["status"] for r in d612b["requests"]], ["APPROVED", "REJECTED", "APPROVED"],
       "A17 申请历史状态序列")

    # A14：并发批准与撤回同一申请
    st, j = t01.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "PERSONAL",
                         "start_date": "2026-06-18", "end_date": "2026-06-18",
                         "reason": "并发审批测试"})
    expect_ok((st, j), 201, "A14 提交待测申请")
    race_id = j["data"]["id"]
    admin_race = login_client("admin", "Admin@12345")
    t01_race = login_client("t01", "Test@123456")
    barrier = threading.Barrier(2)
    results: dict[str, tuple] = {}

    def do_review():
        barrier.wait()
        results["review"] = admin_race.request(
            "POST", f"/api/v1/requests/{race_id}/review",
            {"decision": "APPROVED", "comment": "并发批准"})

    def do_cancel():
        barrier.wait()
        results["cancel"] = t01_race.request("POST", f"/api/v1/requests/{race_id}/cancel", {})

    th1 = threading.Thread(target=do_review)
    th2 = threading.Thread(target=do_cancel)
    th1.start(); th2.start(); th1.join(); th2.join()
    statuses = sorted([results["review"][0], results["cancel"][0]])
    eq(statuses, [200, 409], "A14 并发审批/撤回只有一个成功")
    loser = results["review"] if results["review"][0] == 409 else results["cancel"]
    eq(loser[1].get("code"), "ALREADY_HANDLED", "A14 失败方返回 ALREADY_HANDLED")
    st, j = admin.request("GET", f"/api/v1/requests?employee_id={t01_id}&month=2026-06&size=100")
    race_row = [r for r in j["data"]["items"] if r["id"] == race_id][0]
    check(race_row["status"] in ("APPROVED", "CANCELLED") and race_row["handled_at"],
          "A14 终态唯一且处理信息完整", race_row)
    if race_row["status"] == "APPROVED":
        eq(race_row["handler_name"], "admin", "A14 批准胜出处理人为管理员")
    else:
        eq(race_row["handler_name"], "测试一", "A14 撤回胜出处理人为本人")

    # A08：并发重复打卡只成功一条
    e03a = login_client("e03", "Emp@123456")
    e03b = login_client("e03", "Emp@123456")
    barrier = threading.Barrier(2)
    punch_results: dict[str, tuple] = {}

    def do_punch(key, client):
        barrier.wait()
        punch_results[key] = client.request("POST", "/api/v1/punches", {"direction": "IN"})

    th1 = threading.Thread(target=do_punch, args=("a", e03a))
    th2 = threading.Thread(target=do_punch, args=("b", e03b))
    th1.start(); th2.start(); th1.join(); th2.join()
    eq(sorted([punch_results["a"][0], punch_results["b"][0]]), [201, 409],
       "A08 并发重复打卡仅一条成功")
    st, j, d617e = day_of(e03, "2026-06-17")
    eq((d617e["raw_in"], d617e["raw_out"]), ("10:00:00", None), "A08 当日只有一条 IN（10:00:00）")

    # A17：T01 6 月月报守恒与逐项值（截至 6/16 的 12 个工作日）
    st, j = report(admin, f"month=2026-06&employee_id={t01_id}")
    t01_row = j["data"]["rows"][0]
    eq((t01_row["work_days"], t01_row["leave_days"], t01_row["normal_days"],
        t01_row["abnormal_days"], t01_row["missing_days"], t01_row["absent_days"],
        t01_row["expected_days"], t01_row["complete_days"], t01_row["complete_rate"]),
       (12, 0, 0, 2, 0, 10, 12, 2, 16.67), "A17 T01 6 月月报（含多申请日只计一次）")
    eq((t01_row["late_days"], t01_row["early_days"], t01_row["late_minutes"],
        t01_row["early_minutes"]), (2, 1, 65, 420), "A17 T01 迟到/早退统计")

    # ================= 阶段 5：7 月/8 月（A11、A05、A16、A09、跨月） =================
    clock("2026-07-01T09:00:00+08:00")
    t02 = login_client("t02", "Test@123456")
    t03 = login_client("t03", "Test@123456")
    expect_ok(t02.request("GET", "/api/v1/session"), 200, "T02 7/1 起可正常登录")

    # 全月已批假：T03 的 7/1–7/3 全部请满（截止 7/3 时 D=0）
    t03_leave_ids = []
    for d, reason in (("2026-07-01", "全假 1"), ("2026-07-02", "全假 2"), ("2026-07-03", "全假 3")):
        st, j = t03.request("POST", "/api/v1/requests",
                            {"kind": "LEAVE", "leave_type": "PERSONAL",
                             "start_date": d, "end_date": d, "reason": reason})
        expect_ok((st, j), 201, f"T03 提交 {d} 整日假")
        t03_leave_ids.append(j["data"]["id"])
    for lid in t03_leave_ids:
        expect_ok(admin.request("POST", f"/api/v1/requests/{lid}/review",
                                {"decision": "APPROVED"}), 200, f"批准 T03 假期 #{lid}")
    clock("2026-07-04T00:00:00+08:00")
    st, j = report(admin, f"month=2026-07&employee_id={t03_id}")
    t03_row = j["data"]["rows"][0]
    eq((t03_row["work_days"], t03_row["leave_days"], t03_row["expected_days"],
        t03_row["complete_days"], t03_row["complete_rate"]), (3, 3, 0, 0, None),
       "A16 全假 D=0 → complete_rate=null")
    eq(j["data"]["cutoff_date"], "2026-07-03", "7/4 查询时截止 7/3")

    # A11：未来假待审时改休息 → 冲突；跨日批准后重算
    st, j = t02.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "PERSONAL",
                         "start_date": "2026-07-06", "end_date": "2026-07-06",
                         "reason": "待审假与调休冲突"})
    t02_leave_future_id = j["data"]["id"]
    expect_ok((st, j), 201, "A11 T02 提交 7/6 请假")
    st, j = admin.request("PATCH", "/api/v1/calendar/2026-07-06",
                          {"is_workday": False, "note": "调休"})
    expect_err((st, j), 409, "REQUEST_CONFLICT", "A11 待审假日期改休息 → 409")
    check(j.get("conflict_dates") == ["2026-07-06"], "A11 冲突响应含冲突日期", j)
    st, j = admin.request("GET", "/api/v1/calendar?month=2026-07")
    day706 = [d for d in j["data"]["days"] if d["work_date"] == "2026-07-06"][0]
    eq(day706["is_workday"], True, "A11 冲突后日历未变")
    expect_ok(admin.request("POST", f"/api/v1/requests/{t02_leave_future_id}/review",
                            {"decision": "APPROVED"}), 200, "A11 批准未来整日假")
    expect_err(admin.request("PATCH", "/api/v1/calendar/2026-07-06",
                             {"is_workday": False, "note": "已批假后调休"}),
               409, "REQUEST_CONFLICT", "A11 已批假日期改休息 → 409")

    st, j = t02.request("POST", "/api/v1/requests",
                        {"kind": "LEAVE", "leave_type": "PERSONAL",
                         "start_date": "2026-07-04", "end_date": "2026-07-04",
                         "reason": "跨日批准测试"})
    t02_leave_today_id = j["data"]["id"]
    expect_ok((st, j), 201, "A11 T02 提交 7/4 请假")
    clock("2026-07-05T10:00:00+08:00")
    st, j, d704_before = day_of(t02, "2026-07-04")
    eq(d704_before["day_status"], "ABSENT", "A11 批准前 7/4 暂显示缺勤")
    st, j = report(admin, f"month=2026-07&employee_id={t02_id}")
    eq((j["data"]["rows"][0]["missing_days"], j["data"]["rows"][0]["absent_days"],
        j["data"]["rows"][0]["leave_days"]), (0, 4, 0), "A11 批准前 7/4 计入缺勤")
    expect_ok(admin.request("POST", f"/api/v1/requests/{t02_leave_today_id}/review",
                            {"decision": "APPROVED"}), 200, "A11 跨日批准 7/4 整日假")
    st, j, d704_after = day_of(t02, "2026-07-04")
    eq((d704_after["day_status"], d704_after["leave_approved"]), ("LEAVE", True),
       "A11 批准后 7/4 改为请假")
    st, j = report(admin, f"month=2026-07&employee_id={t02_id}")
    t02_row = j["data"]["rows"][0]
    eq((t02_row["work_days"], t02_row["leave_days"], t02_row["absent_days"],
        t02_row["expected_days"], t02_row["complete_rate"]), (4, 1, 3, 3, 0.0),
       "A11 批准后 T02 7 月 D 减 1")

    # A05：入职日/最后在职日在职区间边界
    st, j, d709 = day_of(admin, "2026-07-09", employee_id=t04_id)
    eq(d709["day_status"], "OUTSIDE", "A05 T04 入职前一日 OUTSIDE")
    st, j, d710 = day_of(admin, "2026-07-10", employee_id=t04_id)
    eq(d710["day_status"], "FUTURE", "A05 T04 入职日 FUTURE（在职）")
    st, j, d720 = day_of(admin, "2026-07-20", employee_id=t04_id)
    eq(d720["day_status"], "FUTURE", "A05 T04 最后在职日 FUTURE（在职）")
    st, j, d721 = day_of(admin, "2026-07-21", employee_id=t04_id)
    eq(d721["day_status"], "OUTSIDE", "A05 T04 离职次日 OUTSIDE")
    expect_err(admin.request("PATCH", f"/api/v1/employees/{t02_id}",
                             {"last_work_date": "2026-07-05"}),
               409, "REQUEST_CONFLICT", "A05 离职日早于后续已批申请 → 409")
    st, j = admin.request("PATCH", f"/api/v1/employees/{t02_id}",
                          {"last_work_date": "2026-07-05"})
    check(j.get("conflict_dates") == ["2026-07-06"], "A05 冲突日期提示", j)

    # A16：部门筛选与合计重算
    st, j = report(admin, "month=2026-07&department_id=2")
    eq([r["employee_no"] for r in j["data"]["rows"]], ["E03", "T02", "T03"],
       "A16 研发部 7 月人员不丢失")
    rows = j["data"]["rows"]
    tot = j["data"]["totals"]
    eq(tot["work_days"], sum(r["work_days"] for r in rows), "A16 合计 W 为逐人之和")
    eq(tot["complete_days"], sum(r["complete_days"] for r in rows), "A16 合计 P 为逐人之和")
    expected_tot_d = tot["work_days"] - tot["leave_days"]
    eq(tot["expected_days"], expected_tot_d, "A16 合计 D")
    calc_rate = None if expected_tot_d == 0 else round(tot["complete_days"] * 100.0 / expected_tot_d, 2)
    eq(tot["complete_rate"], calc_rate, "A16 合计按总 P/总 D 重算")
    st, j = report(admin, "month=2026-07&department_id=9999")
    eq((j["data"]["rows"], j["data"]["totals"]["complete_rate"]), ([], None),
       "A16 空部门合计")

    # A06：09:00:01/17:59:59 记 1 个异常日、各 1 分钟；09:00:00/18:00:00 正常
    clock("2026-07-07T09:00:01+08:00")
    t06 = login_client("t06", "Test@123456")
    expect_ok(t06.request("POST", "/api/v1/punches", {"direction": "IN"}), 201, "A06 09:00:01 打上班卡")
    clock("2026-07-07T17:59:59+08:00")
    expect_ok(t06.request("POST", "/api/v1/punches", {"direction": "OUT"}), 201, "A06 17:59:59 打下班卡")
    clock("2026-07-08T00:00:00+08:00")
    st, j, d707 = day_of(t06, "2026-07-07")
    eq((d707["day_status"], d707["late_minutes"], d707["early_minutes"]),
       ("ABNORMAL", 1, 1), "A06 差 1 秒记迟到/早退各 1 分钟")
    clock("2026-07-08T09:00:00+08:00")
    expect_ok(t06.request("POST", "/api/v1/punches", {"direction": "IN"}), 201, "A06 09:00:00 打上班卡")
    clock("2026-07-08T18:00:00+08:00")
    expect_ok(t06.request("POST", "/api/v1/punches", {"direction": "OUT"}), 201, "A06 18:00:00 打下班卡")
    clock("2026-07-09T00:00:00+08:00")
    st, j, d708 = day_of(t06, "2026-07-08")
    eq((d708["day_status"], d708["late_minutes"], d708["early_minutes"]),
       ("NORMAL", 0, 0), "A06 09:00:00/18:00:00 正常")

    # A09：午夜前后与月底切月
    clock("2026-07-13T23:59:59+08:00")
    t04 = login_client("t04", "Test@123456")
    st, j, d713_today = day_of(t04, "2026-07-13")
    eq((d713_today["day_status"], d713_today["allowed_actions"]),
       ("TODAY", ["PUNCH_IN", "PUNCH_OUT", "APPLY_LEAVE"]), "A09 23:59:59 当日为 TODAY")
    st, j = report(admin, f"month=2026-07&employee_id={t04_id}")
    eq((j["data"]["cutoff_date"], j["data"]["rows"][0]["work_days"]),
       ("2026-07-12", 1), "A09 23:59:59 当日不计入统计（截止 7/12）")
    clock("2026-07-14T00:00:00+08:00")
    st, j, d713_next = day_of(t04, "2026-07-13")
    eq(d713_next["day_status"], "ABSENT", "A09 次日 00:00 旧日结算为缺勤")
    st, j = report(admin, f"month=2026-07&employee_id={t04_id}")
    eq((j["data"]["cutoff_date"], j["data"]["rows"][0]["work_days"],
        j["data"]["rows"][0]["absent_days"]), ("2026-07-13", 2, 2),
       "A09 次日旧日记 1 次缺勤")

    clock("2026-07-31T23:59:59+08:00")
    st, j, d731_today = day_of(admin, "2026-07-31", employee_id=1)
    eq(d731_today["day_status"], "TODAY", "A09 月末 23:59:59 7/31 为 TODAY")
    st, j = report(admin, "month=2026-07&employee_id=1")
    eq(j["data"]["cutoff_date"], "2026-07-30", "A09 月末尚未结算时截止 7/30")
    st, j, d731_after = day_of(admin, "2026-07-31", employee_id=1)
    clock("2026-08-01T00:00:00+08:00")
    st, j, d731_after = day_of(admin, "2026-07-31", employee_id=1)
    eq(d731_after["day_status"], "ABSENT", "A09 8/1 凌晨 7/31 结算为缺勤")
    st, j = report(admin, "month=2026-07&employee_id=1")
    eq(j["data"]["cutoff_date"], "2026-07-31", "A09 跨月后 7 月截止 7/31")
    check(j["data"]["rows"][0]["absent_days"] >= 15,
          "A09 7 月未打满的应到日计入缺勤", j["data"]["rows"][0])

    # ================= A26：修改密码、管理员重置、强制改密、一次性临时密码 =================
    clock("2026-06-13T10:00:00+08:00")
    st, j = admin.request("GET", "/api/v1/session")
    expect_ok((st, j), 200, "A26 管理员会话可读")
    eq(j["data"].get("must_change_password"), False, "A26 管理员会话 must_change_password=false")

    e01_a = login_client("e01", "Emp@123456")
    e01_b = login_client("e01", "Emp@123456")
    st, j = e01_a.request("GET", "/api/v1/session")
    eq((st, j["data"].get("must_change_password"), j["data"].get("role")),
       (200, False, "EMPLOYEE"), "A26 普通登录 must_change_password=false")

    # 本人改密：旧密码错误、策略错误、未知/缺字段、CSRF/同源
    expect_err(e01_a.request("POST", "/api/v1/session/password",
                             {"old_password": "WrongOld@123", "new_password": "NewEmp@2026!"}),
               422, "INVALID_OLD_PASSWORD", "A26 旧密码错误 → 422",
               field="old_password")
    st, j = e01_b.request("GET", "/api/v1/session")
    eq(st, 200, "A26 改密失败不撤销既有会话")
    expect_err(e01_a.request("POST", "/api/v1/session/password",
                             {"old_password": "Emp@123456", "new_password": "New@12345"}),
               422, "INVALID_FIELD", "A26 新密码 9 位 → 422", field="new_password")
    expect_err(e01_a.request("POST", "/api/v1/session/password",
                             {"old_password": "Emp@123456", "new_password": "Emp@123456"}),
               422, "INVALID_FIELD", "A26 新密码同旧密码 → 422", field="new_password")
    expect_err(e01_a.request("POST", "/api/v1/session/password",
                             {"new_password": "NewEmp@2026!"}),
               422, "INVALID_FIELD", "A26 缺旧密码 → 422", field="old_password")
    expect_err(e01_a.request("POST", "/api/v1/session/password",
                             {"old_password": "Emp@123456", "new_password": "NewEmp@2026!",
                              "extra": "x"}),
               422, "INVALID_FIELD", "A26 改密未知字段 → 422", field="extra")
    expect_err(e01_a.request("POST", "/api/v1/session/password",
                             {"old_password": "WrongOld@123", "new_password": "short"},
                             csrf=False),
               403, "FORBIDDEN", "A26 改密缺 CSRF → 403")
    expect_err(e01_a.request("POST", "/api/v1/session/password",
                             {"old_password": "Emp@123456", "new_password": "NewEmp@2026!"},
                             origin="http://evil.example"),
               403, "FORBIDDEN", "A26 改密跨源 → 403")
    expect_err(e01_a.request("POST", "/api/v1/session/password", {"old_password": "WrongOld@123",
                                                                  "new_password": "short"}),
               422, "INVALID_OLD_PASSWORD", "A26 先校验旧密码再校验新密码",
               field="old_password")

    # 成功改密：撤销全部会话（含当前）、清 Cookie、旧密码失效
    st, j = e01_a.request("POST", "/api/v1/session/password",
                          {"old_password": "Emp@123456", "new_password": "NewEmp@2026!"})
    ok = expect_ok((st, j), 200, "A26 修改本人密码成功")
    eq(ok["data"], None, "A26 改密成功 data=null")
    eq(e01_a.cookie, None, "A26 改密响应清除当前 Cookie")
    expect_err(e01_b.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED",
               "A26 改密后另一旧会话失效")
    expect_err(e01.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED",
               "A26 改密后更早会话也失效")
    expect_err(Client().login("e01", "Emp@123456"), 401, "INVALID_CREDENTIALS",
               "A26 旧密码不能再登录")
    e01_new = Client()
    st, j = e01_new.login("e01", "NewEmp@2026!")
    expect_ok((st, j), 200, "A26 新密码登录成功")
    eq(j["data"].get("must_change_password"), False, "A26 新密码登录不再强制改密")
    st, j = e01_new.request("GET", "/api/v1/attendance/month?month=2026-06")
    expect_ok((st, j), 200, "A26 新密码会话可访问业务")

    # 管理员重置 e02：一次性临时密码、响应头 no-store、旧会话/旧密码失效
    st, j = admin.request("GET", "/api/v1/employees?keyword=E02")
    e02_id = j["data"]["items"][0]["id"]
    e02_old = login_client("e02", "Emp@123456")
    e02_old2 = login_client("e02", "Emp@123456")
    st, j = admin.request("POST", f"/api/v1/employees/{e02_id}/password-reset")
    reset1 = expect_ok((st, j), 200, "A26 管理员重置 E02 密码")
    temp1 = reset1["data"]["temporary_password"]
    check(set(reset1["data"].keys()) == {"employee_id", "username", "temporary_password"}
          and reset1["data"]["employee_id"] == e02_id and reset1["data"]["username"] == "e02",
          "A26 重置响应仅返回约定字段", reset1["data"])
    check(len(temp1) == 12 and temp1.isascii() and temp1.isalnum()
          and any(c.isupper() for c in temp1) and any(c.islower() for c in temp1)
          and any(c.isdigit() for c in temp1),
          "A26 临时密码 12 位且含大小写字母与数字", temp1)
    eq(admin.last_headers.get("cache-control"), "no-store",
       "A26 重置响应 Cache-Control: no-store")
    expect_err(e02_old.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED",
               "A26 重置撤销旧会话 1")
    expect_err(e02_old2.request("GET", "/api/v1/session"), 401, "SESSION_EXPIRED",
               "A26 重置撤销旧会话 2")
    expect_err(Client().login("e02", "Emp@123456"), 401, "INVALID_CREDENTIALS",
               "A26 重置后旧密码不能登录")

    # 重置接口权限/参数边界
    expect_err(admin.request("POST", "/api/v1/employees/abc/password-reset", raw_body=""),
               422, "INVALID_FIELD", "A26 非法 employee_id → 422", field="employee_id")
    expect_err(admin.request("POST", "/api/v1/employees/9999/password-reset", raw_body=""),
               404, "NOT_FOUND", "A26 不存在职工重置 → 404")
    expect_err(admin.request("POST", f"/api/v1/employees/{e02_id}/password-reset", raw_body="{}"),
               422, "INVALID_FIELD", "A26 重置带非空请求体 → 422")
    expect_err(e01_new.request("POST", f"/api/v1/employees/{e02_id}/password-reset"),
               403, "FORBIDDEN", "A26 职工调用重置 → 403")
    expect_err(admin.request("POST", f"/api/v1/employees/{e02_id}/password-reset", csrf=False),
               403, "FORBIDDEN", "A26 重置缺 CSRF → 403")
    expect_err(admin.request("POST", f"/api/v1/employees/{e02_id}/password-reset",
                             origin="http://evil.example"),
               403, "FORBIDDEN", "A26 重置跨源 → 403")

    # 临时密码首次登录：受限会话仅白名单可用
    temp_client = Client()
    st, j = temp_client.login("e02", temp1)
    expect_ok((st, j), 200, "A26 临时密码首次登录成功")
    eq(j["data"].get("must_change_password"), True, "A26 临时密码登录 must_change_password=true")
    st, j = temp_client.request("GET", "/api/v1/session")
    check(st == 200 and j["data"].get("must_change_password") is True,
          "A26 受限会话 GET /session 仍可用且返回 true", j)
    for path, name in (
        ("/api/v1/attendance/month?month=2026-06", "月历"),
        ("/api/v1/reports/monthly?month=2026-06", "月报"),
        ("/api/v1/requests", "申请列表"),
        ("/api/v1/calendar?month=2026-06", "日历"),
        ("/api/v1/employees", "职工列表"),
    ):
        expect_err(temp_client.request("GET", path), 403, "PASSWORD_CHANGE_REQUIRED",
                   f"A26 受限会话访问{name} → 403 PASSWORD_CHANGE_REQUIRED")
    expect_err(temp_client.request("POST", "/api/v1/requests",
                                   {"kind": "LEAVE", "leave_type": "PERSONAL",
                                    "start_date": "2026-06-24", "end_date": "2026-06-24",
                                    "reason": "受限提交"}),
               403, "PASSWORD_CHANGE_REQUIRED", "A26 受限会话提交申请 → 403")
    expect_err(temp_client.request("POST", "/api/v1/session/password",
                                   {"old_password": "WrongOld@123", "new_password": "ResetEmp@2026!"}),
               422, "INVALID_OLD_PASSWORD", "A26 受限会话可调用改密接口并校验旧密码",
               field="old_password")

    # 受限会话改密成功：新密码可用，旧临时密码失效
    st, j = temp_client.request("POST", "/api/v1/session/password",
                                {"old_password": temp1, "new_password": "ResetEmp@2026!"})
    expect_ok((st, j), 200, "A26 临时密码用户完成改密")
    eq(temp_client.cookie, None, "A26 改密成功清除受限会话 Cookie")
    expect_err(Client().login("e02", temp1), 401, "INVALID_CREDENTIALS",
               "A26 已消耗的临时密码失效")
    e02_new = login_client("e02", "ResetEmp@2026!")
    st, j = e02_new.request("GET", "/api/v1/session")
    eq((st, j["data"].get("must_change_password")), (200, False),
       "A26 改密后新密码登录不强制改密")
    expect_ok(e02_new.request("GET", "/api/v1/attendance/month?month=2026-06"), 200,
              "A26 改密后新密码会话可访问业务")

    # 方案 A：临时密码只成功登录一次，未改密退出后不能复用
    st, j = admin.request("POST", f"/api/v1/employees/{e02_id}/password-reset")
    temp2 = expect_ok((st, j), 200, "A26 再次重置 E02 密码")["data"]["temporary_password"]
    e02_temp2 = Client()
    st, j = e02_temp2.login("e02", temp2)
    expect_ok((st, j), 200, "A26 新临时密码首次登录成功")
    expect_ok(e02_temp2.request("DELETE", "/api/v1/session", {}), 200,
              "A26 受限会话允许退出登录")
    expect_err(Client().login("e02", temp2), 401, "INVALID_CREDENTIALS",
               "A26 未改密退出后同一临时密码再登录 → 401")

    # 方案 A：同一临时密码并发登录只成功一次
    st, j = admin.request("POST", f"/api/v1/employees/{e02_id}/password-reset")
    temp3 = expect_ok((st, j), 200, "A26 第三次重置 E02 密码")["data"]["temporary_password"]
    e02_c1, e02_c2 = Client(), Client()
    barrier = threading.Barrier(2)
    login_results: dict[str, tuple] = {}

    def temp_login(key, client):
        barrier.wait()
        login_results[key] = client.login("e02", temp3)

    th1 = threading.Thread(target=temp_login, args=("a", e02_c1))
    th2 = threading.Thread(target=temp_login, args=("b", e02_c2))
    th1.start(); th2.start(); th1.join(); th2.join()
    eq(sorted([login_results["a"][0], login_results["b"][0]]), [200, 401],
       "A26 同一临时密码并发登录只成功一次")
    winner_client = e02_c1 if login_results["a"][0] == 200 else e02_c2
    winner_body = login_results["a"][1] if login_results["a"][0] == 200 else login_results["b"][1]
    eq(winner_body["data"].get("must_change_password"), True,
       "A26 并发成功方仍为强制改密会话")
    st, j = winner_client.request("POST", "/api/v1/session/password",
                                  {"old_password": temp3, "new_password": "FinalEmp@2026!"})
    expect_ok((st, j), 200, "A26 并发成功方完成改密")
    login_client("e02", "FinalEmp@2026!")

    # 停用账号重置后仍不可登录
    st, j = admin.request("POST", "/api/v1/employees/4/password-reset")
    temp_e04 = expect_ok((st, j), 200, "A26 停用账号 E04 可被重置")["data"]["temporary_password"]
    expect_err(Client().login("e04", temp_e04), 401, "INVALID_CREDENTIALS",
               "A26 停用账号重置后仍不可登录")

    # 管理员也可修改本人密码
    st, j = admin.request("POST", "/api/v1/session/password",
                          {"old_password": "Admin@12345", "new_password": "AdminNew@2026!"})
    expect_ok((st, j), 200, "A26 管理员修改本人密码成功")
    expect_err(Client().login("admin", "Admin@12345"), 401, "INVALID_CREDENTIALS",
               "A26 管理员旧密码失效")
    login_client("admin", "AdminNew@2026!")

    # 结果汇总
    print(f"\n===== API 自测完成：通过 {PASSED} 项，失败 {len(FAILED)} 项 =====")
    if FAILED:
        print("失败项：")
        for f in FAILED:
            print("  -", f)
        return 1
    return 0


if __name__ == "__main__":
    admin_probe = Client()
    res = admin_probe.login("admin", "Admin@12345")
    if res[0] != 200:
        print(f"无法登录 admin（{res[0]}）：{res[1]}", file=sys.stderr)
        sys.exit(2)
    if not preflight(admin_probe):
        sys.exit(2)
    sys.exit(main())
