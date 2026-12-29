#!/usr/bin/env python3
"""日历初始化节假日规则自测（docs/02 R1 / docs/06 A21 的后端部分）。

前置：
  * 服务以 ATTENDANCE_ENV=test 启动（时钟文件停在 2026-06-13 或更早，保证 2027-01 可人工调整）；
  * 服务从仓库根目录启动，默认读取 `data/holidays/`（或通过 ATTENDANCE_HOLIDAY_DIR 指定）；
  * 目标库是演示库；脚本使用月份 2027-01、2026-10、2099-01、2099-02，要求这些月份未初始化，
    或提供 ATTENDANCE_TEST_DB_* 让脚本先删除这些月份的日历行（仅测试库使用）。

用法：
  ATTENDANCE_BASE_URL=http://127.0.0.1:18080 python3 backend/tests/holiday_test.py
  可选：ATTENDANCE_TEST_DB_HOST/PORT/NAME/ADMIN_USER/ADMIN_PASSWORD（同 api_test.py）
"""
from __future__ import annotations

import http.client
import json
import os
import subprocess
import sys
import urllib.parse

BASE = os.environ.get("ATTENDANCE_BASE_URL", "http://127.0.0.1:18080")
DB_HOST = os.environ.get("ATTENDANCE_TEST_DB_HOST", "127.0.0.1")
DB_PORT = os.environ.get("ATTENDANCE_TEST_DB_PORT", "")
DB_NAME = os.environ.get("ATTENDANCE_TEST_DB_NAME", "attendance")
DB_USER = os.environ.get("ATTENDANCE_TEST_DB_ADMIN_USER", "att_admin")
DB_PASSWORD = os.environ.get("ATTENDANCE_TEST_DB_ADMIN_PASSWORD", "")
DB_AVAILABLE = bool(DB_PORT and DB_PASSWORD)

TEST_MONTHS = ["2027-01", "2026-10", "2099-01"]
PASSED = 0
FAILED: list[str] = []


def check(cond: bool, name: str, extra: object = None) -> None:
    global PASSED
    if cond:
        PASSED += 1
    else:
        FAILED.append(name)
        print(f"FAIL: {name}" + (f" | {extra}" if extra is not None else ""))


def eq(actual, expected, name: str) -> None:
    check(actual == expected, name, f"expected={expected!r} actual={actual!r}")


def db_exec(sql: str) -> None:
    env = os.environ.copy()
    env["MYSQL_PWD"] = DB_PASSWORD
    subprocess.run(
        ["mysql", "--protocol=TCP", f"-h{DB_HOST}", f"-P{DB_PORT}", f"-u{DB_USER}",
         "-D", DB_NAME, "-e", sql],
        check=True, env=env, stdout=subprocess.DEVNULL,
    )


class Client:
    def __init__(self) -> None:
        self.cookie: str | None = None
        self.csrf = ""

    def request(self, method: str, path: str, body=None, *, csrf: bool = True):
        u = urllib.parse.urlsplit(BASE)
        conn = http.client.HTTPConnection(u.hostname, u.port or 80, timeout=30)
        headers = {"Host": u.netloc, "Origin": BASE}
        data = None
        if body is not None:
            data = json.dumps(body, ensure_ascii=False).encode()
            headers["Content-Type"] = "application/json"
        if self.cookie:
            headers["Cookie"] = f"attendance_session={self.cookie}"
        if csrf and self.csrf and method != "GET":
            headers["X-CSRF-Token"] = self.csrf
        conn.request(method, path, body=data, headers=headers)
        resp = conn.getresponse()
        raw = resp.read()
        status = resp.status
        set_cookie = resp.getheader("Set-Cookie")
        conn.close()
        if set_cookie and set_cookie.startswith("attendance_session="):
            self.cookie = set_cookie.split(";", 1)[0].split("=", 1)[1]
        parsed = json.loads(raw.decode()) if raw else None
        if isinstance(parsed, dict) and isinstance(parsed.get("data"), dict) \
                and "csrf_token" in parsed["data"]:
            self.csrf = parsed["data"]["csrf_token"]
        return status, parsed

    def login(self, username: str, password: str):
        return self.request("POST", "/api/v1/session",
                            {"username": username, "password": password}, csrf=False)


def calendar(admin: Client, month: str) -> dict[str, dict]:
    st, j = admin.request("GET", f"/api/v1/calendar?month={month}")
    assert st == 200, (st, j)
    return {d["work_date"]: d for d in j["data"]["days"]}


def init(admin: Client, month: str):
    return admin.request("POST", "/api/v1/calendar/init", {"month": month})


def main() -> int:
    admin = Client()
    st, j = admin.login("admin", os.environ.get("ATTENDANCE_ADMIN_PASSWORD", "Admin@12345"))
    if st != 200:
        print(f"管理员登录失败：{st} {j}")
        return 2

    # 准备：测试月份必须为空（或通过 DB 管理员清理）
    for month in TEST_MONTHS:
        st, j = admin.request("GET", f"/api/v1/calendar?month={month}")
        if st == 200 and j["data"]["days"]:
            if DB_AVAILABLE:
                db_exec(f"DELETE FROM work_calendar WHERE work_date >= '{month}-01' "
                        f"AND work_date < DATE_ADD('{month}-01', INTERVAL 1 MONTH)")
            else:
                print(f"FAIL: 月份 {month} 已有日历行；请重置演示库或提供 ATTENDANCE_TEST_DB_* 供清理")
                return 2
        st, j = admin.request("GET", f"/api/v1/calendar?month={month}")
        eq(len(j["data"]["missing_dates"]), 31, f"{month} 初始化前为空")

    # A21：2027-01 元旦休息、2027-01-31 周日调休上班
    st, j = init(admin, "2027-01")
    eq((st, j["data"]["created"], j["data"]["kept"]), (200, 31, 0), "初始化 2027-01")
    days = calendar(admin, "2027-01")
    for d in ("2027-01-01", "2027-01-02", "2027-01-03"):
        eq(days[d]["is_workday"], False, f"{d} 元旦休息")
    eq(days["2027-01-31"]["is_workday"], True, "2027-01-31 周日春节调休上班")
    eq(days["2027-01-04"]["is_workday"], True, "2027-01-04 周一无记录按周末规则为工作日")
    eq([d["note"] for d in days.values() if d["note"] is not None], [], "2027-01 自动行 note 全为 NULL")

    # A21：2026-10 国庆 1–7 日休息、10-10 周六调休上班
    st, j = init(admin, "2026-10")
    eq((st, j["data"]["created"], j["data"]["kept"]), (200, 31, 0), "初始化 2026-10")
    days = calendar(admin, "2026-10")
    for day in range(1, 8):
        eq(days[f"2026-10-{day:02d}"]["is_workday"], False, f"2026-10-{day:02d} 国庆休息")
    eq(days["2026-10-10"]["is_workday"], True, "2026-10-10 周六国庆调休上班")
    eq(days["2026-10-08"]["is_workday"], True, "2026-10-08 周四无记录为工作日")
    eq(days["2026-10-11"]["is_workday"], False, "2026-10-11 周日无记录为休息")
    eq([d["note"] for d in days.values() if d["note"] is not None], [], "2026-10 自动行 note 全为 NULL")

    # A21：无数据年份 2099-01 整年回退周末规则
    st, j = init(admin, "2099-01")
    eq((st, j["data"]["created"], j["data"]["kept"]), (200, 31, 0), "初始化 2099-01")
    days = calendar(admin, "2099-01")
    eq(days["2099-01-01"]["is_workday"], True, "2099-01-01 周四（无数据）工作日")
    eq(days["2099-01-03"]["is_workday"], False, "2099-01-03 周六（无数据）休息")
    eq(days["2099-01-04"]["is_workday"], False, "2099-01-04 周日（无数据）休息")
    eq(days["2099-01-05"]["is_workday"], True, "2099-01-05 周一（无数据）工作日")
    eq([d["note"] for d in days.values() if d["note"] is not None], [], "2099-01 自动行 note 全为 NULL")

    # A21：重复初始化保留人工调整、不覆盖已有行
    st, j = admin.request("PATCH", "/api/v1/calendar/2027-01-04",
                          {"is_workday": False, "note": "人工调整测试"})
    eq(st, 200, "人工调整 2027-01-04 为休息（需时钟早于 2027-01-03）")
    st, j = init(admin, "2027-01")
    eq((st, j["data"]["created"], j["data"]["kept"]), (200, 0, 31), "重复初始化 2027-01 只补缺")
    days = calendar(admin, "2027-01")
    eq((days["2027-01-04"]["is_workday"], days["2027-01-04"]["note"]),
       (False, "人工调整测试"), "重复初始化保留人工调整与说明")
    eq(days["2027-01-01"]["is_workday"], False, "重复初始化不影响放假日")
    eq(days["2027-01-31"]["is_workday"], True, "重复初始化不影响调休上班日")

    # 重复初始化只补缺：删掉 10-08 后再初始化，按规则补回且 note 为 NULL
    if DB_AVAILABLE:
        db_exec("DELETE FROM work_calendar WHERE work_date = '2026-10-08'")
        st, j = init(admin, "2026-10")
        eq((st, j["data"]["created"], j["data"]["kept"]), (200, 1, 30), "缺失日重新初始化补 1 天")
        days = calendar(admin, "2026-10")
        eq((days["2026-10-08"]["is_workday"], days["2026-10-08"]["note"]),
           (True, None), "补齐的缺失日按周末规则生成且 note 为 NULL")
    else:
        print("SKIP: 未配置 ATTENDANCE_TEST_DB_PORT/ADMIN_PASSWORD，跳过缺失日补缺用例")

    # 清理人工调整，避免影响后续把 2027-01 当作自由月份的测试
    st, _ = admin.request("PATCH", "/api/v1/calendar/2027-01-04",
                          {"is_workday": True, "note": "恢复默认"})
    eq(st, 200, "恢复 2027-01-04 为工作日")

    print(f"holiday_test: {PASSED} passed, {len(FAILED)} failed")
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
