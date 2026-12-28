#!/usr/bin/env bash
# db/init.sh — 按顺序初始化 attendance 数据库（建库/账号 → 表 → 视图 → 运行账号授权 → 基础数据）
#
# 用法：
#   db/init.sh [--reset] [--demo]
#     --reset  先 DROP DATABASE attendance（破坏性，仅限独立测试库；会清空既有业务数据）
#     --demo   额外载入 seed/02_demo.sql（2026-06 基准月 + E04）与当前自然月日历
#
# 连接参数（环境变量）：
#   MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306
#   MYSQL_ADMIN_USER=root                 # 需 CREATE DATABASE / CREATE USER / GRANT / DROP
#   MYSQL_ADMIN_PASSWORD=                 # 管理员口令；无口令留空
#   MYSQL_ADMIN_SOCKET=                   # 若用 Unix socket 以管理员连接（如本地免密 root）
#   MYSQL_ATT_ADMIN_PASSWORD=AttendanceAdmin_2026!   # 与 00_database.sql 中的 att_admin 口令一致
#
# 示例（已装有 3306 系统实例、root 可免密 socket 登录）：
#   MYSQL_ADMIN_SOCKET=/var/run/mysqld/mysqld.sock db/init.sh --demo
#   db/dev_instance.sh init --demo        # 无系统管理员权限时使用独立实例，见 dev_instance.sh
#
# 说明：脚本中的库名固定为 attendance，与 docs/03 及 00_database.sql 一致。

set -euo pipefail

cd "$(dirname "$0")/.."

RESET=0
DEMO=0
for arg in "$@"; do
  case "$arg" in
    --reset) RESET=1 ;;
    --demo)  DEMO=1 ;;
    -h|--help)
      sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "未知参数：$arg（支持 --reset / --demo）" >&2
      exit 2
      ;;
  esac
done

HOST="${MYSQL_HOST:-127.0.0.1}"
PORT="${MYSQL_PORT:-3306}"
ADMIN_USER="${MYSQL_ADMIN_USER:-root}"
ADMIN_PASS="${MYSQL_ADMIN_PASSWORD:-}"
ADMIN_SOCKET="${MYSQL_ADMIN_SOCKET:-}"
ATT_ADMIN_PASS="${MYSQL_ATT_ADMIN_PASSWORD:-AttendanceAdmin_2026!}"
DB="attendance"

admin_mysql() {
  if [[ -n "$ADMIN_SOCKET" ]]; then
    # MYSQL_HOST 环境变量会强制客户端走 TCP 而忽略 --socket；socket 模式必须清掉它。
    env -u MYSQL_HOST -u MYSQL_PORT -u MYSQL_PWD \
      mysql --default-character-set=utf8mb4 --socket="$ADMIN_SOCKET" -u"$ADMIN_USER" "$@"
  else
    MYSQL_PWD="$ADMIN_PASS" mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -u"$ADMIN_USER" "$@"
  fi
}

att_mysql() {
  MYSQL_PWD="$ATT_ADMIN_PASS" mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -uatt_admin -D"$DB" "$@"
}

if ! admin_mysql -e "SELECT 1" >/dev/null 2>&1; then
  echo "管理员连接失败：请设置 MYSQL_ADMIN_USER / MYSQL_ADMIN_PASSWORD（或 MYSQL_ADMIN_SOCKET）与 MYSQL_HOST / MYSQL_PORT。" >&2
  exit 1
fi

if [[ "$RESET" -eq 1 ]]; then
  echo "== 警告：DROP DATABASE ${DB}（--reset）"
  admin_mysql -e "DROP DATABASE IF EXISTS \`${DB}\`;"
fi

echo "== 00 建库与数据库账号"
admin_mysql < db/00_database.sql

echo "== 01 表、CHECK/唯一/外键、索引"
att_mysql < db/01_schema.sql

echo "== 02 视图"
att_mysql < db/02_views.sql

echo "== 03 att_app 最小授权"
admin_mysql < db/03_grants.sql

echo "== 基础数据：初始管理员"
att_mysql < db/seed/01_base.sql

if [[ "$DEMO" -eq 1 ]]; then
  echo "== 演示数据：2026-06 基准月（docs/06）+ E04"
  att_mysql < db/seed/02_demo.sql
  echo "== 演示数据：当前自然月日历（供现场打卡，只补缺）"
  att_mysql < db/seed/03_demo_current_month_calendar.sql
fi

echo "完成：数据库 ${DB} 已初始化（demo=${DEMO}），连接 ${HOST}:${PORT}。"
echo "自检：bash db/tests/check_constraints.sh；MYSQL_PWD=... mysql -h${HOST} -P${PORT} -uatt_admin -D ${DB} < db/tests/verify_seed.sql"
