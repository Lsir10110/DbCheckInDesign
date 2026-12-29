#!/usr/bin/env python3
"""A21 补充检查：ATTENDANCE_HOLIDAY_DIR 覆盖、损坏年份回退与告警日志。

由 acceptance/run_acceptance.sh 启动一个指向临时节假日目录的私有后端后调用。
使用独立年份 2030-01（自定义数据）与 2031-01（损坏文件）避免与其它用例交叉。
"""
import argparse
import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.request


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--base", required=True)
    p.add_argument("--log", required=True)
    p.add_argument("--out", default="")
    return p.parse_args()


ARGS = parse_args()
BASE = ARGS.base.rstrip("/")
API = BASE + "/api/v1"
RESULTS = []


def check(name, cond, detail=""):
    RESULTS.append({"name": name, "pass": bool(cond), "detail": "" if cond else str(detail)[:800]})
    print(("PASS  " if cond else "FAIL  ") + name + ("" if cond else " :: " + str(detail)[:500]))


class Client:
    def __init__(self):
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self.csrf = None

    def request(self, method, path, body=None, csrf=None):
        h = {"Accept": "application/json", "Origin": BASE}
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
            st, text = resp.status, resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            st, text = e.code, e.read().decode("utf-8", "replace")
        try:
            js = json.loads(text) if text else None
        except Exception:
            js = text
        return st, js


def main():
    admin = Client()
    st, js = admin.request("POST", "/session", {"username": "admin", "password": "Admin@12345"}, csrf=False)
    check("管理员登录", st == 200 and js["data"].get("role") == "ADMIN", (st, js))
    admin.csrf = js["data"]["csrf_token"]

    # 2030-01：自定义目录把周二 01-01 设为休息、周六 01-05 设为上班
    st, js = admin.request("POST", "/calendar/init", {"month": "2030-01"}, csrf=admin.csrf)
    check("ATTENDANCE_HOLIDAY_DIR 覆盖：初始化 2030-01 created=31 kept=0",
          st == 200 and js["data"].get("created") == 31 and js["data"].get("kept") == 0, (st, js))
    st, js = admin.request("GET", "/calendar?month=2030-01")
    days = {x["work_date"]: x for x in js.get("data", {}).get("days", [])} if st == 200 else {}
    check("自定义 2030-01-01（周二）按 isOffDay=true 为休息且 note=NULL",
          days.get("2030-01-01", {}).get("is_workday") is False and days.get("2030-01-01", {}).get("note") is None,
          days.get("2030-01-01"))
    check("自定义 2030-01-05（周六）按 isOffDay=false 为上班且 note=NULL",
          days.get("2030-01-05", {}).get("is_workday") is True and days.get("2030-01-05", {}).get("note") is None,
          days.get("2030-01-05"))
    check("自定义年份无记录日期回退周末规则（01-02 周三上班、01-06 周日休息）",
          days.get("2030-01-02", {}).get("is_workday") is True and days.get("2030-01-06", {}).get("is_workday") is False,
          (days.get("2030-01-02"), days.get("2030-01-06")))

    # 2031-01：损坏的年份文件整年回退周末规则
    st, js = admin.request("POST", "/calendar/init", {"month": "2031-01"}, csrf=admin.csrf)
    check("损坏年份文件：初始化 2031-01 created=31 kept=0",
          st == 200 and js["data"].get("created") == 31 and js["data"].get("kept") == 0, (st, js))
    st, js = admin.request("GET", "/calendar?month=2031-01")
    days = {x["work_date"]: x for x in js.get("data", {}).get("days", [])} if st == 200 else {}
    check("损坏文件整年回退周末规则（2031-01-01 周三上班、2031-01-04 周六休息），note=NULL",
          days.get("2031-01-01", {}).get("is_workday") is True
          and days.get("2031-01-04", {}).get("is_workday") is False
          and all(x.get("note") is None for x in days.values()),
          (days.get("2031-01-01"), days.get("2031-01-04")))

    log = open(ARGS.log, encoding="utf-8", errors="replace").read()
    check("损坏文件回退时输出 [warn] 告警（含 2031 与“无法解析”）",
          "[warn]" in log and "2031" in log and "无法解析" in log, log[-400:])
    check("已成功解析的 2030 年不产生节假日告警",
          "[warn] 节假日数据文件" not in "\n".join(x for x in log.splitlines() if "2030" in x), "")

    failed = [r for r in RESULTS if not r["pass"]]
    print(f"total={len(RESULTS)} pass={len(RESULTS) - len(failed)} fail={len(failed)}")
    if ARGS.out:
        os.makedirs(os.path.dirname(os.path.abspath(ARGS.out)), exist_ok=True)
        with open(ARGS.out, "w", encoding="utf-8") as f:
            json.dump({"base": BASE, "total": len(RESULTS), "pass": len(RESULTS) - len(failed),
                       "fail": len(failed), "results": RESULTS}, f, ensure_ascii=False, indent=1)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
