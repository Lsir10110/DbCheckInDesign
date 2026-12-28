#!/usr/bin/env python3
"""会话闲置过期检查（docs/04：会话闲置 30 分钟失效）。

验收时用 ATTENDANCE_SESSION_IDLE_MINUTES=1 启动一个专用私有实例，以缩短等待：
  立即 GET /session -> 200；等待 65 秒（> 1 分钟）-> 401 SESSION_EXPIRED；重新登录 -> 200。
逻辑与默认 30 分钟一致（按每次请求的 last_seen 判定）。
"""
import argparse
import http.cookiejar
import json
import sys
import time
import urllib.error
import urllib.request


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--base", required=True)
    p.add_argument("--wait", type=int, default=65)
    p.add_argument("--out", default="")
    a = p.parse_args()
    base = a.base.rstrip("/")
    api = base + "/api/v1"
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    def call(method, path, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        h = {"Accept": "application/json", "Origin": base}
        if data is not None:
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        req = urllib.request.Request(api + path, data=data, headers=h, method=method)
        try:
            resp = op.open(req, timeout=15)
            return resp.status, resp.read().decode()
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode()

    results = []

    def check(name, cond, detail=""):
        results.append({"name": name, "pass": bool(cond), "detail": "" if cond else str(detail)[:400]})
        print(("PASS  " if cond else "FAIL  ") + name + ("" if cond else " :: " + str(detail)[:200]))

    st, txt = call("POST", "/session", {"username": "e01", "password": "Emp@123456"})
    csrf = json.loads(txt)["data"]["csrf_token"] if st == 200 else ""
    check("登录成功", st == 200 and csrf, (st, txt[:200]))
    st, txt = call("GET", "/session")
    check("闲置前 GET /session = 200", st == 200, (st, txt[:150]))
    # 期间再发一次请求，刷新 last_seen，然后等待超过 1 分钟
    time.sleep(a.wait)
    st, txt = call("GET", "/session")
    js = json.loads(txt) if txt else {}
    check(f"闲置 {a.wait} 秒后 GET /session -> 401 SESSION_EXPIRED", st == 401 and js.get("code") == "SESSION_EXPIRED", (st, txt[:200]))
    st, txt = call("GET", "/attendance/month?month=2026-06")
    js = json.loads(txt) if txt else {}
    check("闲置后业务接口同样 401", st == 401 and js.get("code") == "SESSION_EXPIRED", (st, txt[:200]))
    st, txt = call("POST", "/session", {"username": "e01", "password": "Emp@123456"})
    check("闲置后重新登录 = 200", st == 200, (st, txt[:200]))
    st, txt = call("GET", "/session")
    check("新会话 GET /session = 200", st == 200, (st, txt[:200]))
    failed = [r for r in results if not r["pass"]]
    print(f"total={len(results)} pass={len(results) - len(failed)} fail={len(failed)}")
    if a.out:
        json.dump({"base": base, "idle_minutes_tested": 1, "waited_sec": a.wait,
                   "total": len(results), "pass": len(results) - len(failed),
                   "fail": len(failed), "results": results}, open(a.out, "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
