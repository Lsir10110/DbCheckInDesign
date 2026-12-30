#!/usr/bin/env python3
"""考勤系统 API 验收脚本（docs/06 A01–A21 服务端部分）。

运行前置（由 acceptance/run_acceptance.sh 自动准备）：
  * 隔离 MySQL 实例 + 干净演示库（db/dev_instance.sh init --reset --demo）
  * 后端服务以 ATTENDANCE_ENV=test 启动，时钟文件可控
  * 脚本会按 A01–A18 场景写入测试数据、修改时钟；只对隔离库使用

用法：
  python3 acceptance/api_acceptance.py --base http://127.0.0.1:18181 \
      --clock-file /tmp/acc-acceptance/clock --mysql-port 3317 \
      --server-log /tmp/acc-acceptance/server.log --out acceptance/evidence/api.json
"""
import argparse
import datetime
import http.cookiejar
import json
import os
import subprocess
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--base", default=os.environ.get("ACC_BASE", "http://127.0.0.1:18181"))
    p.add_argument("--clock-file", default=os.environ.get("ACC_CLOCK_FILE", "/tmp/acc-acceptance/clock"))
    p.add_argument("--mysql-host", default=os.environ.get("ACC_DB_HOST", "127.0.0.1"))
    p.add_argument("--mysql-port", default=os.environ.get("ACC_DB_PORT", "3317"))
    p.add_argument("--mysql-db", default="attendance")
    p.add_argument("--mysql-user", default="att_admin")
    p.add_argument("--mysql-password", default=os.environ.get("ACC_DB_ADMIN_PASSWORD", "AttendanceAdmin_2026!"))
    p.add_argument("--server-log", default=os.environ.get("ACC_SERVER_LOG", ""))
    p.add_argument("--out", default="")
    return p.parse_args()


ARGS = parse_args()
BASE = ARGS.base.rstrip("/")
API = BASE + "/api/v1"
CLOCK = ARGS.clock_file
RESULTS = []
CURRENT_CASE = "通用"


def check(name, cond, detail=""):
    ok = bool(cond)
    RESULTS.append({"case": CURRENT_CASE, "name": name, "pass": ok,
                    "detail": "" if ok else str(detail)[:1200]})
    print(("PASS  " if ok else "FAIL  ") + "[" + CURRENT_CASE + "] " + name +
          ("" if ok else " :: " + str(detail)[:500]))


def clock(ts):
    tmp = CLOCK + ".tmp"
    with open(tmp, "w") as f:
        f.write(ts + "\n")
    os.replace(tmp, CLOCK)


def sql(q, db=None):
    db = db or ARGS.mysql_db
    p = subprocess.run(
        ["mysql", "-h", ARGS.mysql_host, "-P", str(ARGS.mysql_port), "-u", ARGS.mysql_user,
         "-p" + ARGS.mysql_password, "-D", db, "-N", "-B", "-e", q],
        capture_output=True, text=True)
    if p.returncode != 0:
        print("SQL error:", p.stderr[:300])
    return p.stdout.strip()


class Client:
    def __init__(self, name=""):
        self.name = name
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self.csrf = None
        self.cookies = {}

    def request(self, method, path, body=None, csrf=None, origin=True, headers=None, cookie=None):
        h = {"Accept": "application/json"}
        if origin:
            h["Origin"] = BASE
        h.update(headers or {})
        if cookie:
            h["Cookie"] = cookie
        use_csrf = self.csrf if csrf is None else csrf
        if method != "GET" and use_csrf:
            h["X-CSRF-Token"] = use_csrf
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(API + path, data=data, headers=h, method=method)
        try:
            resp = self.opener.open(req, timeout=30)
            st, text, hdrs = resp.status, resp.read().decode("utf-8", "replace"), dict(resp.headers)
        except urllib.error.HTTPError as e:
            st, text, hdrs = e.code, e.read().decode("utf-8", "replace"), dict(e.headers)
        except Exception as e:
            return 0, {"_net_error": str(e)}, {}
        try:
            js = json.loads(text) if text else None
        except Exception:
            js = text
        for c in self.cj:
            self.cookies[c.name] = c.value
        return st, js, hdrs

    def login(self, u, p):
        st, js, hdrs = self.request("POST", "/session", {"username": u, "password": p}, csrf=False)
        if st == 200:
            self.csrf = js["data"]["csrf_token"]
        return st, js, hdrs


def login_ok(name, u, p):
    c = Client(name)
    st, js, h = c.login(u, p)
    if st != 200:
        print("login failed", name, st, js)
    return c


def bearer_cookie(c):
    return "attendance_session=" + c.cookies.get("attendance_session", "")


# ============================================================
CURRENT_CASE = "A15"
print("=== T1 会话与基准月（A15 待审） ===")
clock("2026-06-13T10:00:00+08:00")
anon = Client()
st, js, _ = anon.request("GET", "/session")
check("未登录 GET /session -> 401 SESSION_EXPIRED", st == 401 and isinstance(js, dict) and js.get("code") == "SESSION_EXPIRED", (st, js))
st, js, _ = anon.request("POST", "/session", {"username": "admin", "password": "bad"}, csrf=False, origin=False)
check("登录缺少 Origin -> 403", st == 403, (st, js))
st, js, _ = anon.request("POST", "/session", {"username": "admin", "password": "wrong"}, csrf=False)
check("错误口令 -> 401 INVALID_CREDENTIALS", st == 401 and js.get("code") == "INVALID_CREDENTIALS", (st, js))
st, js, _ = anon.request("POST", "/session", {"username": "e04", "password": "Emp@123456"}, csrf=False)
check("停用账号登录 -> 401 INVALID_CREDENTIALS", st == 401 and js.get("code") == "INVALID_CREDENTIALS", (st, js))

admin = Client("admin")
st, js, hdrs = admin.login("admin", "Admin@12345")
check("管理员登录成功", st == 200 and js.get("data", {}).get("role") == "ADMIN" and js["data"].get("employee_id") is None and js["data"].get("csrf_token"), (st, js))
sc = hdrs.get("Set-Cookie", "") or hdrs.get("set-cookie", "")
check("Set-Cookie 属性 HttpOnly/SameSite=Lax/Path=/", all(x in sc for x in ["attendance_session=", "HttpOnly", "SameSite=Lax", "Path=/"]), sc)

e01 = Client("e01")
st, js, _ = e01.login("e01", "Emp@123456")
d = js.get("data", {}) if isinstance(js, dict) else {}
check("e01 登录字段", st == 200 and d.get("role") == "EMPLOYEE" and d.get("username") == "e01" and d.get("employee_no") == "E01" and d.get("name") == "林青" and d.get("department_id") == "1" and d.get("department_name") == "运营部" and d.get("employee_id") == "1" and d.get("csrf_token") and d.get("must_change_password") is False, (st, js))
st, js, _ = e01.request("GET", "/session")
check("GET /session 字段与登录一致", st == 200 and js["data"].get("name") == "林青" and js["data"].get("employee_no") == "E01" and js["data"].get("department_name") == "运营部" and js["data"].get("must_change_password") is False, js)

st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06")
rep = js.get("data", {}) if isinstance(js, dict) else {}
rows = {r["employee_no"]: r for r in rep.get("rows", [])}
e01r = rows.get("E01", {})
check("A15 待审 E01 行", (e01r.get("work_days"), e01r.get("leave_days"), e01r.get("normal_days"), e01r.get("abnormal_days"), e01r.get("missing_days"), e01r.get("absent_days"), e01r.get("expected_days"), e01r.get("complete_days"), e01r.get("complete_rate"), e01r.get("late_minutes"), e01r.get("early_minutes")) == (5, 1, 1, 1, 1, 1, 4, 2, 50.0, 5, 10), e01r)
e02r = rows.get("E02", {})
check("A15 待审 E02 行", (e02r.get("work_days"), e02r.get("absent_days"), e02r.get("expected_days"), e02r.get("complete_days"), e02r.get("complete_rate")) == (5, 5, 5, 0, 0.0), e02r)
e03r = rows.get("E03", {})
check("A15 待审 E03 行（零分母 null）", (e03r.get("work_days"), e03r.get("expected_days"), e03r.get("complete_days"), e03r.get("complete_rate")) == (0, 0, 0, None), e03r)
check("A16 月报不含 E04", "E04" not in rows, list(rows))
tot = rep.get("totals", {})
check("A15 待审合计", (tot.get("work_days"), tot.get("leave_days"), tot.get("normal_days"), tot.get("abnormal_days"), tot.get("missing_days"), tot.get("absent_days"), tot.get("expected_days"), tot.get("complete_days"), tot.get("complete_rate")) == (10, 1, 1, 1, 1, 6, 9, 2, 22.22), tot)
check("A23 月报加班字段存在且基线为 0", all(("overtime_minutes" in x and "overtime_hours" in x) for x in rep.get("rows", [])) and all(x.get("overtime_minutes") == 0 and x.get("overtime_hours") == 0 for x in rep.get("rows", [])) and tot.get("overtime_minutes") == 0 and tot.get("overtime_hours") == 0, rep)
check("A15 截止日 2026-06-12", rep.get("cutoff_date") == "2026-06-12" and rep.get("month") == "2026-06", (rep.get("cutoff_date"), rep.get("month")))

st, js, _ = e01.request("GET", "/reports/monthly?month=2026-06")
own = js.get("data", {}) if isinstance(js, dict) else {}
check("职工自有月报仅本人一行", st == 200 and len(own.get("rows", [])) == 1 and own["rows"][0]["employee_no"] == "E01" and own["rows"][0]["complete_rate"] == 50.0 and own["totals"].get("expected_days") == 4, own)

st, js, _ = e01.request("GET", "/attendance/month?month=2026-06")
m = js.get("data", {}) if isinstance(js, dict) else {}
days = {x["work_date"]: x for x in m.get("days", [])}
check("月历 30 天", st == 200 and len(days) == 30 and m.get("month") == "2026-06", (st, len(days)))
expect = {
    "2026-06-07": "OUTSIDE", "2026-06-08": "NORMAL", "2026-06-09": "ABNORMAL", "2026-06-10": "MISSING",
    "2026-06-11": "LEAVE", "2026-06-12": "ABSENT", "2026-06-13": "REST", "2026-06-15": "FUTURE", "2026-06-30": "FUTURE",
}
for day, status in expect.items():
    check(f"月历 {day} = {status}", days.get(day, {}).get("day_status") == status, days.get(day))
check("月历每天携带 leave_type，6/11 为 PERSONAL，其余为 null",
      all("leave_type" in x for x in m.get("days", []))
      and days.get("2026-06-11", {}).get("leave_type") == "PERSONAL"
      and all(x.get("leave_type") is None for x in m.get("days", []) if x["work_date"] != "2026-06-11"),
      {k: v.get("leave_type") for k, v in days.items() if v.get("leave_type") is not None})
d9 = days.get("2026-06-09", {})
check("6/9 迟到 5 早退 10", d9.get("late_minutes") == 5 and d9.get("early_minutes") == 10 and d9.get("day_status") == "ABNORMAL", d9)
d10 = days.get("2026-06-10", {})
check("6/10 缺下班卡", d10.get("missing_direction") == "OUT" and d10.get("raw_in") == "08:55:00" and d10.get("effective_out") is None and "FIX_OUT" in d10.get("pending_kinds", []) and d10.get("allowed_actions") == [], d10)
d12 = days.get("2026-06-12", {})
check("6/12 缺勤可申请补卡", sorted(d12.get("allowed_actions", [])) == ["APPLY_FIX_IN", "APPLY_FIX_OUT"], d12.get("allowed_actions"))
d15 = days.get("2026-06-15", {})
check("6/15 未来工作日仅可请假", d15.get("allowed_actions") == ["APPLY_LEAVE"] and d15.get("day_status") == "FUTURE", d15)
d8 = days.get("2026-06-08", {})
check("6/8 正常双卡", d8.get("day_status") == "NORMAL" and d8.get("in_source") == "RAW" and d8.get("out_source") == "RAW" and d8.get("late_minutes") == 0 and d8.get("early_minutes") == 0, d8)

st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-10")
dd = js.get("data", {}) if isinstance(js, dict) else {}
reqs = dd.get("requests", [])
check("日详情含申请历史（6/10，含扩展字段）", st == 200 and len(reqs) == 1 and reqs[0]["id"] == "1" and reqs[0]["kind"] == "FIX_OUT" and reqs[0]["status"] == "PENDING" and reqs[0]["proposed_time"] == "18:01:00" and reqs[0].get("group_id") == "1" and reqs[0].get("end_date") == "2026-06-10" and reqs[0].get("work_dates") == ["2026-06-10"] and reqs[0].get("days") == 1 and reqs[0].get("leave_type") is None, reqs)
check("日详情原始卡字段", dd.get("raw_in") == "08:55:00" and dd.get("effective_in") == "08:55:00" and dd.get("in_source") == "RAW" and dd.get("effective_out") is None, dd)
st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-11")
dd = js.get("data", {})
check("6/11 已批假详情（leave_type=PERSONAL）", st == 200 and dd.get("day_status") == "LEAVE" and dd.get("leave_approved") is True and dd.get("leave_request_id") == "2" and dd.get("allowed_actions") == [] and dd.get("leave_type") == "PERSONAL" and [x.get("leave_type") for x in dd.get("requests", [])] == ["PERSONAL"], dd)

st, js, _ = admin.request("GET", "/attendance/month?month=2026-06")
check("管理员月历缺 employee_id -> 422", st == 422 and js.get("code") == "INVALID_FIELD" and js.get("field") == "employee_id", (st, js))
st, js, _ = admin.request("GET", "/attendance/month?month=2026-06&employee_id=9999")
check("管理员月历不存在职工 -> 404", st == 404 and js.get("code") == "NOT_FOUND", (st, js))
st, js, _ = admin.request("GET", "/attendance/month?month=2026-06&employee_id=3")
mm = js.get("data", {})
d3 = {x["work_date"]: x for x in mm.get("days", [])}
check("E03 6/15 入职前 OUTSIDE、6/15 起 FUTURE", st == 200 and d3.get("2026-06-14", {}).get("day_status") == "OUTSIDE" and d3.get("2026-06-15", {}).get("day_status") == "FUTURE", d3.get("2026-06-14"))
st, js, _ = admin.request("GET", "/attendance/day?date=2026-06-10&employee_id=1")
check("管理员可查指定职工日详情", st == 200 and js["data"].get("work_date") == "2026-06-10", (st, js))
st, js, _ = e01.request("GET", "/attendance/month?month=2026-06&employee_id=2")
check("职工查他人月历 -> 403", st == 403 and js.get("code") == "FORBIDDEN", (st, js))
st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-15&employee_id=2")
check("职工查他人日详情 -> 403", st == 403, (st, js))
st, js, _ = e01.request("GET", "/requests?employee_id=2")
check("职工查他人申请 -> 403", st == 403, (st, js))
st, js, _ = e01.request("GET", "/reports/monthly?month=2026-06&employee_id=2")
check("职工查他人月报 -> 403", st == 403, (st, js))
st, js, _ = e01.request("GET", "/reports/monthly?month=2026-06&department_id=1")
check("职工按部门查月报 -> 403", st == 403, (st, js))

CURRENT_CASE = "A16"
print("\n=== T2 A16 筛选 ===")
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06&department_id=2")
r2 = js.get("data", {}) if isinstance(js, dict) else {}
check("研发部筛选只有 E03（E02 未丢失）", st == 200 and [x["employee_no"] for x in r2.get("rows", [])] == ["E03"] and r2["rows"][0]["complete_rate"] is None and r2["totals"].get("expected_days") == 0 and r2["totals"].get("complete_rate") is None, r2)
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06&department_id=1")
r1 = js.get("data", {})
check("运营部筛选含 E01/E02", st == 200 and sorted(x["employee_no"] for x in r1.get("rows", [])) == ["E01", "E02"] and r1["rows"][0]["complete_rate"] == 50.0, r1)
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06&employee_id=2")
r = js.get("data", {})
check("单人筛选 E02", st == 200 and len(r.get("rows", [])) == 1 and r["rows"][0]["employee_no"] == "E02" and r["totals"].get("expected_days") == 5, r)

CURRENT_CASE = "A15"
print("\n=== T3 A15 批准补卡后 ===")
st, js, _ = admin.request("GET", "/requests?status=PENDING&month=2026-06")
pend = js.get("data", {}) if isinstance(js, dict) else {}
check("待审队列含基准申请 #1", st == 200 and [x["id"] for x in pend.get("items", [])] == ["1"], pend)
st, js, _ = admin.request("POST", "/requests/1/review", {"decision": "APPROVED", "comment": "核实无误"}, csrf=admin.csrf)
rec = js.get("data", {}) if isinstance(js, dict) else {}
check("批准申请 #1", st == 200 and rec.get("status") == "APPROVED" and rec.get("handler_name") == "admin" and rec.get("review_comment") == "核实无误" and rec.get("handled_at") == "2026-06-13T10:00:00+08:00" and rec.get("handled_by") is not None, (st, js))
st, js, _ = admin.request("POST", "/requests/1/review", {"decision": "REJECTED", "comment": "再审"}, csrf=admin.csrf)
check("重复审批 -> 409 ALREADY_HANDLED", st == 409 and js.get("code") == "ALREADY_HANDLED", (st, js))
st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-10")
dd = js["data"]
check("6/10 批准后：原始 OUT 仍空、有效 OUT=18:01 来自 FIX 申请 1", dd.get("raw_out") is None and dd.get("effective_out") == "18:01:00" and dd.get("out_source") == "FIX" and dd.get("out_request_id") == "1" and dd.get("day_status") == "NORMAL" and dd.get("late_minutes") == 0 and dd.get("early_minutes") == 0, dd)
check("数据库 punch 未新增 6/10 下班卡", sql("SELECT COUNT(*) FROM punch WHERE employee_id=1 AND work_date='2026-06-10'") == "1", sql("SELECT GROUP_CONCAT(direction) FROM punch WHERE employee_id=1 AND work_date='2026-06-10'"))
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06")
rep = js["data"]
rows = {x["employee_no"]: x for x in rep["rows"]}
e01r = rows["E01"]
check("批准后 E01 = 75%，N2 M0 A1", (e01r["normal_days"], e01r["missing_days"], e01r["absent_days"], e01r["complete_days"], e01r["expected_days"], e01r["complete_rate"]) == (2, 0, 1, 3, 4, 75.0), e01r)
t = rep["totals"]
check("批准后全体 = 33.33%（不平均个人百分比）", (t["normal_days"], t["missing_days"], t["absent_days"], t["complete_days"], t["expected_days"], t["complete_rate"]) == (2, 0, 6, 3, 9, 33.33), t)

CURRENT_CASE = "A04"
print("\n=== T4 A04 日历 ===")
clock("2026-06-13T10:00:00+08:00")
st, js, _ = admin.request("GET", "/calendar?month=2026-06")
cal = js.get("data", {})
check("日历接口 30 天无缺失", st == 200 and len(cal.get("days", [])) == 30 and cal.get("missing_dates") == [] and cal["days"][0]["work_date"] == "2026-06-01" and isinstance(cal["days"][0]["is_workday"], bool), cal.get("missing_dates"))
cal619 = [x for x in cal.get("days", []) if x["work_date"] == "2026-06-19"]
check("种子日历 2026-06-19 端午节休息", len(cal619) == 1 and cal619[0].get("is_workday") is False, cal619)
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-06"}, csrf=admin.csrf)
check("重复初始化 created=0 kept=30", st == 200 and js["data"].get("created") == 0 and js["data"].get("kept") == 30, (st, js))
st, js, _ = admin.request("PATCH", "/calendar/2026-06-14", {"is_workday": True, "note": "周末调休测试"}, csrf=admin.csrf)
check("调整未来周日为工作日", st == 200 and js["data"].get("is_workday") is True and js["data"].get("note") == "周末调休测试", (st, js))
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-06"}, csrf=admin.csrf)
check("再次初始化保留人工调整", st == 200 and js["data"].get("created") == 0 and js["data"].get("kept") == 30, (st, js))
st, js, _ = admin.request("GET", "/calendar?month=2026-06")
day14 = [x for x in js["data"]["days"] if x["work_date"] == "2026-06-14"][0]
check("人工调整已保留（6/14 工作日+说明）", day14.get("is_workday") is True and day14.get("note") == "周末调休测试", day14)
st, js, _ = admin.request("PATCH", "/calendar/2026-06-12", {"is_workday": True, "note": "过去调整"}, csrf=admin.csrf)
check("调整过去日期 -> 422", st == 422, (st, js))
st, js, _ = admin.request("PATCH", "/calendar/2026-06-14", {"is_workday": False}, csrf=admin.csrf)
check("调整缺少说明 -> 422 INVALID_FIELD", st == 422 and js.get("code") == "INVALID_FIELD", (st, js))
st, js, _ = admin.request("PATCH", "/calendar/2026-06-14", {"is_workday": False, "note": "调回休息"}, csrf=admin.csrf)
check("把未来周日调回休息", st == 200 and js["data"].get("is_workday") is False, (st, js))
st, js, _ = e01.request("GET", "/calendar?month=2026-06")
check("普通登录可读日历", st == 200 and len(js["data"].get("days", [])) == 30, st)

# 缺少日历：删除 6/12（无卡无申请）
sql("DELETE FROM work_calendar WHERE work_date='2026-06-12'")
st, js, _ = e01.request("GET", "/attendance/month?month=2026-06")
check("缺日历月历 -> 409 带缺失日期", st == 409 and js.get("code") == "CALENDAR_INCOMPLETE" and js.get("missing_dates") == ["2026-06-12"], (st, js))
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06")
check("缺日历月报 -> 409 带缺失日期", st == 409 and js.get("code") == "CALENDAR_INCOMPLETE" and js.get("missing_dates") == ["2026-06-12"], (st, js))
st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-12")
check("缺日历日详情 -> 409", st == 409 and js.get("code") == "CALENDAR_INCOMPLETE", (st, js))
st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-11")
check("相邻完整日期仍可查", st == 200, (st, js))
st, js, _ = admin.request("GET", "/calendar?month=2026-06")
check("日历接口列出 missing_dates", js["data"].get("missing_dates") == ["2026-06-12"], js["data"].get("missing_dates"))
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-06"}, csrf=admin.csrf)
check("初始化补齐 created=1 kept=29", st == 200 and js["data"].get("created") == 1 and js["data"].get("kept") == 29, (st, js))
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06")
check("补齐后月报恢复可查（75%）", st == 200 and {x["employee_no"]: x for x in js["data"]["rows"]}["E01"]["complete_rate"] == 75.0, (st, js))

CURRENT_CASE = "A10"
print("\n=== T5 A10 请假与打卡（e02，今日 2026-06-16 工作日） ===")
clock("2026-06-16T10:00:00+08:00")
e02 = login_ok("e02", "e02", "Emp@123456")
st, js, _ = e02.request("GET", "/attendance/day?date=2026-06-16")
d16 = js.get("data", {})
check("今日可操作项含打卡与请假", st == 200 and d16.get("day_status") == "TODAY" and sorted(d16.get("allowed_actions", [])) == ["APPLY_LEAVE", "PUNCH_IN", "PUNCH_OUT"], d16.get("allowed_actions"))
st, js, _ = e02.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-16", "end_date": "2026-06-16", "reason": "今天有事"}, csrf=e02.csrf)
leave_id = js.get("data", {}).get("id") if isinstance(js, dict) else None
lr = js.get("data", {}) if isinstance(js, dict) else {}
check("今日整日假提交成功（新请求体，完整逻辑记录）", st == 201 and lr.get("status") == "PENDING" and leave_id
      and lr.get("group_id") == leave_id and lr.get("work_date") == "2026-06-16" and lr.get("end_date") == "2026-06-16"
      and lr.get("work_dates") == ["2026-06-16"] and lr.get("days") == 1 and lr.get("leave_type") == "PERSONAL"
      and lr.get("proposed_time") is None, (st, js))
st, js, _ = e02.request("POST", "/punches", {"direction": "IN"}, csrf=e02.csrf)
check("待审整日假阻止打卡", st == 409 and js.get("code") == "REQUEST_CONFLICT", (st, js))
st, js, _ = e02.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-16", "end_date": "2026-06-16", "reason": "重复申请"}, csrf=e02.csrf)
check("同日已有待审申请再请假 -> 409", st == 409 and js.get("code") == "REQUEST_CONFLICT" and "2026-06-16" in (js.get("conflict_dates") or []), (st, js))
st, js, _ = e02.request("POST", f"/requests/{leave_id}/cancel", {}, csrf=e02.csrf)
check("撤回本人待审申请", st == 200 and js["data"].get("status") == "CANCELLED" and js["data"].get("handled_by") is not None and js["data"].get("handler_name") == "周宁", (st, js))
st, js, _ = e02.request("POST", "/punches", {"direction": "IN"}, csrf=e02.csrf)
check("撤回后允许打卡 IN", st == 201 and js["data"].get("direction") == "IN" and js["data"].get("punched_at") == "2026-06-16T10:00:00+08:00" and js["data"]["day"].get("day_status") == "TODAY", (st, js))
st, js, _ = e02.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-16", "end_date": "2026-06-16", "reason": "已有卡再请假"}, csrf=e02.csrf)
check("已有原始卡再请假 -> 409", st == 409 and js.get("code") == "REQUEST_CONFLICT", (st, js))
st, js, _ = e02.request("POST", "/punches", {"direction": "IN", "punched_at": "2026-06-16T09:00:00+08:00"}, csrf=e02.csrf)
check("打卡传自选时间字段 -> 422 INVALID_FIELD", st == 422 and js.get("code") == "INVALID_FIELD", (st, js))
st, js, _ = e02.request("POST", "/punches", {"direction": "OUT"}, csrf=e02.csrf)
check("同一秒打 OUT 违反严格先后 -> 422 INVALID_TIME_ORDER", st == 422 and js.get("code") == "INVALID_TIME_ORDER", (st, js))
clock("2026-06-16T18:05:00+08:00")
st, js, _ = e02.request("POST", "/punches", {"direction": "OUT"}, csrf=e02.csrf)
check("时钟前进后可打 OUT", st == 201 and js["data"]["day"].get("late_minutes") == 60 and js["data"]["day"].get("early_minutes") == 0, (st, js))

CURRENT_CASE = "A02"
print("\n=== T6 A02 建档与重试 ===")
clock("2026-06-13T10:00:00+08:00")
base_emp = {"employee_no": "E90", "name": "O'Brien 王", "department_id": "1", "hire_date": "2026-06-08", "username": "e01", "password": "Test@123456"}
st, js, _ = admin.request("POST", "/employees", base_emp, csrf=admin.csrf)
check("重复用户名建档 -> 409", st == 409 and js.get("code") in ("DUPLICATE_USERNAME", "REQUEST_CONFLICT"), (st, js))
st, js, _ = admin.request("GET", "/employees?keyword=E90")
check("首次失败两表无残留", st == 200 and js["data"].get("total") == 0, js.get("data"))
st, js, _ = admin.request("POST", "/employees", dict(base_emp, username="e90"), csrf=admin.csrf)
e90_id = js.get("data", {}).get("id") if isinstance(js, dict) else None
check("合法重试建档成功", st == 201 and e90_id, (st, js))
st, js, _ = admin.request("GET", "/employees?keyword=E90")
items = js["data"].get("items", []) if st == 200 else []
check("重试后名册新增一条且字段完整", len(items) == 1 and items[0].get("employee_no") == "E90" and items[0].get("name") == "O'Brien 王" and items[0].get("username") == "e90" and items[0].get("enabled") is True and items[0].get("department_name") == "运营部" and items[0].get("last_work_date") is None, items)
st, js, _ = admin.request("POST", "/employees", dict(base_emp, username="e90b"), csrf=admin.csrf)
check("重复工号 -> 409 DUPLICATE_EMPLOYEE_NO", st == 409 and js.get("code") == "DUPLICATE_EMPLOYEE_NO", (st, js))
e90 = Client("e90")
st, js, _ = e90.login("e90", "Test@123456")
check("新建职工可登录且姓名原样保存（单引号）", st == 200 and js["data"].get("name") == "O'Brien 王" and js["data"].get("employee_no") == "E90", (st, js))

for no, uname, hire, name in [("E91", "e91", "2026-06-16", "边界甲"), ("E92", "e92", "2026-06-08", "边界乙"), ("E93", "e93", "2026-06-08", "边界丙"), ("E94", "e94", "2026-06-08", "边界丁"), ("E95", "e95", "2026-06-08", "补卡测试"), ("E96", "e96", "2026-06-08", "双缺测试"), ("E97", "e97", "2026-06-20", "登记测试"), ("E98", "e98", "2026-06-08", "多次驳回测试")]:
    st, js, _ = admin.request("POST", "/employees", {"employee_no": no, "name": name, "department_id": "1" if no not in ("E93", "E97") else "2", "hire_date": hire, "username": uname, "password": "Emp@123456"}, csrf=admin.csrf)
    check(f"创建 {no} {name}", st == 201, (st, js))

ids = {}
st, js, _ = admin.request("GET", "/employees?size=100")
for it in js.get("data", {}).get("items", []):
    ids[it["employee_no"]] = it["id"]

CURRENT_CASE = "A05"
print("\n=== T7 A05 在职边界/离职登记/休息日 ===")
clock("2026-06-13T10:00:00+08:00")
st, js, _ = admin.request("PATCH", f"/employees/{ids['E91']}", {"last_work_date": "2026-06-23"}, csrf=admin.csrf)
check("登记未来最后在职日", st == 200 and js["data"].get("last_work_date") == "2026-06-23", (st, js))
st, js, _ = admin.request("PATCH", f"/employees/{ids['E91']}", {"last_work_date": "2026-06-20"}, csrf=admin.csrf)
check("首版不允许改已登记离职日 -> 422", st == 422, (st, js))
st, js, _ = admin.request("POST", "/employees", {"employee_no": "E99", "name": "非法离职", "department_id": "1", "hire_date": "2026-06-20", "username": "e99", "password": "Emp@123456"}, csrf=admin.csrf)
check("创建 E99 供离职日早于入职日测试", st == 201, (st, js))
e99_id = sql("SELECT id FROM employee WHERE employee_no='E99'")
st, js, _ = admin.request("PATCH", f"/employees/{e99_id}", {"last_work_date": "2026-06-19"}, csrf=admin.csrf)
check("离职日早于入职日 -> 422", st == 422 and js.get("code") == "INVALID_FIELD", (st, js))
clock("2026-06-24T10:00:00+08:00")
e91 = login_ok("e91", "e91", "Emp@123456")
for dt, want in [("2026-06-15", "OUTSIDE"), ("2026-06-16", "ABSENT"), ("2026-06-19", "REST"), ("2026-06-20", "REST"), ("2026-06-23", "ABSENT"), ("2026-06-24", "OUTSIDE")]:
    st, js, _ = e91.request("GET", f"/attendance/day?date={dt}")
    check(f"E91 {dt} = {want}", st == 200 and js["data"].get("day_status") == want, (st, js.get("data", {}).get("day_status") if isinstance(js, dict) else js))
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-06&employee_id={ids['E91']}")
r = js.get("data", {}).get("rows", [{}])[0]
check("E91 月报在职交集 5 个工作日（6/16-6/23，6/19 节假日休息）", r.get("work_days") == 5 and r.get("absent_days") == 5 and r.get("expected_days") == 5, r)

# 已批假之后不能把离职日设在假之前
clock("2026-06-13T10:00:00+08:00")
e92 = login_ok("e92", "e92", "Emp@123456")
st, js, _ = e92.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-23", "end_date": "2026-06-23", "reason": "提前请假"}, csrf=e92.csrf)
lid = js["data"]["id"] if st == 201 else None
check("E92 提交未来整日假", st == 201, (st, js))
st, js, _ = admin.request("POST", f"/requests/{lid}/review", {"decision": "APPROVED", "comment": "同意"}, csrf=admin.csrf)
check("E92 未来整日假批准", st == 200 and js["data"].get("status") == "APPROVED", (st, js))
st, js, _ = admin.request("PATCH", f"/employees/{ids['E92']}", {"last_work_date": "2026-06-22"}, csrf=admin.csrf)
check("离职日早于已批假 -> 409 且提示冲突日期", st == 409 and js.get("code") == "REQUEST_CONFLICT" and "2026-06-23" in (js.get("conflict_dates") or []), (st, js))
st, js, _ = admin.request("GET", f"/employees?keyword=E92")
check("冲突时离职日未被修改", js["data"]["items"][0].get("last_work_date") is None, js["data"]["items"][0])

# 待审/已批加班同样参与最后在职日冲突（A05/A23 联动）
# 加班日期不得晚于今天（R7），本段改用当天 6/23 的时钟，段末恢复 6/13
clock("2026-06-23T10:00:00+08:00")
e93 = login_ok("e93", "e93", "Emp@123456")
st, js, _ = e93.request("POST", "/overtime-requests", {"work_date": "2026-06-23", "start_time": "18:30:00", "end_time": "20:00:00", "reason": "离职登记冲突测试"}, csrf=e93.csrf)
ot_id = js.get("data", {}).get("id") if isinstance(js, dict) else None
check("E93 提交加班用于离职日冲突", st == 201 and ot_id is not None, (st, js))
# 加班日期不得晚于提交时今天（R7），最后在职日不得早于今天（R1）：正常时间流下两者不可能冲突；
# 这里用测试时钟回拨到 6/13 后登记 6/22 离职日（>= 今天），6/23 的已存在待审加班晚于离职日，验证防御性规则。
clock("2026-06-13T10:00:00+08:00")
st, js, _ = admin.request("PATCH", f"/employees/{ids['E93']}", {"last_work_date": "2026-06-22"}, csrf=admin.csrf)
check("离职日早于待审加班 -> 409 且提示冲突日期", st == 409 and js.get("code") == "REQUEST_CONFLICT" and "2026-06-23" in (js.get("conflict_dates") or []), (st, js))
st, js, _ = admin.request("GET", f"/employees?keyword=E93")
check("加班冲突时离职日未被修改", js["data"]["items"][0].get("last_work_date") is None, js["data"]["items"][0])
# 撤回需满足 handled_at >= submitted_at（ck_overtime_handling），恢复 6/23 时钟后再撤回；随后恢复 6/13 继续下一段
clock("2026-06-23T10:00:00+08:00")
st, js, _ = e93.request("POST", f"/overtime-requests/{ot_id}/cancel", {}, csrf=e93.csrf)
check("E93 撤回加班（清理）", st == 200 and js.get("data", {}).get("status") == "CANCELLED", (st, js))

clock("2026-06-13T10:00:00+08:00")
st, js, _ = e02.request("POST", "/punches", {"direction": "IN"}, csrf=e02.csrf)
check("休息日打卡 -> 422 NOT_WORKDAY", st == 422 and js.get("code") == "NOT_WORKDAY", (st, js))
e97 = login_ok("e97", "e97", "Emp@123456")
st, js, _ = e97.request("POST", "/punches", {"direction": "IN"}, csrf=e97.csrf)
check("入职前打卡 -> 422 NOT_EMPLOYED", st == 422 and js.get("code") == "NOT_EMPLOYED", (st, js))

CURRENT_CASE = "A11"
print("\n=== T8 A11 未来假与改休/跨日批准 ===")
clock("2026-06-13T10:00:00+08:00")
e94 = login_ok("e94", "e94", "Emp@123456")
st, js, _ = e94.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-17", "end_date": "2026-06-17", "reason": "提前申请 6/17 假"}, csrf=e94.csrf)
lid = js["data"]["id"] if st == 201 else None
check("E94 提交 6/17 未来整日假", st == 201 and lid, (st, js))
st, js, _ = admin.request("PATCH", "/calendar/2026-06-17", {"is_workday": False, "note": "调休"}, csrf=admin.csrf)
check("有待审假时改休 -> 409 REQUEST_CONFLICT", st == 409 and js.get("code") == "REQUEST_CONFLICT", (st, js))
clock("2026-06-18T10:00:00+08:00")
st, js, _ = e94.request("GET", "/attendance/day?date=2026-06-17")
check("跨日后待审假当天暂记缺勤", st == 200 and js["data"].get("day_status") == "ABSENT" and "LEAVE" in js["data"].get("pending_kinds", []), js["data"])
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-06&employee_id={ids['E94']}")
before = js["data"]["rows"][0]
st2, js2, _ = admin.request("POST", f"/requests/{lid}/review", {"decision": "APPROVED", "comment": "跨日批准"}, csrf=admin.csrf)
check("跨日批准已结束日的待审假", st2 == 200 and js2["data"].get("status") == "APPROVED", (st2, js2))
st, js, _ = e94.request("GET", "/attendance/day?date=2026-06-17")
check("批准后 6/17 = LEAVE", st == 200 and js["data"].get("day_status") == "LEAVE" and js["data"].get("leave_approved") is True, js["data"])
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-06&employee_id={ids['E94']}")
after = js["data"]["rows"][0]
check("批准后月报 D 减 1、A 减 1、L 增 1", (after["expected_days"], after["absent_days"], after["leave_days"]) == (before["expected_days"] - 1, before["absent_days"] - 1, before["leave_days"] + 1) and before["expected_days"] == 8, (before, after))

CURRENT_CASE = "A06"
print("\n=== T9 A06/A07/A08 打卡规则 ===")
clock("2026-06-15T09:00:00+08:00")
e90 = login_ok("e90", "e90", "Test@123456")
st, js, _ = e90.request("POST", "/punches", {"direction": "IN"}, csrf=e90.csrf)
check("A06 09:00:00 IN", st == 201 and js["data"].get("punched_at") == "2026-06-15T09:00:00+08:00", (st, js))
clock("2026-06-15T18:00:00+08:00")
st, js, _ = e90.request("POST", "/punches", {"direction": "OUT"}, csrf=e90.csrf)
day = js.get("data", {}).get("day", {}) if isinstance(js, dict) else {}
check("A06 18:00:00 OUT，当日 0/0", st == 201 and day.get("late_minutes") == 0 and day.get("early_minutes") == 0 and day.get("day_status") == "TODAY", (st, js))
clock("2026-06-16T10:00:00+08:00")
st, js, _ = e90.request("GET", "/attendance/day?date=2026-06-15")
check("A06 6/15 次日 NORMAL 0/0", st == 200 and js["data"].get("day_status") == "NORMAL" and js["data"].get("late_minutes") == 0 and js["data"].get("early_minutes") == 0, js["data"])

clock("2026-06-18T09:00:01+08:00")
st, js, _ = e90.request("POST", "/punches", {"direction": "IN"}, csrf=e90.csrf)
in_id = js["data"].get("id") if st == 201 else None
check("A06 09:00:01 IN", st == 201 and in_id, (st, js))
clock("2026-06-18T17:59:59+08:00")
st, js, _ = e90.request("POST", "/punches", {"direction": "OUT"}, csrf=e90.csrf)
day = js.get("data", {}).get("day", {}) if isinstance(js, dict) else {}
check("A06 17:59:59 OUT，迟到早退各 1 分", st == 201 and day.get("late_minutes") == 1 and day.get("early_minutes") == 1, (st, js))
clock("2026-06-19T10:00:00+08:00")
st, js, _ = e90.request("GET", "/attendance/day?date=2026-06-18")
check("A06 6/18 = ABNORMAL 1/1", st == 200 and js["data"].get("day_status") == "ABNORMAL" and js["data"].get("late_minutes") == 1 and js["data"].get("early_minutes") == 1, js["data"])
CURRENT_CASE = "A07"

clock("2026-06-23T10:00:00+08:00")
st, js, _ = e90.request("POST", "/punches", {"direction": "OUT"}, csrf=e90.csrf)
check("A07 先打 OUT 成功", st == 201, (st, js))
st, js, _ = e90.request("POST", "/punches", {"direction": "IN"}, csrf=e90.csrf)
check("A07 OUT 后 IN 被拒（409）", st == 409, (st, js))
st, js, _ = e90.request("POST", "/punches", {"direction": "IN", "punched_at": "2026-06-23T09:00:00+08:00"}, csrf=e90.csrf)
check("A07 伪造时间字段 -> 422", st == 422 and js.get("code") == "INVALID_FIELD", (st, js))
clock("2026-06-24T10:00:00+08:00")
st, js, _ = e90.request("GET", "/attendance/day?date=2026-06-23")
check("A07 次日 6/23 缺上班卡", st == 200 and js["data"].get("day_status") == "MISSING" and js["data"].get("missing_direction") == "IN" and js["data"].get("effective_out") == "10:00:00", js["data"])

CURRENT_CASE = "A08"
# A08 并发
clock("2026-06-22T09:00:00+08:00")
c1 = login_ok("e90-c1", "e90", "Test@123456")
c2 = login_ok("e90-c2", "e90", "Test@123456")
res = [None, None]
def punch_worker(idx, c):
    res[idx] = c.request("POST", "/punches", {"direction": "IN"}, csrf=c.csrf)[:2]
ts = [threading.Thread(target=punch_worker, args=(i, c)) for i, c in enumerate([c1, c2])]
[t.start() for t in ts]; [t.join() for t in ts]
sts = sorted(r[0] for r in res)
check("A08 并发重复打卡仅一条成功", sts == [201, 409] and [r[1].get("code") for r in res if r[0] == 409] == ["DUPLICATE_PUNCH"], res)
st, js, _ = e90.request("GET", "/attendance/day?date=2026-06-22")
check("A08 日详情仅一条 IN 且时间一致", st == 200 and js["data"].get("raw_in") == "09:00:00" and js["data"].get("in_source") == "RAW" and sql("SELECT COUNT(*) FROM punch WHERE employee_id=(SELECT id FROM employee WHERE employee_no='E90') AND work_date='2026-06-22' AND direction='IN'") == "1", js.get("data"))

CURRENT_CASE = "A09"
print("\n=== T10 A09 日界与月底切月 ===")
clock("2026-06-29T23:59:59+08:00")
e93 = login_ok("e93", "e93", "Emp@123456")
st, js, _ = e93.request("GET", "/attendance/day?date=2026-06-29")
check("A09 6/29 23:59:59 无卡 = TODAY", st == 200 and js["data"].get("day_status") == "TODAY", js.get("data"))
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-06&employee_id={ids['E93']}")
row = js["data"]["rows"][0]
check("A09 当天不计入月报（截止 6/28，6/19 节假日不算工作日）", js["data"].get("cutoff_date") == "2026-06-28" and row["work_days"] == 14 and row["absent_days"] == 14, row)
clock("2026-07-01T00:00:00+08:00")
st, js, _ = e93.request("GET", "/attendance/day?date=2026-06-29")
check("A09 次日 00:00 6/29 = ABSENT", st == 200 and js["data"].get("day_status") == "ABSENT", js.get("data"))
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-06&employee_id={ids['E93']}")
row = js["data"]["rows"][0]
check("A09 月底切月后 6/29 记缺勤、6 月不漏不重（截止 6/30，W=16，6/19 节假日不算）", js["data"].get("cutoff_date") == "2026-06-30" and row["work_days"] == 16 and row["absent_days"] == 16, row)
st, js, _ = e93.request("GET", "/attendance/month?month=2026-07")
check("A09 7 月缺日历月历 -> 409 CALENDAR_INCOMPLETE", st == 409 and js.get("code") == "CALENDAR_INCOMPLETE" and "2026-07-01" in (js.get("missing_dates") or []), (st, js))
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-07")
check("7 月缺日历月报 -> 409 且返回整月缺失日期", st == 409 and js.get("code") == "CALENDAR_INCOMPLETE" and len(js.get("missing_dates") or []) == 31, (st, js))
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-07"}, csrf=admin.csrf)
check("初始化 2026-07 日历 created=31 kept=0", st == 200 and js["data"].get("created") == 31 and js["data"].get("kept") == 0, (st, js))
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-07")
rows7 = js["data"]["rows"] if st == 200 else []
check("日历补齐后未来月月报：cutoff 为空、全员 0 且比率为 null", st == 200 and js["data"].get("cutoff_date") is None and rows7 and all(r["work_days"] == 0 and r["complete_rate"] is None for r in rows7), (st, js))

CURRENT_CASE = "A03"
print("\n=== T11 A03 权限与禁用 ===")
clock("2026-06-22T10:00:00+08:00")
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06")
j1 = js["data"]["totals"]
st, js, _ = e01.request("POST", "/requests/2/review", {"decision": "APPROVED"}, csrf=e01.csrf)
check("职工调用审批 -> 403", st == 403 and js.get("code") == "FORBIDDEN", (st, js))
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-06&employee_id={ids['E90']}")
before_e90 = js["data"]["rows"][0]
# 他人待审申请：E92 申请 6/24 假（待审）
st, js, _ = e92.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-24", "end_date": "2026-06-24", "reason": "测试跨人撤回"}, csrf=e92.csrf)
other_req = js["data"]["id"] if st == 201 else None
check("准备他人待审申请（E92 6/24）", st == 201, (st, js))
st, js, _ = e01.request("POST", f"/requests/{other_req}/cancel", {}, csrf=e01.csrf)
check("撤回他人申请 -> 404 且不泄露存在性", st == 404 and js.get("code") == "NOT_FOUND", (st, js))
st, js, _ = admin.request("GET", f"/requests?employee_id={ids['E92']}&status=PENDING")
check("他人申请未被撤回", st == 200 and other_req in [x["id"] for x in js["data"]["items"]], js.get("data"))

st, js, _ = admin.request("PATCH", f"/employees/{ids['E90']}", {"enabled": False}, csrf=admin.csrf)
check("管理员禁用 E90 账号", st == 200 and js["data"].get("enabled") is False, (st, js))
st, js, _ = e90.request("GET", "/session")
check("禁用后旧会话 GET /session -> 401 SESSION_EXPIRED", st == 401 and js.get("code") == "SESSION_EXPIRED", (st, js))
st, js, _ = e90.login("e90", "Test@123456")
check("禁用后登录 -> 401 INVALID_CREDENTIALS", st == 401 and js.get("code") == "INVALID_CREDENTIALS", (st, js))
old_cookie = bearer_cookie(e90)
st, js, _ = e90.request("GET", "/attendance/month?month=2026-06")
check("禁用后旧 Cookie 仍被拒", st == 401 and js.get("code") == "SESSION_EXPIRED", (st, js))
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-06&employee_id={ids['E90']}")
after_e90 = js["data"]["rows"][0]
check("禁用不改变历史应到/月报", after_e90 == before_e90, (before_e90, after_e90))
st, js, _ = admin.request("PATCH", f"/employees/{ids['E90']}", {"enabled": True}, csrf=admin.csrf)
check("重新启用账号", st == 200 and js["data"].get("enabled") is True, (st, js))
st, js, _ = e90.request("GET", "/attendance/month?month=2026-06")
check("重新启用不恢复旧会话", st == 401, (st, js))
st, js, _ = e90.login("e90", "Test@123456")
check("重新启用后重新登录成功", st == 200, (st, js))

CURRENT_CASE = "A18"
print("\n=== T12 A18 退出/CSRF/文本原样 ===")
c_log = login_ok("logout-test", "e01", "Emp@123456")
old_cookie = bearer_cookie(c_log)
st, js, hdr = c_log.request("DELETE", "/session", csrf=c_log.csrf)
sc_clear = (hdr.get("Set-Cookie") or hdr.get("set-cookie") or "")
check("退出成功 data=null 且清 Cookie", st == 200 and js.get("data") is None and "Max-Age=0" in sc_clear, (st, js, sc_clear))
st, js, _ = c_log.request("GET", "/session", cookie=old_cookie)
check("退出后重用旧 Cookie -> 401", st == 401, (st, js))
c2 = login_ok("nosrf", "e02", "Emp@123456")
st, js, _ = c2.request("POST", "/punches", {"direction": "IN"}, csrf="")
check("缺少 CSRF 标识提交 -> 403", st == 403 and js.get("code") == "FORBIDDEN", (st, js))
st, js, _ = c2.request("POST", "/punches", {"direction": "IN"}, csrf="deadbeef")
check("错误 CSRF 标识 -> 403", st == 403, (st, js))
# 文本原样：理由含尖括号与引号
clock("2026-06-23T10:00:00+08:00")
e90b = login_ok("e90-again", "e90", "Test@123456")
reason = "测试 <b>标签</b> & \"引号\" '单引号'"
st, js, _ = e90b.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-25", "end_date": "2026-06-25", "reason": reason}, csrf=e90b.csrf)
rid = js["data"]["id"] if st == 201 else None
check("含尖括号/引号的理由提交成功", st == 201, (st, js))
st, js, _ = e90b.request("GET", "/requests?month=2026-06")
found = [x for x in js["data"]["items"] if x["id"] == rid]
check("理由按原义保存并返回", len(found) == 1 and found[0]["reason"] == reason, found)

CURRENT_CASE = "A12"
print("\n=== T13 A12 驳回/重提/原始卡不可补 ===")
clock("2026-06-23T10:00:00+08:00")
e95 = login_ok("e95", "e95", "Emp@123456")
st, js, _ = e95.request("GET", "/attendance/day?date=2026-06-18")
check("E95 6/18 缺勤可申请补卡", st == 200 and js["data"].get("day_status") == "ABSENT" and sorted(js["data"].get("allowed_actions", [])) == ["APPLY_FIX_IN", "APPLY_FIX_OUT"], js.get("data"))
st, js, _ = e95.request("POST", "/requests", {"work_date": "2026-06-18", "kind": "FIX_IN", "proposed_time": "09:00:00", "reason": "忘打上班卡"}, csrf=e95.csrf)
r1 = js["data"]["id"] if st == 201 else None
check("提交 FIX_IN 6/18 09:00", st == 201, (st, js))
st, js, _ = e95.request("POST", "/requests", {"work_date": "2026-06-18", "kind": "FIX_IN", "proposed_time": "09:05:00", "reason": "重复提交"}, csrf=e95.csrf)
check("同日同向重复提交 -> 409", st == 409 and js.get("code") == "REQUEST_CONFLICT", (st, js))
st, js, _ = admin.request("POST", f"/requests/{r1}/review", {"decision": "REJECTED"}, csrf=admin.csrf)
check("无意见驳回 -> 422", st == 422 and js.get("code") == "INVALID_FIELD" and js.get("field") == "comment", (st, js))
st, js, _ = admin.request("POST", f"/requests/{r1}/review", {"decision": "REJECTED", "comment": "材料不足"}, csrf=admin.csrf)
check("带意见驳回成功", st == 200 and js["data"].get("status") == "REJECTED" and js["data"].get("review_comment") == "材料不足", (st, js))
st, js, _ = e95.request("GET", "/requests?month=2026-06")
check("旧申请仍可查", st == 200 and any(x["id"] == r1 and x["status"] == "REJECTED" for x in js["data"]["items"]), js.get("data"))
st, js, _ = e95.request("POST", "/requests", {"work_date": "2026-06-18", "kind": "FIX_IN", "proposed_time": "09:10:00", "reason": "补充材料后重提"}, csrf=e95.csrf)
r2 = js["data"]["id"] if st == 201 else None
check("驳回后可按规则重提", st == 201 and r2 and r2 != r1, (st, js))
st, js, _ = e95.request("GET", "/attendance/day?date=2026-06-18")
check("日详情保留各次申请（2 条）且待审阻止再申请同向", st == 200 and len(js["data"].get("requests", [])) == 2 and js["data"].get("allowed_actions") == ["APPLY_FIX_OUT"], js.get("data"))
# 已有原始卡方向不能补
clock("2026-06-22T09:05:00+08:00")
st, js, _ = e95.request("POST", "/punches", {"direction": "IN"}, csrf=e95.csrf)
check("E95 在 6/22 打上班卡", st == 201, (st, js))
clock("2026-06-23T10:00:00+08:00")
st, js, _ = e95.request("POST", "/requests", {"work_date": "2026-06-22", "kind": "FIX_IN", "proposed_time": "09:00:00", "reason": "补已有方向"}, csrf=e95.csrf)
check("已有原始卡方向不能补卡 -> 409", st == 409 and js.get("code") == "REQUEST_CONFLICT", (st, js))

CURRENT_CASE = "A14"
print("\n=== T14 A14 并发审批与撤回 / 失败回滚 ===")
clock("2026-06-23T10:00:00+08:00")
# r2 为 E95 6/18 FIX_IN 待审
adm = login_ok("adm-conc", "admin", "Admin@12345")
out = [None, None]
def review_worker():
    out[0] = adm.request("POST", f"/requests/{r2}/review", {"decision": "APPROVED", "comment": "同意"}, csrf=adm.csrf)[:2]
def cancel_worker():
    out[1] = e95.request("POST", f"/requests/{r2}/cancel", {}, csrf=e95.csrf)[:2]
ta, tb = threading.Thread(target=review_worker), threading.Thread(target=cancel_worker)
ta.start(); tb.start(); ta.join(); tb.join()
oks = [r for r in out if r and r[0] == 200]
others = [r for r in out if r and r[0] != 200]
check("A14 并发审批/撤回只有一个成功", len(oks) == 1 and len(others) == 1 and others[0][0] == 409 and others[0][1].get("code") == "ALREADY_HANDLED", out)
st, js, _ = admin.request("GET", f"/requests?employee_id={ids['E95']}&size=100")
recs = [x for x in js["data"]["items"] if x["id"] == r2]
final = recs[0] if recs else {}
check("A14 终态唯一且只有一个处理人", final.get("status") in ("APPROVED", "CANCELLED") and final.get("handled_by") and final.get("handled_at"), final)

# 模拟事务提交前失败：把时钟拨回到提交时间之前，批准违反 handled_at >= submitted_at
clock("2026-06-23T10:00:00+08:00")
st, js, _ = e95.request("POST", "/requests", {"work_date": "2026-06-17", "kind": "FIX_OUT", "proposed_time": "18:00:00", "reason": "回滚测试"}, csrf=e95.csrf)
rb = js["data"]["id"] if st == 201 else None
check("准备回滚测试申请", st == 201 and rb, (st, js))
clock("2026-06-22T09:00:00+08:00")
st, js, _ = admin.request("POST", f"/requests/{rb}/review", {"decision": "APPROVED", "comment": "回滚"}, csrf=admin.csrf)
check("事务内失败返回 500（不半生效）", st == 500 and js.get("code") == "DATA_INCONSISTENT" and js.get("request_id"), (st, js))
clock("2026-06-23T10:00:00+08:00")
st, js, _ = admin.request("GET", f"/requests?employee_id={ids['E95']}&size=100")
rec = [x for x in js["data"]["items"] if x["id"] == rb][0]
check("失败后申请仍 PENDING 且无处理信息", rec.get("status") == "PENDING" and rec.get("handled_by") is None and rec.get("handled_at") is None, rec)

CURRENT_CASE = "A13"
print("\n=== T15 A13 双缺分别补卡 ===")
clock("2026-06-23T10:00:00+08:00")
e96 = login_ok("e96", "e96", "Emp@123456")
st, js, _ = e96.request("POST", "/requests", {"work_date": "2026-06-17", "kind": "FIX_IN", "proposed_time": "10:00:00", "reason": "补上班卡"}, csrf=e96.csrf)
ri = js["data"]["id"] if st == 201 else None
st, js, _ = e96.request("POST", "/requests", {"work_date": "2026-06-17", "kind": "FIX_OUT", "proposed_time": "09:00:00", "reason": "补下班卡"}, csrf=e96.csrf)
ro = js["data"]["id"] if st == 201 else None
check("A13 双缺分别提交 FIX_IN 10:00 / FIX_OUT 09:00", st == 201 and ri and ro, (st, js))
st, js, _ = admin.request("POST", f"/requests/{ri}/review", {"decision": "APPROVED", "comment": "准"}, csrf=admin.csrf)
check("A13 先批 FIX_IN", st == 200 and js["data"].get("status") == "APPROVED", (st, js))
st, js, _ = admin.request("POST", f"/requests/{ro}/review", {"decision": "APPROVED", "comment": "准"}, csrf=admin.csrf)
check("A13 再批 FIX_OUT 因时间顺序失败 409", st == 409 and js.get("code") == "REQUEST_CONFLICT", (st, js))
st, js, _ = admin.request("GET", f"/requests?employee_id={ids['E96']}&status=PENDING")
check("A13 失败的 FIX_OUT 仍待审", st == 200 and ro in [x["id"] for x in js["data"]["items"]], js.get("data"))
st, js, _ = e96.request("GET", "/attendance/day?date=2026-06-17")
check("A13 有效 IN 保留，仍缺 OUT", st == 200 and js["data"].get("day_status") == "MISSING" and js["data"].get("missing_direction") == "OUT" and js["data"].get("effective_in") == "10:00:00" and js["data"].get("effective_out") is None, js["data"])

st, js, _ = admin.request("POST", f"/requests/{ro}/review", {"decision": "REJECTED", "comment": "时间顺序冲突，请改时间"}, csrf=admin.csrf)
check("A13 驳回冲突申请", st == 200 and js["data"].get("status") == "REJECTED", (st, js))
st, js, _ = e96.request("POST", "/requests", {"work_date": "2026-06-17", "kind": "FIX_OUT", "proposed_time": "11:00:00", "reason": "改到 11:00 重提"}, csrf=e96.csrf)
ro2 = js["data"]["id"] if st == 201 else None
check("A13 改 11:00 重提 FIX_OUT", st == 201 and ro2, (st, js))
st, js, _ = admin.request("POST", f"/requests/{ro2}/review", {"decision": "APPROVED", "comment": "时间顺序正确"}, csrf=admin.csrf)
check("A13 批准 11:00 补下班卡", st == 200 and js["data"].get("status") == "APPROVED", (st, js))
st, js, _ = e96.request("GET", "/attendance/day?date=2026-06-17")
check("A13 最终 6/17 = ABNORMAL（迟到 60、早退 420）", st == 200 and js["data"].get("day_status") == "ABNORMAL" and js["data"].get("effective_in") == "10:00:00" and js["data"].get("effective_out") == "11:00:00" and js["data"].get("late_minutes") == 60 and js["data"].get("early_minutes") == 420, js["data"])

CURRENT_CASE = "A17"
print("\n=== T16 A17 多次驳回 + 批准 + 原始卡 ===")
clock("2026-06-24T09:00:00+08:00")
e98 = login_ok("e98", "e98", "Emp@123456")
st, js, _ = e98.request("POST", "/punches", {"direction": "IN"}, csrf=e98.csrf)
check("A17 6/24 打原始 IN 09:00", st == 201, (st, js))
clock("2026-06-25T10:00:00+08:00")
rids = []
for tm, rej in [("18:00:00", True), ("18:05:00", True), ("18:10:00", False)]:
    st, js, _ = e98.request("POST", "/requests", {"work_date": "2026-06-24", "kind": "FIX_OUT", "proposed_time": tm, "reason": f"补下班卡 {tm}"}, csrf=e98.csrf)
    rid = js["data"]["id"] if st == 201 else None
    rids.append(rid)
    st2, js2, _ = admin.request("POST", f"/requests/{rid}/review", {"decision": "REJECTED" if rej else "APPROVED", "comment": "驳回" if rej else "同意"}, csrf=admin.csrf)
    check(f"A17 6/24 FIX_OUT {tm} {'驳回' if rej else '批准'}", st == 201 and st2 == 200 and js2["data"].get("status") == ("REJECTED" if rej else "APPROVED"), (st, js, st2, js2))
st, js, _ = e98.request("GET", "/attendance/day?date=2026-06-24")
dd = js["data"]
check("A17 日详情保留 3 次申请，终态计数一次", len(dd.get("requests", [])) == 3 and [x["status"] for x in dd["requests"]] == ["REJECTED", "REJECTED", "APPROVED"] and dd.get("day_status") == "NORMAL" and dd.get("effective_out") == "18:10:00" and dd.get("raw_in") == "09:00:00" and dd.get("out_source") == "FIX", dd)
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06")
rep = js["data"]
row = [x for x in rep["rows"] if x["employee_no"] == "E98"][0]
check("A17 E98 月报守恒，6/24 只计一次（6/19 节假日不计）", row["work_days"] == 12 and row["normal_days"] == 1 and row["absent_days"] == 11 and row["work_days"] == row["leave_days"] + row["normal_days"] + row["abnormal_days"] + row["missing_days"] + row["absent_days"] and row["expected_days"] == row["work_days"] - row["leave_days"] and row["complete_days"] == row["normal_days"] + row["abnormal_days"], row)
ok_all = all(x["work_days"] == x["leave_days"] + x["normal_days"] + x["abnormal_days"] + x["missing_days"] + x["absent_days"] and x["expected_days"] == x["work_days"] - x["leave_days"] and x["complete_days"] == x["normal_days"] + x["abnormal_days"] for x in rep["rows"])
t = rep["totals"]
ok_tot = t["work_days"] == t["leave_days"] + t["normal_days"] + t["abnormal_days"] + t["missing_days"] + t["absent_days"] and t["expected_days"] == t["work_days"] - t["leave_days"] and t["complete_days"] == t["normal_days"] + t["abnormal_days"]
sums_ok = all(t[k] == sum(x[k] for x in rep["rows"]) for k in ["work_days", "leave_days", "normal_days", "abnormal_days", "missing_days", "absent_days", "expected_days", "complete_days", "late_days", "early_days", "late_minutes", "early_minutes"])
check("全体每行与合计满足守恒式", ok_all and ok_tot and sums_ok, (ok_all, ok_tot, sums_ok, t))



print("\n=== T17 契约补充/分页/校验 ===")
CURRENT_CASE = "契约"
clock("2026-06-25T10:00:00+08:00")
st, js, _ = admin.request("GET", "/employees?size=101")
check("分页 size 上限 100 -> 422", st == 422 and js.get("code") == "INVALID_FIELD", (st, js))
st, js, _ = admin.request("GET", "/employees?page=0")
check("分页 page 从 1 起 -> 422", st == 422, (st, js))
st, js, _ = admin.request("GET", "/employees?size=2&page=2")
d = js.get("data", {})
check("人员分页形状", st == 200 and d.get("page") == 2 and d.get("size") == 2 and len(d.get("items", [])) == 2 and isinstance(d.get("total"), int), d)
st, js, _ = admin.request("GET", "/requests")
d = js.get("data", {})
req_fields = ["id", "group_id", "employee_id", "employee_no", "employee_name", "department_id", "department_name", "work_date", "end_date", "work_dates", "days", "kind", "leave_type", "proposed_time", "reason", "status", "submitted_at", "handled_by", "handler_name", "handled_at", "review_comment"]
check("申请列表默认分页 20 且字段完整", st == 200 and d.get("page") == 1 and d.get("size") == 20 and len(d.get("items", [])) <= 20 and all(k in d["items"][0] for k in req_fields), d)
st, js, _ = admin.request("GET", "/requests?size=1")
check("申请列表 size=1 生效", st == 200 and len(js["data"].get("items", [])) == 1 and js["data"].get("size") == 1, js.get("data"))
st, js, _ = admin.request("GET", "/reports/monthly?month=2026-06&foo=bar")
check("未知查询参数 -> 422", st == 422 and js.get("code") == "INVALID_FIELD" and js.get("field") == "foo", (st, js))
st, js, _ = e02.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": "2026-06-26", "end_date": "2026-06-26", "reason": "未知字段测试", "extra": 1}, csrf=e02.csrf)
check("未知请求字段 -> 422", st == 422 and js.get("code") == "INVALID_FIELD" and js.get("field") == "extra", (st, js))
st, js, _ = admin.request("POST", "/departments", {"name": "验收测试部"}, csrf=admin.csrf)
dep_id = js.get("data", {}).get("id") if isinstance(js, dict) else None
check("新增部门", st == 201 and dep_id and js["data"].get("name") == "验收测试部", (st, js))
st, js, _ = admin.request("POST", "/departments", {"name": "验收测试部"}, csrf=admin.csrf)
check("部门重名 -> 409", st == 409, (st, js))
st, js, _ = admin.request("GET", "/departments")
check("部门列表为数组且含新增", st == 200 and isinstance(js.get("data"), list) and any(x["id"] == dep_id and x["name"] == "验收测试部" for x in js["data"]), js.get("data"))
st, js, _ = admin.request("GET", "/calendar?month=2026-13")
check("非法 month -> 422", st == 422, (st, js))
st, js, _ = e01.request("GET", "/attendance/day?date=2026-06-31")
check("非法 date -> 422", st == 422, (st, js))
st, js, _ = admin.request("GET", "/employees?department_id=abc")
check("非法 department_id -> 422", st == 422, (st, js))

print("\n=== T18 A16 全月已批假 D=0 ===")
CURRENT_CASE = "A16"
clock("2026-06-13T10:00:00+08:00")
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-08"}, csrf=admin.csrf)
check("初始化 2026-08 日历（供整月假）", st == 200 and js["data"].get("created") == 31 and js["data"].get("kept") == 0, (st, js))
st, js, _ = admin.request("POST", "/employees", {"employee_no": "E77", "name": "全月假测试", "department_id": "1", "hire_date": "2026-06-08", "username": "e77", "password": "Emp@123456"}, csrf=admin.csrf)
e77_id = js.get("data", {}).get("id") if isinstance(js, dict) else None
check("创建 E77（2026-06-08 入职，用于整月假）", st == 201 and e77_id, (st, js))
e77 = login_ok("e77", "e77", "Emp@123456")
weekdays = [datetime.date(2026, 8, day).isoformat() for day in range(1, 32) if datetime.date(2026, 8, day).weekday() < 5]
all_ok = True
detail = ""
for wd in weekdays:
    st, js, _ = e77.request("POST", "/requests", {"kind": "LEAVE", "leave_type": "PERSONAL", "start_date": wd, "end_date": wd, "reason": "整月已批假测试"}, csrf=e77.csrf)
    if st != 201:
        all_ok = False; detail = f"{wd} submit {st} {js}"; break
    rid = js["data"]["id"]
    st, js, _ = admin.request("POST", f"/requests/{rid}/review", {"decision": "APPROVED", "comment": "准假"}, csrf=admin.csrf)
    if st != 200 or js["data"].get("status") != "APPROVED":
        all_ok = False; detail = f"{wd} approve {st} {js}"; break
check(f"E77 整月 {len(weekdays)} 个工作日全部批准整日假", all_ok and len(weekdays) == 21, detail)
clock("2026-09-01T10:00:00+08:00")
st, js, _ = admin.request("GET", f"/reports/monthly?month=2026-08&employee_id={e77_id}")
r = (js.get("data", {}).get("rows") or [{}])[0] if isinstance(js, dict) else {}
check("全月已批假：D=0 -> complete_rate 为 null", st == 200 and r.get("work_days") == 21 and r.get("leave_days") == 21 and r.get("expected_days") == 0 and r.get("complete_days") == 0 and r.get("complete_rate") is None and r.get("absent_days") == 0, (st, r))

print("\n=== T19 A18 日志敏感值（全量日志） ===")
CURRENT_CASE = "A18"
if ARGS.server_log:
    log = open(ARGS.server_log, encoding="utf-8", errors="replace").read()
    for secret in ["Admin@12345", "Emp@123456", "Test@123456", "X-CSRF-Token", "attendance_session=", "测试 <b>标签</b>"]:
        check(f"服务日志不含敏感值/正文：{secret[:18]}", secret not in log, "")
else:
    check("提供 --server-log 以检查日志敏感值", False, "未传 --server-log")

CURRENT_CASE = "A21"
print("\n=== T19b A21 日历初始化按内置节假日数据 ===")
clock("2026-09-01T10:00:00+08:00")


def cal_days(month):
    st_, js_, _ = admin.request("GET", f"/calendar?month={month}")
    days_ = {x["work_date"]: x for x in js_.get("data", {}).get("days", [])} if st_ == 200 else {}
    return st_, days_, js_


# --- 2027-01：元旦 01-01..03 休息；01-31（周日）春节调休上班 ---
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2027-01"}, csrf=admin.csrf)
check("A21 初始化 2027-01 created=31 kept=0", st == 200 and js["data"].get("created") == 31 and js["data"].get("kept") == 0, (st, js))
st, d, js = cal_days("2027-01")
check("A21 2027-01-01..03 元旦休息且 note 为 NULL",
      st == 200 and all(d.get(x, {}).get("is_workday") is False and d.get(x, {}).get("note") is None for x in ("2027-01-01", "2027-01-02", "2027-01-03")),
      {x: d.get(x) for x in ("2027-01-01", "2027-01-02", "2027-01-03")})
check("A21 2027-01-31（周日）春节调休上班且 note 为 NULL",
      d.get("2027-01-31", {}).get("is_workday") is True and d.get("2027-01-31", {}).get("note") is None, d.get("2027-01-31"))
check("A21 2027-01-04 普通周一工作、01-30 周六休息",
      d.get("2027-01-04", {}).get("is_workday") is True and d.get("2027-01-30", {}).get("is_workday") is False,
      (d.get("2027-01-04"), d.get("2027-01-30")))

# --- 2026-10：国庆 10-01..07 休息；10-10（周六）调休上班 ---
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-10"}, csrf=admin.csrf)
check("A21 初始化 2026-10 created=31 kept=0", st == 200 and js["data"].get("created") == 31 and js["data"].get("kept") == 0, (st, js))
st, d, js = cal_days("2026-10")
check("A21 2026-10-01..07 国庆休息且 note 为 NULL",
      st == 200 and all(d.get(x, {}).get("is_workday") is False and d.get(x, {}).get("note") is None for x in [f"2026-10-{i:02d}" for i in range(1, 8)]),
      {x: d.get(x) for x in [f"2026-10-{i:02d}" for i in range(1, 8)] if d.get(x, {}).get("is_workday") is not False or d.get(x, {}).get("note") is not None})
check("A21 2026-10-10（周六）国庆调休上班且 note 为 NULL",
      d.get("2026-10-10", {}).get("is_workday") is True and d.get("2026-10-10", {}).get("note") is None, d.get("2026-10-10"))
check("A21 2026-10-08 周四工作、10-11 周日休息",
      d.get("2026-10-08", {}).get("is_workday") is True and d.get("2026-10-11", {}).get("is_workday") is False,
      (d.get("2026-10-08"), d.get("2026-10-11")))

# --- 重复初始化保留人工调整 ---
st, js, _ = admin.request("PATCH", "/calendar/2026-10-08", {"is_workday": False, "note": "A21 人工调整"}, csrf=admin.csrf)
check("A21 人工调整 2026-10-08 为休息（带说明）", st == 200 and js["data"].get("is_workday") is False and js["data"].get("note") == "A21 人工调整", (st, js))
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2026-10"}, csrf=admin.csrf)
check("A21 重复初始化 2026-10 created=0 kept=31", st == 200 and js["data"].get("created") == 0 and js["data"].get("kept") == 31, (st, js))
st, d, js = cal_days("2026-10")
check("A21 人工调整未被覆盖（10-08 休息+说明；10-10 调休上班仍保留；自动行 note 为 NULL）",
      d.get("2026-10-08", {}).get("is_workday") is False and d.get("2026-10-08", {}).get("note") == "A21 人工调整"
      and d.get("2026-10-10", {}).get("is_workday") is True and d.get("2026-10-10", {}).get("note") is None
      and d.get("2026-10-01", {}).get("is_workday") is False and d.get("2026-10-01", {}).get("note") is None,
      (d.get("2026-10-08"), d.get("2026-10-10"), d.get("2026-10-01")))

# --- 无数据年份 2099-01：整年回退周末规则并记警告 ---
st, js, _ = admin.request("POST", "/calendar/init", {"month": "2099-01"}, csrf=admin.csrf)
check("A21 初始化无数据年份 2099-01 created=31 kept=0", st == 200 and js["data"].get("created") == 31 and js["data"].get("kept") == 0, (st, js))
st, d, js = cal_days("2099-01")
check("A21 2099-01 回退周末规则（01-01 周四工作、01-03 周六与 01-04 周日休息、01-05 周一工作），note 为 NULL",
      st == 200 and d.get("2099-01-01", {}).get("is_workday") is True and d.get("2099-01-03", {}).get("is_workday") is False
      and d.get("2099-01-04", {}).get("is_workday") is False and d.get("2099-01-05", {}).get("is_workday") is True
      and all(x.get("note") is None for x in d.values()),
      (d.get("2099-01-01"), d.get("2099-01-03"), d.get("2099-01-04"), d.get("2099-01-05")))
if ARGS.server_log:
    log = open(ARGS.server_log, encoding="utf-8", errors="replace").read()
    warn_lines = [ln for ln in log.splitlines() if "2099" in ln and ("holiday" in ln.lower() or "节假日" in ln or "WARN" in ln)]
    check("A21 2099 年节假日数据缺失已记录警告日志", len(warn_lines) >= 1, "服务日志中未见含 2099 的 holiday/WARN 告警行")

print("\n=== SUMMARY ===")
failed = [r for r in RESULTS if not r["pass"]]
by_case = {}
for r in RESULTS:
    c = by_case.setdefault(r["case"], {"pass": 0, "fail": 0})
    c["pass" if r["pass"] else "fail"] += 1
for k in sorted(by_case):
    print(f"  {k}: pass={by_case[k]['pass']} fail={by_case[k]['fail']}")
print(f"total={len(RESULTS)} pass={len(RESULTS)-len(failed)} fail={len(failed)}")
for r in failed:
    print("FAILED:", r["case"], r["name"], "::", r["detail"][:300])
if ARGS.out:
    os.makedirs(os.path.dirname(os.path.abspath(ARGS.out)), exist_ok=True)
    with open(ARGS.out, "w", encoding="utf-8") as f:
        json.dump({"base": BASE, "generated_at": datetime.datetime.now().isoformat(timespec="seconds"),
                   "total": len(RESULTS), "pass": len(RESULTS) - len(failed), "fail": len(failed),
                   "by_case": by_case, "results": RESULTS}, f, ensure_ascii=False, indent=1)
sys.exit(1 if failed else 0)
