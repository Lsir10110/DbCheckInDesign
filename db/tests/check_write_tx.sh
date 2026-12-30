#!/usr/bin/env bash
# check_write_tx.sh — 数据库层面的写事务契约验证（docs/03 §4 的可执行证据）
#   T1 建档原子性：同事务插入职工+重复账号 → 失败后职工不残留（连接断开自动回滚）
#   T3/A08 并发重复打卡：两个连接同日同人同方向 → 仅一条成功，另一条唯一键冲突
#   T5/A14 并发审批:同一待审申请，两连接以“WHERE status='PENDING'”条件更新 →
#          只有第一条提交成功（ROW_COUNT=1），第二条阻塞后重读为 0 行
#   T7/A23 并发重复加班：两连接同日同人同方向插入加班 → 仅一条成功，另一条 active_date 唯一键冲突
#          （docs/03 §2：每人每天最多一条待审/已批加班；唯一键由 DB 兜底）
#
# 连接参数（环境变量）：
#   MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306
#   MYSQL_APP_PASSWORD='AttendanceApp_2026!'      # att_app：业务写入用会话
#   MYSQL_ATT_ADMIN_PASSWORD='AttendanceAdmin_2026!'  # att_admin：仅用于测试夹具清理
#   MYSQL_DATABASE=attendance
#
# 前置：已按 README 初始化并载入 seed/02_demo.sql（需要 2026-06 日历行）。
# 说明：这是数据库行为验证，验证的是唯一键/行锁/条件更新与 READ COMMITTED 语义；
#       R1–R5 的业务校验、加锁顺序与事务编排由后端实现并在其集成测试中覆盖。
#       脚本只创建以 E96/E97 命名的临时夹具，退出时（含失败）自动清理。

set -uo pipefail

HOST="${MYSQL_HOST:-127.0.0.1}"
PORT="${MYSQL_PORT:-3306}"
DB="${MYSQL_DATABASE:-attendance}"
APP_PASS="${MYSQL_APP_PASSWORD:-AttendanceApp_2026!}"
ADMIN_PASS="${MYSQL_ATT_ADMIN_PASSWORD:-AttendanceAdmin_2026!}"

app_sql() {
  MYSQL_PWD="$APP_PASS" mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -uatt_app -D"$DB" -N -B --skip-column-names "$@"
}
admin_sql() {
  MYSQL_PWD="$ADMIN_PASS" mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -uatt_admin -D"$DB" -N -B --skip-column-names "$@"
}

TMP="$(mktemp -d /tmp/att-write-tx.XXXXXX)"
PASSED=0
FAILED=0

cleanup() {
  admin_sql -e "
    DELETE FROM overtime_request WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
    DELETE FROM attendance_request WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
    DELETE FROM punch WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
    DELETE FROM account WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
    DELETE FROM employee WHERE employee_no IN ('E96','E97');
  " >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

pass() { echo "PASS  $1"; PASSED=$((PASSED + 1)); }
fail() { echo "FAIL  $1"; FAILED=$((FAILED + 1)); }

cleanup_fixtures=$(admin_sql -e "
  DELETE FROM overtime_request WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
  DELETE FROM attendance_request WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
  DELETE FROM punch WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
  DELETE FROM account WHERE employee_id IN (SELECT id FROM employee WHERE employee_no IN ('E96','E97'));
  DELETE FROM employee WHERE employee_no IN ('E96','E97');
" 2>&1) || { echo "无法清理历史夹具：$cleanup_fixtures"; exit 1; }

echo "== T1 建档原子性（唯一账号冲突 → 两表均无新增） =="
t1_out=$(app_sql -e "
START TRANSACTION;
INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E96','回滚测试',1,'2026-06-01');
INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e01','x','EMPLOYEE',LAST_INSERT_ID());
" 2>&1)
t1_rc=$?
t1_left=$(admin_sql -e "SELECT COUNT(*) FROM employee WHERE employee_no='E96'")
if [[ $t1_rc -ne 0 ]] && grep -q 'Duplicate entry' <<<"$t1_out" && [[ "$t1_left" == "0" ]]; then
  pass "T1 账号唯一冲突：$(printf '%s' "$t1_out" | head -n1)，且 employee 残留=$t1_left"
else
  fail "T1 rc=$t1_rc left=$t1_left out=$(printf '%s' "$t1_out" | head -n1)"
fi

echo "== T3/A08 并发重复打卡（仅一条提交成功） =="
eid=$(admin_sql -e "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E97','并发测试',1,'2026-06-01'); SELECT LAST_INSERT_ID();")
( app_sql -e "
    SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES ($eid,'2026-06-22','IN','2026-06-22 09:00:00');
    DO SLEEP(2);
    COMMIT;
  " >"$TMP/a.out" 2>"$TMP/a.err"; echo $? >"$TMP/a.rc" ) &
a_pid=$!
sleep 0.7
( app_sql -e "
    INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES ($eid,'2026-06-22','IN','2026-06-22 09:00:05');
  " >"$TMP/b.out" 2>"$TMP/b.err"; echo $? >"$TMP/b.rc" ) &
b_pid=$!
wait "$a_pid" "$b_pid"
a_rc=$(cat "$TMP/a.rc"); b_rc=$(cat "$TMP/b.rc")
punch_state=$(admin_sql -e "SELECT CONCAT(COUNT(*),'|',IFNULL(MIN(TIME(punched_at)),'NULL')) FROM punch WHERE employee_id=$eid AND work_date='2026-06-22' AND direction='IN'")
if [[ "$a_rc" == "0" && "$b_rc" != "0" ]] && grep -q 'Duplicate entry' "$TMP/b.err" && [[ "$punch_state" == "1|09:00:00" ]]; then
  pass "T3 并发 IN：A 成功、B 失败（$(head -n1 "$TMP/b.err")），库内仅 1 条且时间为 A 的 09:00:00"
else
  fail "T3 a_rc=$a_rc b_rc=$b_rc state=$punch_state b_err=$(head -n1 "$TMP/b.err")"
fi

echo "== T5/A14 并发审批：条件更新只有一个终态动作 =="
rid=$(admin_sql -e "
  INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at)
  VALUES ($eid,'2026-06-22','FIX_IN','09:00:00','并发审批测试','2026-06-23 08:40:00');
  SELECT LAST_INSERT_ID();")
( app_sql -e "
    SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    UPDATE attendance_request
       SET status='APPROVED', handled_by=1, handled_at='2026-06-23 09:00:00'
     WHERE id=$rid AND status='PENDING';
    SELECT ROW_COUNT();
    DO SLEEP(2);
    COMMIT;
  " >"$TMP/c.out" 2>"$TMP/c.err"; echo $? >"$TMP/c.rc" ) &
c_pid=$!
sleep 0.7
( app_sql -e "
    SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    UPDATE attendance_request
       SET status='REJECTED', handled_by=1, handled_at='2026-06-23 09:05:00', comment='并发驳回'
     WHERE id=$rid AND status='PENDING';
    SELECT ROW_COUNT();
    COMMIT;
  " >"$TMP/d.out" 2>"$TMP/d.err"; echo $? >"$TMP/d.rc" ) &
d_pid=$!
wait "$c_pid" "$d_pid"
c_rc=$(cat "$TMP/c.rc"); d_rc=$(cat "$TMP/d.rc")
c_rows=$(head -n1 "$TMP/c.out"); d_rows=$(head -n1 "$TMP/d.out")
final_state=$(admin_sql -e "SELECT CONCAT_WS('|', status, handled_by, handled_at, IFNULL(comment,'NULL')) FROM attendance_request WHERE id=$rid")
if [[ "$c_rc" == "0" && "$d_rc" == "0" && "$c_rows" == "1" && "$d_rows" == "0" && "$final_state" == "APPROVED|1|2026-06-23 09:00:00|NULL" ]]; then
  pass "T5 并发审批/驳回：先到者 ROW_COUNT=1，后到者阻塞后 ROW_COUNT=0，最终 $final_state"
else
  fail "T5 c_rc=$c_rc d_rc=$d_rc c_rows=$c_rows d_rows=$d_rows final=$final_state"
fi

echo "== T7/A23 并发重复加班：active_date 唯一键只放行一条 =="
( app_sql -e "
    SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at)
    VALUES ($eid,'2026-06-23','18:00:00','19:00:00','并发加班测试 A','2026-06-22 10:00:00');
    DO SLEEP(2);
    COMMIT;
  " >"$TMP/e.out" 2>"$TMP/e.err"; echo $? >"$TMP/e.rc" ) &
e_pid=$!
sleep 0.7
( app_sql -e "
    INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at)
    VALUES ($eid,'2026-06-23','18:00:00','20:00:00','并发加班测试 B','2026-06-22 10:05:00');
  " >"$TMP/f.out" 2>"$TMP/f.err"; echo $? >"$TMP/f.rc" ) &
f_pid=$!
wait "$e_pid" "$f_pid"
e_rc=$(cat "$TMP/e.rc"); f_rc=$(cat "$TMP/f.rc")
ot_state=$(admin_sql -e "SELECT CONCAT_WS('|', COUNT(*), IFNULL(MIN(reason),'NULL'), IFNULL(MIN(CAST(active_date AS CHAR)),'NULL')) FROM overtime_request WHERE employee_id=$eid AND work_date='2026-06-23'")
if [[ "$e_rc" == "0" && "$f_rc" != "0" ]] && grep -q 'Duplicate entry' "$TMP/f.err" && [[ "$ot_state" == "1|并发加班测试 A|2026-06-23" ]]; then
  pass "T7 并发加班：A 成功、B 失败（$(head -n1 "$TMP/f.err")），库内仅 1 条且为 A 的申请"
else
  fail "T7 e_rc=$e_rc f_rc=$f_rc state=$ot_state f_err=$(head -n1 "$TMP/f.err")"
fi

echo
echo "结果：通过 ${PASSED} 项，失败 ${FAILED} 项"
[[ "$FAILED" -eq 0 ]]
