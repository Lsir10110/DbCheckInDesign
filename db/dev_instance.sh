#!/usr/bin/env bash
# db/dev_instance.sh — 本地开发用独立 MySQL 实例（不占用系统 3306，也不需要 root/sudo）
#
# 背景：本机系统 MySQL 的 root 为 auth_socket，普通用户无管理员凭据；本脚本在 /tmp 下
# 用当前用户启动一个独立 mysqld（仅 127.0.0.1），用于开发与联调。正式部署仍走 3306 系统实例。
#
# 用法：
#   db/dev_instance.sh start             # 初始化数据目录（首次）并以后台进程启动（127.0.0.1:3307）
#   db/dev_instance.sh stop              # 关闭
#   db/dev_instance.sh status            # 查看是否运行
#   db/dev_instance.sh init [--demo] [--reset]
#                                        # start 后执行 db/init.sh（root 走 socket 免密）
#
# 可覆盖的配置：
#   ATTENDANCE_DEV_DIR=/tmp/attendance-mysql   ATTENDANCE_DEV_PORT=3307
#
# 注意：数据在 /tmp 下，系统重启后可能丢失；重跑 `db/dev_instance.sh init --demo` 可重建演示库
# （重建前确保没有正在写入的联调会话）。

set -euo pipefail

cd "$(dirname "$0")/.."

ROOT="${ATTENDANCE_DEV_DIR:-/tmp/attendance-mysql}"
PORT="${ATTENDANCE_DEV_PORT:-3307}"
SOCK="$ROOT/run/mysqld.sock"
DATADIR="$ROOT/data"
ERRLOG="$ROOT/error.log"
PIDFILE="$ROOT/run/mysqld.pid"
MYSQLD="${MYSQLD:-mysqld}"
BASEDIR="${MYSQLD_BASEDIR:-/usr}"
OS_USER="$(id -un)"

is_up() {
  env -u MYSQL_HOST -u MYSQL_PORT -u MYSQL_PWD \
    mysqladmin --socket="$SOCK" --user=root ping >/dev/null 2>&1
}

start() {
  if is_up; then
    echo "已运行：127.0.0.1:${PORT}（socket ${SOCK}）"
    return 0
  fi
  mkdir -p "$ROOT/run"
  if [[ ! -d "$DATADIR/mysql" ]]; then
    echo "首次初始化数据目录 ${DATADIR} ..."
    "$MYSQLD" --no-defaults --initialize-insecure \
      --datadir="$DATADIR" --basedir="$BASEDIR" --user="$OS_USER" \
      --log-error="$ROOT/init.log"
  fi
  setsid nohup "$MYSQLD" --no-defaults \
    --datadir="$DATADIR" --basedir="$BASEDIR" --user="$OS_USER" \
    --socket="$SOCK" --port="$PORT" --bind-address=127.0.0.1 \
    --pid-file="$PIDFILE" --log-error="$ERRLOG" \
    --skip-log-bin --mysqlx=OFF \
    </dev/null >/dev/null 2>&1 &
  for _ in $(seq 1 60); do
    if is_up; then
      echo "mysqld 已启动：127.0.0.1:${PORT}（socket ${SOCK}）"
      return 0
    fi
    sleep 0.25
  done
  echo "mysqld 启动失败，请查看 ${ERRLOG}" >&2
  exit 1
}

stop() {
  if is_up; then
    env -u MYSQL_HOST -u MYSQL_PORT -u MYSQL_PWD \
      mysqladmin --socket="$SOCK" --user=root shutdown
    echo "已停止"
  else
    echo "未运行"
  fi
}

case "${1:-}" in
  start)
    start
    ;;
  stop)
    stop
    ;;
  status)
    if is_up; then
      echo "运行中：127.0.0.1:${PORT}（socket ${SOCK}）"
    else
      echo "未运行"
      exit 1
    fi
    ;;
  init)
    shift
    start
    MYSQL_ADMIN_SOCKET="$SOCK" MYSQL_HOST=127.0.0.1 MYSQL_PORT="$PORT" MYSQL_ADMIN_USER=root \
      bash db/init.sh "$@"
    ;;
  -h|--help|"")
    sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
    ;;
  *)
    echo "未知命令：$1（支持 start / stop / status / init）" >&2
    exit 2
    ;;
esac
