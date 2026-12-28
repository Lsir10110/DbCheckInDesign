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

echo "===== 1/4 种子与视图事实校验 (verify_seed.sql) ====="
if ! MYSQL_PWD="$MYSQL_PASSWORD" mysql --default-character-set=utf8mb4 \
      -h"$MYSQL_HOST" -P"$MYSQL_PORT" -uatt_admin -D"$MYSQL_DATABASE" -t \
      < db/tests/verify_seed.sql; then
  status=1
fi

echo
echo "===== 2/4 约束与生成列 (check_constraints.sh) ====="
bash db/tests/check_constraints.sh || status=1

echo
echo "===== 3/4 运行账号权限 (check_grants.sh) ====="
bash db/tests/check_grants.sh || status=1

echo
echo "===== 4/4 写事务语义 (check_write_tx.sh) ====="
bash db/tests/check_write_tx.sh || status=1

echo
if [[ "$status" -eq 0 ]]; then
  echo "ALL DB CHECKS PASSED"
else
  echo "SOME DB CHECKS FAILED"
fi
exit "$status"
