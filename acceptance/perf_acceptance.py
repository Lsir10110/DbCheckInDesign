#!/usr/bin/env python3
"""A19 端到端性能验收（100 人 × 12 个月数据，HTTP 全员月报 20 次）。

前置：acceptance/run_acceptance.sh 已装载 attendance_perf 并在 perf 端口启动
连接该库的后端服务（测试时钟 2026-12-31，使 2026-06 为完整历史月）。
判定：预热 5 次后连续 20 次 GET /reports/monthly?month=2026-06，升序第 19 个 ≤ 1 秒。
"""
import argparse
import datetime
import json
import os
import statistics
import sys
import time
import urllib.error
import urllib.request
import http.cookiejar


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--base", default=os.environ.get("ACC_PERF_BASE", "http://127.0.0.1:18182"))
    p.add_argument("--month", default="2026-06")
    p.add_argument("--out", default="")
    a = p.parse_args()
    base = a.base.rstrip("/")
    api = base + "/api/v1"
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    def call(method, path, body=None, csrf=None):
        h = {"Accept": "application/json", "Origin": base}
        if csrf:
            h["X-CSRF-Token"] = csrf
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        req = urllib.request.Request(api + path, data=data, headers=h, method=method)
        t0 = time.monotonic()
        try:
            resp = op.open(req, timeout=30)
            st, txt = resp.status, resp.read().decode()
        except urllib.error.HTTPError as e:
            st, txt = e.code, e.read().decode()
        return st, txt, time.monotonic() - t0

    st, txt, _ = call("POST", "/session", {"username": "admin", "password": "Admin@12345"})
    if st != 200:
        print("FAIL admin login", st, txt[:200])
        sys.exit(1)
    csrf = json.loads(txt)["data"]["csrf_token"]
    path = f"/reports/monthly?month={a.month}"
    for _ in range(5):
        st, txt, _ = call("GET", path)
        if st != 200:
            print("FAIL warmup", st, txt[:200])
            sys.exit(1)
    rep = json.loads(txt)["data"]
    rows = len(rep.get("rows", []))
    cutoff = rep.get("cutoff_date")
    times = []
    for _ in range(20):
        st, txt, dt = call("GET", path)
        if st != 200:
            print("FAIL run", st, txt[:200])
            sys.exit(1)
        times.append(dt)
    s = sorted(times)
    p19 = s[18]
    ok = rows == 100 and cutoff == "2026-06-30" and p19 <= 1.0
    result = {
        "base": base, "month": a.month, "rows": rows, "cutoff_date": cutoff,
        "warmup": 5, "runs": 20,
        "times_sec": [round(x, 4) for x in times],
        "min_sec": round(s[0], 4), "median_sec": round(statistics.median(s), 4),
        "mean_sec": round(statistics.mean(s), 4), "p19_sec": round(p19, 4),
        "max_sec": round(s[-1], 4), "target_sec": 1.0,
        "totals": rep.get("totals"), "pass": ok,
        "generated_at": datetime.datetime.now().isoformat(timespec="seconds"),
    }
    print(f"rows={rows} cutoff={cutoff} min={s[0]:.4f}s median={statistics.median(s):.4f}s "
          f"mean={statistics.mean(s):.4f}s p19={p19:.4f}s max={s[-1]:.4f}s")
    print("times(sec):", ", ".join(f"{x:.4f}" for x in times))
    print("A19 第19个耗时 <= 1 秒:", "PASS" if p19 <= 1.0 else "FAIL")
    if a.out:
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        json.dump(result, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
