#!/usr/bin/env bash
# acceptance/run_acceptance.sh — 全量验收编排（docs/06 A01–A26：数据库 / API / 节假日初始化 / 性能 / P0 扩展 / 前端接入）
#
# 说明：
#  - 完全使用隔离环境：独立 MySQL 目录/端口（默认 /tmp/att-acceptance-mysql:3317）、
#    私有后端端口（API 18181 / 性能 18182），不触碰团队共享的 3307 与 8080。
#  - 运行结束默认停止私有服务与私有 MySQL；ACC_KEEP_RUNNING=1 可保留现场排查。
#  - 证据（构建日志、数据库自检、验收 JSON/日志、截图）写入 acceptance/evidence/<时间戳>/。
#  - 需要：g++/make、MySQL 8（本机 mysqld）、Python 3、Node（Playwright 模块；默认
#    /home/lsir/.local/share/pnpm/global/5/node_modules/playwright，可用 PLAYWRIGHT_MODULE 覆盖；
#    Chromium 系统库默认取 /home/lsir/.local/share/oj-playwright/usr/lib/x86_64-linux-gnu，
#    可用 PLAYWRIGHT_LIBS 覆盖）、mysql 客户端。
#
# 用法：
#   bash acceptance/run_acceptance.sh
#   ACC_EVIDENCE_DIR=acceptance/evidence/final bash acceptance/run_acceptance.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ACC_DB_DIR="${ACC_DB_DIR:-/tmp/att-acceptance-mysql}"
ACC_DB_PORT="${ACC_DB_PORT:-3317}"
ACC_API_PORT="${ACC_API_PORT:-18181}"
ACC_PERF_PORT="${ACC_PERF_PORT:-18182}"
ACC_IDLE_PORT="${ACC_IDLE_PORT:-18183}"
ACC_HOLIDAY_PORT="${ACC_HOLIDAY_PORT:-18184}"
ACC_CLOCK_DIR="${ACC_CLOCK_DIR:-/tmp/att-acceptance-clock}"
ACC_DB_PASSWORD="${ACC_DB_PASSWORD:-AttendanceApp_2026!}"
ACC_DB_ADMIN_PASSWORD="${ACC_DB_ADMIN_PASSWORD:-AttendanceAdmin_2026!}"
RUN_TS="$(date +%Y%m%d-%H%M%S)"
EVID="${ACC_EVIDENCE_DIR:-$ROOT/acceptance/evidence/$RUN_TS}"
mkdir -p "$EVID" "$EVID/ui" "$ACC_CLOCK_DIR"
SUMMARY="$EVID/SUMMARY.txt"
: > "$SUMMARY"
FAILED=0

api_pid=""
perf_pid=""
idle_pid=""
holiday_pid=""

log_step() { # name status detail
  local name="$1" status="$2" detail="${3:-}"
  printf '%-30s %-4s %s\n' "$name" "$status" "$detail" | tee -a "$SUMMARY"
  [ "$status" = "PASS" ] || FAILED=1
}

cleanup() {
  for pid in "${api_pid:-}" "${perf_pid:-}" "${idle_pid:-}" "${holiday_pid:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  if [ "${ACC_KEEP_RUNNING:-0}" != "1" ]; then
    ATTENDANCE_DEV_DIR="$ACC_DB_DIR" ATTENDANCE_DEV_PORT="$ACC_DB_PORT" \
      bash "$ROOT/db/dev_instance.sh" stop >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

start_server() { # port db clockfile logfile [idle_minutes] -> echoes pid
  local port="$1" db="$2" clockf="$3" logf="$4"
  local extra=()
  if [ -n "${5:-}" ]; then extra=(ATTENDANCE_SESSION_IDLE_MINUTES="$5"); fi
  env "${extra[@]}" ATTENDANCE_ENV=test ATTENDANCE_TEST_NOW_FILE="$clockf" ATTENDANCE_BIND=127.0.0.1 ATTENDANCE_PORT="$port" \
  ATTENDANCE_DB_HOST=127.0.0.1 ATTENDANCE_DB_PORT="$ACC_DB_PORT" ATTENDANCE_DB_NAME="$db" ATTENDANCE_DB_USER=att_app \
  ATTENDANCE_DB_PASSWORD="$ACC_DB_PASSWORD" ATTENDANCE_WEB_ROOT="$ROOT/web/dist" \
  nohup "$ROOT/backend/build/attendance-server" >"$logf" 2>&1 &
  echo $!
}

wait_ready() { # port
  local port="$1" code
  for _ in $(seq 1 60); do
    code="$(curl -s -o /dev/null -w '%{http_code}' -m 2 "http://127.0.0.1:$port/api/v1/session" 2>/dev/null || true)"
    [ "$code" = "401" ] && return 0
    sleep 0.25
  done
  return 1
}

{
  echo "验收时间: $(date -Is)"
  echo "OS: $(uname -sr)"
  echo "g++: $(g++ --version | head -1)"
  echo "MySQL: $(mysql --version)"
  echo "隔离实例: 127.0.0.1:${ACC_DB_PORT}（数据目录 ${ACC_DB_DIR}）"
  echo "服务端口: API ${ACC_API_PORT} / 性能 ${ACC_PERF_PORT}"
  echo "------------------------------"
} >> "$SUMMARY"

# ---------- 1. 构建 ----------
echo "== [1] 构建后端"
if make -C "$ROOT/backend" clean >"$EVID/01-build.log" 2>&1 && make -C "$ROOT/backend" >>"$EVID/01-build.log" 2>&1; then
  log_step "build (make clean && make -C backend)" PASS
else
  log_step "build (make -C backend)" FAIL "见 01-build.log"
  exit 1
fi
{
  echo "backend binary sha256: $(sha256sum "$ROOT/backend/build/attendance-server" | cut -c1-16)"
  echo "web/dist/index.html mtime: $(stat -c '%y' "$ROOT/web/dist/index.html")"
  echo "web/src newer than dist: $(find "$ROOT/web/src" -newer "$ROOT/web/dist/index.html" -type f | wc -l)"
} >> "$SUMMARY"
if [ -f "$ROOT/web/dist/index.html" ]; then
  log_step "frontend dist exists" PASS "$(stat -c '%y' "$ROOT/web/dist/index.html")"
else
  log_step "frontend dist exists" FAIL "缺少 web/dist/index.html"
  exit 1
fi

# ---------- 2. 隔离数据库 + 演示库 ----------
echo "== [2] 初始化隔离数据库（${ACC_DB_DIR} : ${ACC_DB_PORT}）"
if ATTENDANCE_DEV_DIR="$ACC_DB_DIR" ATTENDANCE_DEV_PORT="$ACC_DB_PORT" \
    bash "$ROOT/db/dev_instance.sh" init --reset --demo >"$EVID/02-db-init.log" 2>&1; then
  log_step "db init + demo seed" PASS
else
  log_step "db init + demo seed" FAIL "见 02-db-init.log"
  exit 1
fi

# ---------- 3. 数据库自检（A04/A19-DB/约束/权限/写事务） ----------
echo "== [3] 数据库验证脚本"
if MYSQL_PORT="$ACC_DB_PORT" bash "$ROOT/db/tests/run_all.sh" >"$EVID/03-db-tests.log" 2>&1 \
   && grep -q "ALL DB CHECKS PASSED" "$EVID/03-db-tests.log"; then
  log_step "db/tests/run_all.sh" PASS "种子/视图37 约束103 权限19 写事务4（verify_seed_2026_12 27 未装 seed/05 时 SKIP）"
else
  log_step "db/tests/run_all.sh" FAIL "见 03-db-tests.log"
fi

# ---------- 4. 性能库 + EXPLAIN ----------
echo "== [4] 装载 A19 性能数据与执行计划"
if MYSQL_HOST=127.0.0.1 MYSQL_PORT="$ACC_DB_PORT" MYSQL_ADMIN_SOCKET="$ACC_DB_DIR/run/mysqld.sock" \
    bash "$ROOT/db/tests/load_perf.sh" >"$EVID/04-perf-load.log" 2>&1; then
  log_step "load perf data (100x12)" PASS
else
  log_step "load perf data (100x12)" FAIL "见 04-perf-load.log"
fi
if MYSQL_PWD="$ACC_DB_ADMIN_PASSWORD" mysql --default-character-set=utf8mb4 -h127.0.0.1 -P"$ACC_DB_PORT" \
    -uatt_admin -D attendance_perf -t < "$ROOT/db/tests/explain.sql" >"$EVID/04-explain-perf.txt" 2>&1; then
  log_step "EXPLAIN plans (perf db)" PASS
else
  log_step "EXPLAIN plans (perf db)" FAIL
fi

# ---------- 5. 启动私有服务 ----------
echo "== [5] 启动隔离服务"
printf '2026-06-13T10:00:00+08:00\n' > "$ACC_CLOCK_DIR/clock"
printf '2026-12-31T10:00:00+08:00\n' > "$ACC_CLOCK_DIR/clock-perf"
api_pid="$(start_server "$ACC_API_PORT" attendance "$ACC_CLOCK_DIR/clock" "$EVID/05-server-api.log")"
perf_pid="$(start_server "$ACC_PERF_PORT" attendance_perf "$ACC_CLOCK_DIR/clock-perf" "$EVID/05-server-perf.log")"
idle_pid="$(start_server "$ACC_IDLE_PORT" attendance "$ACC_CLOCK_DIR/clock" "$EVID/05-server-idle.log" 1)"
if wait_ready "$ACC_API_PORT" && wait_ready "$ACC_PERF_PORT" && wait_ready "$ACC_IDLE_PORT"; then
  log_step "private servers started" PASS "api=$ACC_API_PORT perf=$ACC_PERF_PORT idle=$ACC_IDLE_PORT"
else
  log_step "private servers started" FAIL "见 05-server-*.log"
  exit 1
fi
# 会话闲置过期检查在后台等待 65 秒，与其余步骤并行
( python3 "$ROOT/acceptance/session_idle_check.py" --base "http://127.0.0.1:$ACC_IDLE_PORT" --wait 65 \
    --out "$EVID/10-session-idle.json" >"$EVID/10-session-idle.log" 2>&1; echo $? >"$EVID/10-session-idle.status" ) &
IDLE_CHECK_PID=$!

# ---------- 6. API 验收 A01–A19 ----------
echo "== [6] API 验收（A02–A18 + 契约/分页/全月假）"
if python3 "$ROOT/acceptance/api_acceptance.py" --base "http://127.0.0.1:$ACC_API_PORT" \
     --clock-file "$ACC_CLOCK_DIR/clock" --mysql-port "$ACC_DB_PORT" \
     --server-log "$EVID/05-server-api.log" --out "$EVID/06-api-results.json" \
     >"$EVID/06-api-acceptance.log" 2>&1; then
  log_step "API acceptance" PASS "$(grep -E '^total=' "$EVID/06-api-acceptance.log" | tail -1)"
else
  log_step "API acceptance" FAIL "$(grep -E '^total=' "$EVID/06-api-acceptance.log" | tail -1)"
fi

# ---------- 6b. A21 补充：ATTENDANCE_HOLIDAY_DIR 覆盖与损坏年份回退 ----------
echo "== [6b] A21 补充：节假日目录覆盖/损坏年份回退"
ACC_HOLIDAY_FIXTURE="$ACC_CLOCK_DIR/holiday-fixture"
rm -rf "$ACC_HOLIDAY_FIXTURE"; mkdir -p "$ACC_HOLIDAY_FIXTURE"
cat > "$ACC_HOLIDAY_FIXTURE/2030.json" <<'JSON'
{
  "year": 2030,
  "papers": ["acceptance fixture"],
  "days": [
    { "name": "验收测试", "date": "2030-01-01", "isOffDay": true },
    { "name": "验收测试", "date": "2030-01-05", "isOffDay": false }
  ]
}
JSON
printf '{ "year": 2031, "days": [ { "date": "2031-01-01", "isOffDay": tr' > "$ACC_HOLIDAY_FIXTURE/2031.json"
holiday_pid="$(ATTENDANCE_HOLIDAY_DIR="$ACC_HOLIDAY_FIXTURE" bash -c '
  env ATTENDANCE_ENV=test ATTENDANCE_TEST_NOW_FILE="$0" ATTENDANCE_BIND=127.0.0.1 ATTENDANCE_PORT="$1" \
  ATTENDANCE_DB_HOST=127.0.0.1 ATTENDANCE_DB_PORT="$2" ATTENDANCE_DB_NAME=attendance ATTENDANCE_DB_USER=att_app \
  ATTENDANCE_DB_PASSWORD="$3" ATTENDANCE_WEB_ROOT="$4" ATTENDANCE_HOLIDAY_DIR="$5" \
  nohup "$6" >"$7" 2>&1 &
  echo $!' "$ACC_CLOCK_DIR/clock" "$ACC_HOLIDAY_PORT" "$ACC_DB_PORT" "$ACC_DB_PASSWORD" "$ROOT/web/dist" \
  "$ACC_HOLIDAY_FIXTURE" "$ROOT/backend/build/attendance-server" "$EVID/05-server-holiday.log")"
if wait_ready "$ACC_HOLIDAY_PORT" && python3 "$ROOT/acceptance/holiday_dir_check.py" \
     --base "http://127.0.0.1:$ACC_HOLIDAY_PORT" --log "$EVID/05-server-holiday.log" \
     --out "$EVID/06b-holiday-dir.json" >"$EVID/06b-holiday-dir.log" 2>&1; then
  log_step "A21 holiday dir override" PASS "$(grep -E '^total=' "$EVID/06b-holiday-dir.log" | tail -1)"
else
  log_step "A21 holiday dir override" FAIL "见 06b-holiday-dir.log / 05-server-holiday.log"
fi
kill "$holiday_pid" 2>/dev/null; wait "$holiday_pid" 2>/dev/null; holiday_pid=""

# ---------- 7. A01 重启持久化/会话失效 ----------
echo "== [7] A01 重启测试"
if python3 "$ROOT/acceptance/restart_check.py" --base "http://127.0.0.1:$ACC_API_PORT" \
     --state "$EVID/07-restart-state.json" --phase pre >"$EVID/07-a01-restart.log" 2>&1; then
  kill "$api_pid" 2>/dev/null; wait "$api_pid" 2>/dev/null; sleep 0.5
  api_pid="$(start_server "$ACC_API_PORT" attendance "$ACC_CLOCK_DIR/clock" "$EVID/05-server-api-restart.log")"
  if wait_ready "$ACC_API_PORT" && python3 "$ROOT/acceptance/restart_check.py" \
       --base "http://127.0.0.1:$ACC_API_PORT" --state "$EVID/07-restart-state.json" --phase post \
       >>"$EVID/07-a01-restart.log" 2>&1; then
    log_step "A01 restart persistence" PASS
  else
    log_step "A01 restart persistence" FAIL "见 07-a01-restart.log"
  fi
else
  log_step "A01 restart persistence" FAIL "pre 阶段失败，见 07-a01-restart.log"
fi

# ---------- 8. A19 端到端性能 ----------
echo "== [8] A19 性能（100 人月报 20 次）"
if python3 "$ROOT/acceptance/perf_acceptance.py" --base "http://127.0.0.1:$ACC_PERF_PORT" \
     --out "$EVID/08-perf-results.json" >"$EVID/08-perf-acceptance.log" 2>&1; then
  log_step "A19 perf (p19 <= 1s)" PASS "$(grep -E '^rows=' "$EVID/08-perf-acceptance.log" | tail -1)"
else
  log_step "A19 perf (p19 <= 1s)" FAIL "$(grep -E '^rows=' "$EVID/08-perf-acceptance.log" | tail -1)"
fi

# ---------- 8b. 会话闲置过期 ----------
echo "== [8b] 会话闲置过期（ATTENDANCE_SESSION_IDLE_MINUTES=1，等待 65 秒）"
wait "$IDLE_CHECK_PID" 2>/dev/null || true
if [ -f "$EVID/10-session-idle.status" ] && [ "$(cat "$EVID/10-session-idle.status")" = "0" ]; then
  log_step "session idle expiry" PASS "$(grep -E '^total=' "$EVID/10-session-idle.log" | tail -1)"
else
  log_step "session idle expiry" FAIL "见 10-session-idle.log"
fi

# ---------- 8c. P0 扩展（A22–A26）：数据层/迁移演练 + API 验收 ----------
echo "== [8c] P0 扩展验收（A22–A26 与迁移演练）"
kill "$api_pid" 2>/dev/null; wait "$api_pid" 2>/dev/null; sleep 0.5
if ATTENDANCE_DEV_DIR="$ACC_DB_DIR" ATTENDANCE_DEV_PORT="$ACC_DB_PORT" \
    bash "$ROOT/db/dev_instance.sh" init --reset --demo >"$EVID/08c-expansion-db-init.log" 2>&1 && \
   MYSQL_PWD="$ACC_DB_ADMIN_PASSWORD" mysql --default-character-set=utf8mb4 -h127.0.0.1 -P"$ACC_DB_PORT" \
    -uatt_admin -D attendance < "$ROOT/db/seed/05_demo_2026_12.sql" >>"$EVID/08c-expansion-db-init.log" 2>&1; then
  printf '2026-12-28T10:00:00+08:00\n' > "$ACC_CLOCK_DIR/clock"
  api_pid="$(start_server "$ACC_API_PORT" attendance "$ACC_CLOCK_DIR/clock" "$EVID/08c-server-api-expansion.log")"
  if wait_ready "$ACC_API_PORT"; then
    if python3 "$ROOT/acceptance/db_expansion_check.py" --mysql-port "$ACC_DB_PORT" \
         --mysql-socket "$ACC_DB_DIR/run/mysqld.sock" --mysql-password "$ACC_DB_ADMIN_PASSWORD" \
         --out "$EVID/08c-db-expansion.json" >"$EVID/08c-db-expansion.log" 2>&1; then
      log_step "db expansion (schema/migration)" PASS "$(grep -E '^total=' "$EVID/08c-db-expansion.log" | tail -1)"
    else
      log_step "db expansion (schema/migration)" FAIL "见 08c-db-expansion.log"
    fi
    if python3 "$ROOT/acceptance/expansion_acceptance.py" --base "http://127.0.0.1:$ACC_API_PORT" \
         --clock-file "$ACC_CLOCK_DIR/clock" --mysql-port "$ACC_DB_PORT" \
         --mysql-password "$ACC_DB_ADMIN_PASSWORD" \
         --server-log "$EVID/08c-server-api-expansion.log" --out "$EVID/08c-expansion-results.json" \
         >"$EVID/08c-expansion-acceptance.log" 2>&1; then
      log_step "API acceptance expansion (A22-A26)" PASS "$(grep -E '^total=' "$EVID/08c-expansion-acceptance.log" | tail -1)"
    else
      log_step "API acceptance expansion (A22-A26)" FAIL "$(grep -E '^total=' "$EVID/08c-expansion-acceptance.log" | tail -1)"
    fi
  else
    log_step "db expansion (schema/migration)" FAIL "私有服务未就绪，见 08c-server-api-expansion.log"
    log_step "API acceptance expansion (A22-A26)" FAIL "私有服务未就绪，见 08c-server-api-expansion.log"
  fi
else
  log_step "db expansion (schema/migration)" FAIL "扩展演示库重置/装载 seed05 失败，见 08c-expansion-db-init.log"
  log_step "API acceptance expansion (A22-A26)" FAIL "扩展演示库重置/装载 seed05 失败，见 08c-expansion-db-init.log"
fi

# ---------- 9. UI 验收（重置演示库后） ----------
echo "== [9] 前端接入验收（A20，干净演示库）"
kill "$api_pid" 2>/dev/null; wait "$api_pid" 2>/dev/null; sleep 0.5
if ATTENDANCE_DEV_DIR="$ACC_DB_DIR" ATTENDANCE_DEV_PORT="$ACC_DB_PORT" \
    bash "$ROOT/db/dev_instance.sh" init --reset --demo >"$EVID/09-ui-db-reset.log" 2>&1; then
  printf '2026-06-15T10:00:00+08:00\n' > "$ACC_CLOCK_DIR/clock"
  api_pid="$(start_server "$ACC_API_PORT" attendance "$ACC_CLOCK_DIR/clock" "$EVID/05-server-api-ui.log")"
  if wait_ready "$ACC_API_PORT" && \
     ACC_BASE="http://127.0.0.1:$ACC_API_PORT" ACC_CLOCK_FILE="$ACC_CLOCK_DIR/clock" \
     ACC_EVIDENCE_DIR="$EVID/ui" ACC_UI_OUT="$EVID/09-ui-results.json" \
     LD_LIBRARY_PATH="${PLAYWRIGHT_LIBS:-/home/lsir/.local/share/oj-playwright/usr/lib/x86_64-linux-gnu}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
     node "$ROOT/acceptance/ui_acceptance.cjs" >"$EVID/09-ui-acceptance.log" 2>&1; then
    log_step "UI acceptance (A20)" PASS "$(grep -E '^total=' "$EVID/09-ui-acceptance.log" | tail -1)"
  else
    log_step "UI acceptance (A20)" FAIL "$(grep -E '^total=' "$EVID/09-ui-acceptance.log" | tail -1)"
  fi
else
  log_step "UI acceptance (A20)" FAIL "演示库重置失败，见 09-ui-db-reset.log"
fi

# ---------- 9b. 前端工作流阶段4（P0 扩展 UI；seed05 + 2026-12-28） ----------
echo "== [9b] 前端阶段4验收（A22–A26 页面主流程、375/768/1024/1440、键盘/reduced-motion/诊断）"
kill "$api_pid" 2>/dev/null; wait "$api_pid" 2>/dev/null; sleep 0.5
if ATTENDANCE_DEV_DIR="$ACC_DB_DIR" ATTENDANCE_DEV_PORT="$ACC_DB_PORT" \
    bash "$ROOT/db/dev_instance.sh" init --reset --demo >"$EVID/09b-stage4-db-init.log" 2>&1 && \
   MYSQL_PWD="$ACC_DB_ADMIN_PASSWORD" mysql --default-character-set=utf8mb4 -h127.0.0.1 -P"$ACC_DB_PORT" \
    -uatt_admin -D attendance < "$ROOT/db/seed/05_demo_2026_12.sql" >>"$EVID/09b-stage4-db-init.log" 2>&1; then
  printf '2026-12-28T10:00:00+08:00\n' > "$ACC_CLOCK_DIR/clock"
  api_pid="$(start_server "$ACC_API_PORT" attendance "$ACC_CLOCK_DIR/clock" "$EVID/09b-server-stage4.log")"
  if wait_ready "$ACC_API_PORT"; then
    if ACC_BASE="http://127.0.0.1:$ACC_API_PORT" ACC_STAGE4_DIR="$EVID/stage4" \
       LD_LIBRARY_PATH="${PLAYWRIGHT_LIBS:-/home/lsir/.local/share/oj-playwright/usr/lib/x86_64-linux-gnu}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
       node "$ROOT/acceptance/ui_p0_acceptance.cjs" >"$EVID/09b-stage4.log" 2>&1; then
      log_step "UI stage4 (A22-A26/phase4)" PASS "$(grep -E '^total=' "$EVID/09b-stage4.log" | tail -1)"
    else
      log_step "UI stage4 (A22-A26/phase4)" FAIL "$(grep -E '^total=' "$EVID/09b-stage4.log" | tail -1)（见 09b-stage4.log 与 stage4/）"
    fi
  else
    log_step "UI stage4 (A22-A26/phase4)" FAIL "私有服务未就绪，见 09b-server-stage4.log"
  fi
else
  log_step "UI stage4 (A22-A26/phase4)" FAIL "扩展演示库重置/装载 seed05 失败，见 09b-stage4-db-init.log"
fi

# ---------- 汇总 ----------
echo "==============================" | tee -a "$SUMMARY"
if [ "$FAILED" -eq 0 ]; then
  echo "RESULT: ALL PASS" | tee -a "$SUMMARY"
else
  echo "RESULT: HAS FAILURES | FAILED=$FAILED" | tee -a "$SUMMARY"
fi
echo "证据目录: $EVID"
exit "$FAILED"
