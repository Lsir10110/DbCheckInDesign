#!/usr/bin/env bash
# run_all.sh — 一次性运行数据库侧全部验证（只针对已载入演示数据的 attendance 库）
# 用法：MYSQL_PORT=3307 bash db/tests/run_all.sh
# 环境变量：MYSQL_HOST(127.0.0.1) / MYSQL_PORT(3306) / MYSQL_DATABASE(attendance)
#           MYSQL_PASSWORD(att_admin 口令) / MYSQL_APP_PASSWORD(att_app 口令)
#           MYSQL_ATT_ADMIN_PASSWORD(与 MYSQL_PASSWORD 相同，供写事务脚本清理夹具)

set -uo pipefail
cd "$(dirname "$0")/../.."

export MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
export MYSQL_PORT="${MYSQL_PORT:-3306}"
export MYSQL_DATABASE="${MYSQL_DATABASE:-attendance}"
export MYSQL_PASSWORD="${MYSQL_PASSWORD:-AttendanceAdmin_2026!}"
export MYSQL_ATT_ADMIN_PASSWORD="${MYSQL_ATT_ADMIN_PASSWORD:-$MYSQL_PASSWORD}"
export MYSQL_APP_PASSWORD="${MYSQL_APP_PASSWORD:-AttendanceApp_2026!}"

status=0

echo "===== 1/5 种子与视图事实校验 (verify_seed.sql) ====="
if ! MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 \
      -h"$MYSQL_HOST" -P"$MYSQL_PORT" -uatt_admin -D"$MYSQL_DATABASE" -t \
      < db/tests/verify_seed.sql; then
  status=1
fi

echo
echo "===== 2/5 2026-12 演示种子事实校验 (verify_seed_2026_12.sql) ====="
# 仅当已载入 seed/05_demo_2026_12.sql（2026-12 申请 ≥10 且已有 overtime_request）时执行；否则跳过。
dec_ready=$(MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 \
  -h"$MYSQL_HOST" -P"$MYSQL_PORT" -uatt_admin -D"$MYSQL_DATABASE" -N -B \
  -e "SELECT IF((SELECT COUNT(*) FROM information_schema.tables
                  WHERE table_schema = DATABASE() AND table_name = 'overtime_request') = 1
              AND (SELECT COUNT(*) FROM attendance_request
                    WHERE work_date >= '2026-12-01' AND work_date < '2027-01-01') >= 10, 1, 0)" 2>/dev/null || echo 0)
if [[ "$dec_ready" == "1" ]]; then
  if ! MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 \
        -h"$MYSQL_HOST" -P"$MYSQL_PORT" -uatt_admin -D"$MYSQL_DATABASE" -t \
        < db/tests/verify_seed_2026_12.sql; then
    status=1
  fi
else
  echo "SKIP: 未检测到 seed/05_demo_2026_12.sql 数据（或库结构未升级），跳过 2026-12 种子校验"
fi

echo
echo "===== 3/5 约束与生成列 (check_constraints.sh) ====="
bash db/tests/check_constraints.sh || status=1

echo
echo "===== 4/5 运行账号权限 (check_grants.sh) ====="
bash db/tests/check_grants.sh || status=1

echo
echo "===== 5/5 写事务语义 (check_write_tx.sh) ====="
bash db/tests/check_write_tx.sh || status=1

echo
if [[ "$status" -eq 0 ]]; then
  echo "ALL DB CHECKS PASSED"
else
  echo "SOME DB CHECKS FAILED"
fi
exit "$status"
