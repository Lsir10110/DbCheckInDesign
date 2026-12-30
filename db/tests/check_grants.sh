#!/usr/bin/env bash
# check_grants.sh — 验证运行账号 att_app 的最小权限（可连接、可读视图、无 DDL/无 DELETE/punch 不可改）
# 连接参数（环境变量覆盖）：
#   MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306
#   MYSQL_APP_USER=att_app MYSQL_APP_PASSWORD='AttendanceApp_2026!' MYSQL_DATABASE=attendance
#
# 前置：已按 README 初始化，且 03_grants.sql 已执行。
# 每个写操作都在事务内回滚，不改变数据。

set -uo pipefail

HOST="${MYSQL_HOST:-127.0.0.1}"
PORT="${MYSQL_PORT:-3306}"
USER="${MYSQL_APP_USER:-att_app}"
PASS="${MYSQL_APP_PASSWORD:-AttendanceApp_2026!}"
DB="${MYSQL_DATABASE:-attendance}"
export MYSQL_PWD="$PASS"

MYSQL=(mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -u"$USER" -D"$DB" -N -B --skip-column-names)
PASSED=0
FAILED=0

expect_ok() {
  local label="$1" stmt="$2" out
  if out=$("${MYSQL[@]}" -e "START TRANSACTION; ${stmt}; ROLLBACK;" 2>&1); then
    echo "PASS  allow : ${label}"
    PASSED=$((PASSED + 1))
  else
    echo "FAIL  allow : ${label} — $(printf '%s' "$out" | head -n 1)"
    FAILED=$((FAILED + 1))
  fi
}

expect_denied() {
  local label="$1" stmt="$2" out
  if out=$("${MYSQL[@]}" -e "${stmt}" 2>&1); then
    echo "FAIL  deny  : ${label} — 操作竟然成功"
    FAILED=$((FAILED + 1))
  elif grep -q 'command denied' <<<"$out"; then
    echo "PASS  deny  : ${label} — $(printf '%s' "$out" | head -n 1)"
    PASSED=$((PASSED + 1))
  else
    echo "FAIL  deny  : ${label} — 失败原因不是权限拒绝：$(printf '%s' "$out" | head -n 1)"
    FAILED=$((FAILED + 1))
  fi
}

if ! id_out=$("${MYSQL[@]}" -e "SELECT CURRENT_USER()" 2>&1); then
  echo "FAIL  connect: ${USER} 无法连接 ${HOST}:${PORT}：${id_out}"
  exit 1
fi
echo "PASS  connect: ${id_out}"

expect_ok "读取七表与两视图" "SELECT (SELECT COUNT(*) FROM department) + (SELECT COUNT(*) FROM employee) + (SELECT COUNT(*) FROM account) + (SELECT COUNT(*) FROM work_calendar) + (SELECT COUNT(*) FROM punch) + (SELECT COUNT(*) FROM attendance_request) + (SELECT COUNT(*) FROM overtime_request) + (SELECT COUNT(*) FROM v_raw_day) + (SELECT COUNT(*) FROM v_approved_day)"
expect_ok "INSERT punch" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (2,'2026-06-12','IN','2026-06-12 09:00:00')"
expect_ok "UPDATE attendance_request" "UPDATE attendance_request SET status='REJECTED', handled_by=1, handled_at='2026-06-11 09:30:00', comment='测试驳回' WHERE id=1"
expect_ok "INSERT overtime_request" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-12','18:00:00','19:00:00','测试加班','2026-06-11 10:00:00')"
expect_ok "UPDATE overtime_request" "UPDATE overtime_request SET status='REJECTED', handled_by=1, handled_at='2026-06-11 11:00:00', comment='测试驳回' WHERE employee_id=2 AND work_date='2026-06-12'"
expect_ok "INSERT+UPDATE department" "INSERT INTO department(name) VALUES ('测试部门'); UPDATE department SET name='测试部门2' WHERE id=LAST_INSERT_ID()"
expect_ok "INSERT+UPDATE employee" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E99','测试',1,'2026-01-01'); UPDATE employee SET last_work_date='2026-01-31' WHERE employee_no='E99'"
expect_ok "UPDATE work_calendar" "INSERT INTO work_calendar(work_date,is_workday,note) VALUES ('2026-07-01',1,'调休'); UPDATE work_calendar SET note='调休上班' WHERE work_date='2026-07-01'"
expect_ok "INSERT account" "INSERT INTO employee(id,employee_no,name,department_id,hire_date) VALUES (98,'E98','测试',1,'2026-01-01'); INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e98','x','EMPLOYEE',98)"

expect_denied "UPDATE punch" "UPDATE punch SET punched_at='2026-06-08 09:01:00' WHERE id=1"
expect_denied "DELETE punch" "DELETE FROM punch WHERE id=1"
expect_denied "DELETE attendance_request" "DELETE FROM attendance_request WHERE id=1"
expect_denied "DELETE overtime_request" "DELETE FROM overtime_request WHERE id=1"
expect_denied "DELETE employee" "DELETE FROM employee WHERE id=4"
expect_denied "ALTER TABLE punch" "ALTER TABLE punch ADD COLUMN probe INT"
expect_denied "DROP TABLE punch" "DROP TABLE punch"
expect_denied "CREATE TABLE" "CREATE TABLE probe_tmp (id INT)"
expect_denied "CREATE VIEW" "CREATE OR REPLACE VIEW v_probe AS SELECT 1 AS x"
expect_denied "TRUNCATE attendance_request" "TRUNCATE TABLE attendance_request"

echo
echo "结果：通过 ${PASSED} 项，失败 ${FAILED} 项"
[[ "$FAILED" -eq 0 ]]
