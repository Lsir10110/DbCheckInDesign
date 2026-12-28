#!/usr/bin/env python3
"""A01 重启持久化与会话失效检查（由 acceptance/run_acceptance.sh 编排）。

  pre : e01 登录，保存会话 Cookie 与申请总数
  post: 服务以同一库/同一二进制重启后，旧 Cookie 必须 401 SESSION_EXPIRED，
        重新登录后数据仍在（申请总数一致）
"""
import argparse
import http.cookiejar
import json
import sys
import urllib.error
import urllib.request


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--base", required=True)
    p.add_argument("--state", required=True)
    p.add_argument("--phase", choices=["pre", "post"], required=True)
    a = p.parse_args()
    base = a.base.rstrip("/")
    api = base + "/api/v1"

    def call(method, path, body=None, cookie=None, csrf=None):
        h = {"Accept": "application/json"}
        if cookie:
            h["Cookie"] = cookie
        if csrf:
            h["X-CSRF-Token"] = csrf
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        if method != "GET":
            h["Origin"] = base
        req = urllib.request.Request(api + path, data=data, headers=h, method=method)
        try:
            resp = urllib.request.urlopen(req, timeout=15)
            return resp.status, resp.read().decode(), dict(resp.headers)
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode(), dict(e.headers)

    def login(user, pw):
        cj = http.cookiejar.CookieJar()
        op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
        body = json.dumps({"username": user, "password": pw}).encode()
        req = urllib.request.Request(api + "/session", data=body, method="POST",
                                     headers={"Content-Type": "application/json", "Origin": base,
                                              "Accept": "application/json"})
        try:
            resp = op.open(req, timeout=15)
            js = json.loads(resp.read().decode())
            cookie = "; ".join(f"{c.name}={c.value}" for c in cj)
            return resp.status, js, cookie
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode()), ""

    failed = []

    def check(name, cond, detail=""):
        print(("PASS  " if cond else "FAIL  ") + name + ("" if cond else " :: " + str(detail)[:300]))
        if not cond:
            failed.append(name)

    if a.phase == "pre":
        st, js, cookie = login("e01", "Emp@123456")
        check("重启前 e01 登录成功", st == 200 and cookie, (st, js))
        st, txt, _ = call("GET", "/requests", cookie=cookie)
        total = None
        if st == 200:
            total = json.loads(txt).get("data", {}).get("total")
        check("重启前可读取申请列表", st == 200 and isinstance(total, int), (st, txt[:200]))
        st, txt, _ = call("GET", "/attendance/day?date=2026-06-10", cookie=cookie)
        day = json.loads(txt).get("data", {}) if st == 200 else {}
        saved = {"cookie": cookie, "request_total": total,
                 "day10": {k: day.get(k) for k in ("day_status", "raw_in", "raw_out", "effective_out", "out_source", "out_request_id")},
                 "csrf": js.get("data", {}).get("csrf_token") if isinstance(js, dict) else None}
        with open(a.state, "w", encoding="utf-8") as f:
            json.dump(saved, f)
        print("saved state; request_total =", total, "; day10 =", saved["day10"])
    else:
        saved = json.load(open(a.state, encoding="utf-8"))
        st, txt, _ = call("GET", "/session", cookie=saved["cookie"])
        js = json.loads(txt) if txt else {}
        check("重启后旧 Cookie -> 401 SESSION_EXPIRED", st == 401 and js.get("code") == "SESSION_EXPIRED", (st, txt[:200]))
        st, js, cookie = login("e01", "Emp@123456")
        check("重启后重新登录成功", st == 200 and cookie, (st, js))
        st, txt, _ = call("GET", "/requests", cookie=cookie)
        data = json.loads(txt).get("data", {}) if st == 200 else {}
        check("重启后数据仍在（申请总数一致）", st == 200 and data.get("total") == saved.get("request_total"),
              (st, data.get("total"), saved.get("request_total")))
        st, txt, _ = call("GET", "/attendance/day?date=2026-06-10", cookie=cookie)
        day = json.loads(txt).get("data", {}) if st == 200 else {}
        day10 = {k: day.get(k) for k in ("day_status", "raw_in", "raw_out", "effective_out", "out_source", "out_request_id")}
        check("重启后 6/10 日详情与重启前一致（原始卡/有效卡/来源保留）", st == 200 and day10 == saved.get("day10"),
              (st, day10, saved.get("day10")))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
