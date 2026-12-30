#!/usr/bin/env bash
# load_perf.sh — 在独立库中装载 A19 性能数据（100 人 × 2026 全年），供查询计划与月报
# 耗时验证使用；不触碰 attendance 演示库。
#
# 用法（默认使用 3306 系统实例的 root）：
#   MYSQL_ADMIN_SOCKET=/var/run/mysqld/mysqld.sock bash db/tests/load_perf.sh
#   MYSQL_HOST=127.0.0.1 MYSQL_PORT=3307 \
#     MYSQL_ADMIN_SOCKET=/tmp/attendance-mysql/run/mysqld.sock bash db/tests/load_perf.sh
#
# 环境变量：
#   MYSQL_HOST / MYSQL_PORT / MYSQL_ADMIN_USER / MYSQL_ADMIN_PASSWORD / MYSQL_ADMIN_SOCKET
#   MYSQL_ATT_ADMIN_PASSWORD（默认 AttendanceAdmin_2026!）
#   PERF_DATABASE（默认 attendance_perf）
#
# 警告：会 DROP 并重建 PERF_DATABASE（默认 attendance_perf），仅用于独立测试库。

set -euo pipefail

cd "$(dirname "$0")/../.."

HOST="${MYSQL_HOST:-127.0.0.1}"
PORT="${MYSQL_PORT:-3306}"
ADMIN_USER="${MYSQL_ADMIN_USER:-root}"
ADMIN_PASS="${MYSQL_ADMIN_PASSWORD:-}"
ADMIN_SOCKET="${MYSQL_ADMIN_SOCKET:-}"
ATT_ADMIN_PASS="${MYSQL_ATT_ADMIN_PASSWORD:-AttendanceAdmin_2026!}"
DB="${PERF_DATABASE:-attendance_perf}"

admin_mysql() {
  if [[ -n "$ADMIN_SOCKET" ]]; then
    env -u MYSQL_HOST -u MYSQL_PORT -u MYSQL_PWD \
      mysql --default-character-set=utf8mb4 --socket="$ADMIN_SOCKET" -u"$ADMIN_USER" "$@"
  else
    MYSQL_PWD="$ADMIN_PASS" mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -u"$ADMIN_USER" "$@"
  fi
}

att_mysql() {
  MYSQL_PWD="$ATT_ADMIN_PASS" mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -uatt_admin -D"$DB" "$@"
}

echo "== 重建性能库 ${DB}（DROP DATABASE + CREATE DATABASE）"
admin_mysql -e "DROP DATABASE IF EXISTS \`${DB}\`; CREATE DATABASE \`${DB}\` DEFAULT CHARACTER SET utf8mb4 DEFAULT COLLATE utf8mb4_0900_ai_ci; GRANT ALL PRIVILEGES ON \`${DB}\`.* TO 'att_admin'@'localhost'; GRANT ALL PRIVILEGES ON \`${DB}\`.* TO 'att_admin'@'127.0.0.1';"

echo "== 表与视图"
att_mysql < db/01_schema.sql
att_mysql < db/02_views.sql

echo "== 基础管理员与 100×12 合成数据"
att_mysql < db/seed/01_base.sql
att_mysql < db/seed/04_perf_100x12.sql

echo "== 为 att_app 授予与 attendance 相同的表级权限"
for host_part in localhost 127.0.0.1; do
  admin_mysql -e "
    GRANT SELECT, INSERT, UPDATE ON \`${DB}\`.\`department\`         TO 'att_app'@'${host_part}';
    GRANT SELECT, INSERT, UPDATE ON \`${DB}\`.\`employee\`           TO 'att_app'@'${host_part}';
    GRANT SELECT, INSERT, UPDATE ON \`${DB}\`.\`account\`            TO 'att_app'@'${host_part}';
    GRANT SELECT, INSERT, UPDATE ON \`${DB}\`.\`work_calendar\`      TO 'att_app'@'${host_part}';
    GRANT SELECT, INSERT          ON \`${DB}\`.\`punch\`             TO 'att_app'@'${host_part}';
    GRANT SELECT, INSERT, UPDATE ON \`${DB}\`.\`attendance_request\` TO 'att_app'@'${host_part}';
    GRANT SELECT, INSERT, UPDATE ON \`${DB}\`.\`overtime_request\`   TO 'att_app'@'${host_part}';
    GRANT SELECT                  ON \`${DB}\`.\`v_raw_day\`         TO 'att_app'@'${host_part}';
    GRANT SELECT                  ON \`${DB}\`.\`v_approved_day\`    TO 'att_app'@'${host_part}';
  "
done

att_mysql -N -B -e "
  SELECT 'employees', COUNT(*) FROM employee
  UNION ALL SELECT 'calendar', COUNT(*) FROM work_calendar
  UNION ALL SELECT 'workdays', SUM(is_workday = 1) FROM work_calendar
  UNION ALL SELECT 'punches', COUNT(*) FROM punch
  UNION ALL SELECT 'raw_days', COUNT(*) FROM v_raw_day
  UNION ALL SELECT 'requests', COUNT(*) FROM attendance_request
  UNION ALL SELECT 'approved_days', COUNT(*) FROM v_approved_day
  UNION ALL SELECT 'overtime_requests', COUNT(*) FROM overtime_request;
"
echo "完成：性能库 ${DB} 已就绪（连接 ${HOST}:${PORT}）。"
