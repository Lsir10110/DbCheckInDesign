#!/usr/bin/env bash
# check_constraints.sh — 约束与生成列的自动化验证（可重复执行，不留下数据）
# 连接参数（均可用环境变量覆盖；默认本地 3306 的 att_admin）：
#   MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 MYSQL_USER=att_admin \
#   MYSQL_PASSWORD='AttendanceAdmin_2026!' MYSQL_DATABASE=attendance \
#   bash db/tests/check_constraints.sh
#
# 前提：数据库已按 README 初始化并载入 seed/01_base.sql 与 seed/02_demo.sql。
# 每个用例都在事务内执行并回滚；预期失败的用例以 mysql 非零退出码判定。

set -uo pipefail

HOST="${MYSQL_HOST:-127.0.0.1}"
PORT="${MYSQL_PORT:-3306}"
USER="${MYSQL_USER:-att_admin}"
PASS="${MYSQL_PASSWORD:-AttendanceAdmin_2026!}"
DB="${MYSQL_DATABASE:-attendance}"
export MYSQL_PWD="$PASS"

MYSQL=(mysql --default-character-set=utf8mb4 -h"$HOST" -P"$PORT" -u"$USER" -D"$DB" -N -B --skip-column-names)
PASSED=0
FAILED=0

run_expect_fail() {
  local label="$1" stmt="$2" out
  if out=$("${MYSQL[@]}" -e "START TRANSACTION; ${stmt}; ROLLBACK;" 2>&1); then
    echo "FAIL  reject: ${label} — 语句竟然成功"
    FAILED=$((FAILED + 1))
  else
    echo "PASS  reject: ${label} — $(printf '%s' "$out" | head -n 1)"
    PASSED=$((PASSED + 1))
  fi
}

run_expect_ok() {
  local label="$1" stmt="$2" out
  if out=$("${MYSQL[@]}" -e "START TRANSACTION; ${stmt}; ROLLBACK;" 2>&1); then
    echo "PASS  accept: ${label}"
    PASSED=$((PASSED + 1))
  else
    echo "FAIL  accept: ${label} — $(printf '%s' "$out" | head -n 1)"
    FAILED=$((FAILED + 1))
  fi
}

run_expect_value() {
  local label="$1" expected="$2" stmt="$3" out
  if out=$("${MYSQL[@]}" -e "START TRANSACTION; ${stmt}; ROLLBACK;" 2>&1); then
    if [[ "$out" == "$expected" ]]; then
      echo "PASS  value : ${label} = ${expected}"
      PASSED=$((PASSED + 1))
    else
      echo "FAIL  value : ${label} — 期望 '${expected}'，实际 '${out}'"
      FAILED=$((FAILED + 1))
    fi
  else
    echo "FAIL  value : ${label} — $(printf '%s' "$out" | head -n 1)"
    FAILED=$((FAILED + 1))
  fi
}

echo "== 1. department =="
run_expect_fail "部门名为空白" "INSERT INTO department(name) VALUES ('   ')"
run_expect_fail "部门名带首尾空格" "INSERT INTO department(name) VALUES (' 财务部 ')"
run_expect_fail "部门名重复" "INSERT INTO department(name) VALUES ('运营部')"
run_expect_ok "合法新部门" "INSERT INTO department(name) VALUES ('财务部')"

echo "== 2. employee =="
run_expect_fail "工号小写未规范化" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('e99','测试',1,'2026-01-01')"
run_expect_fail "工号首尾空格" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES (' E99 ','测试',1,'2026-01-01')"
run_expect_fail "工号尾随空格" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E99 ','测试',1,'2026-01-01')"
run_expect_fail "工号重复" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E01','重复',1,'2026-01-01')"
run_expect_fail "姓名为空白" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E99','   ',1,'2026-01-01')"
run_expect_fail "最后在职日早于入职日" "INSERT INTO employee(employee_no,name,department_id,hire_date,last_work_date) VALUES ('E99','测试',1,'2026-01-01','2025-12-31')"
run_expect_fail "部门不存在（外键）" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E99','测试',999,'2026-01-01')"
run_expect_ok "合法新职工" "INSERT INTO employee(employee_no,name,department_id,hire_date) VALUES ('E99','测试',1,'2026-01-01')"
run_expect_ok "在职日为入职当天" "INSERT INTO employee(employee_no,name,department_id,hire_date,last_work_date) VALUES ('E98','测试',1,'2026-01-01','2026-01-01')"

echo "== 3. account =="
run_expect_fail "管理员绑定职工" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('a1','x','ADMIN',1)"
run_expect_fail "职工账号未绑定职工" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('a2','x','EMPLOYEE',NULL)"
run_expect_fail "用户名含大写" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('E99','x','EMPLOYEE',4)"
run_expect_fail "用户名尾随空格" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e99 ','x','EMPLOYEE',4)"
run_expect_fail "用户名重复" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e01','x','EMPLOYEE',4)"
run_expect_fail "同一职工绑定两个账号" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e01b','x','EMPLOYEE',1)"
run_expect_fail "角色非法" "INSERT INTO account(username,password_hash,role) VALUES ('a3','x','BOSS')"
run_expect_fail "角色尾随空格" "INSERT INTO account(username,password_hash,role) VALUES ('a4','x','ADMIN ')"
run_expect_fail "enabled 非 0/1" "INSERT INTO account(username,password_hash,role,employee_id,enabled) VALUES ('e99','x','EMPLOYEE',4,2)"
run_expect_fail "must_change_password 非 0/1" "INSERT INTO account(username,password_hash,role,employee_id,must_change_password) VALUES ('e99','x','EMPLOYEE',4,2)"
run_expect_fail "temp_password_used 非 0/1" "INSERT INTO account(username,password_hash,role,employee_id,temp_password_used) VALUES ('e99','x','EMPLOYEE',4,2)"
run_expect_fail "口令哈希为空" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e98','','EMPLOYEE',4)"
run_expect_fail "绑定不存在的职工（外键）" "INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e97','x','EMPLOYEE',999)"
run_expect_ok "合法职工账号" "INSERT INTO employee(id,employee_no,name,department_id,hire_date) VALUES (99,'E99','测试',1,'2026-01-01'); INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e99','x','EMPLOYEE',99)"
run_expect_ok "密码标志 1/1 可写入" "INSERT INTO employee(id,employee_no,name,department_id,hire_date) VALUES (99,'E99','测试',1,'2026-01-01'); INSERT INTO account(username,password_hash,role,employee_id,must_change_password,temp_password_used) VALUES ('e99','x','EMPLOYEE',99,1,1)"
run_expect_value "密码标志默认 0/0" "0|0" "INSERT INTO employee(id,employee_no,name,department_id,hire_date) VALUES (99,'E99','测试',1,'2026-01-01'); INSERT INTO account(username,password_hash,role,employee_id) VALUES ('e99','x','EMPLOYEE',99); SELECT CONCAT_WS('|', must_change_password, temp_password_used) FROM account WHERE username='e99'"

echo "== 4. work_calendar =="
run_expect_fail "is_workday 非 0/1" "INSERT INTO work_calendar(work_date,is_workday) VALUES ('2026-07-01',2)"
run_expect_fail "note 为空白串" "INSERT INTO work_calendar(work_date,is_workday,note) VALUES ('2026-07-01',1,'   ')"
run_expect_ok "合法日历行（带说明）" "INSERT INTO work_calendar(work_date,is_workday,note) VALUES ('2026-07-01',1,'调休上班')"

echo "== 5. punch =="
run_expect_fail "方向小写" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (2,'2026-06-12','in','2026-06-12 09:00:00')"
run_expect_fail "方向非法" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (2,'2026-06-12','MID','2026-06-12 09:00:00')"
run_expect_fail "方向尾随空格" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (2,'2026-06-12','IN ','2026-06-12 09:00:00')"
run_expect_fail "work_date 与打卡时间日期不一致" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (2,'2026-06-12','IN','2026-06-13 09:00:00')"
run_expect_fail "同人同日同方向重复（唯一键）" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (1,'2026-06-08','IN','2026-06-08 09:00:00')"
run_expect_fail "当日无日历行（外键）" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (2,'2026-07-01','IN','2026-07-01 09:00:00')"
run_expect_fail "职工不存在（外键）" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (999,'2026-06-12','IN','2026-06-12 09:00:00')"
run_expect_ok "合法原始卡" "INSERT INTO punch(employee_id,work_date,direction,punched_at) VALUES (2,'2026-06-12','IN','2026-06-12 09:00:00')"

echo "== 6. attendance_request =="
run_expect_fail "LEAVE 带补卡时间" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-12','LEAVE','09:00:00','理由','2026-06-11 10:00:00','PERSONAL')"
run_expect_fail "LEAVE 缺 leave_type" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00')"
run_expect_fail "LEAVE 假种非法" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00','VACATION')"
run_expect_fail "LEAVE 假种小写" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00','personal')"
run_expect_fail "LEAVE 假种尾随空格" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00','SICK ')"
run_expect_fail "FIX_IN 带 leave_type" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','2026-06-11 10:00:00','PERSONAL')"
run_expect_fail "FIX_OUT 带 leave_type" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-12','FIX_OUT','18:00:00','理由','2026-06-11 10:00:00','ANNUAL')"
run_expect_ok "LEAVE 合法假种 PERSONAL" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00','PERSONAL')"
run_expect_ok "LEAVE 合法假种 SICK" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-18','LEAVE',NULL,'理由','2026-06-16 10:00:00','SICK')"
run_expect_ok "LEAVE 合法假种 ANNUAL" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-23','LEAVE',NULL,'理由','2026-06-16 10:00:00','ANNUAL')"
run_expect_ok "LEAVE group_id 任填（库不校验分组，应用维护）" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type,group_id) VALUES (2,'2026-06-24','LEAVE',NULL,'理由','2026-06-16 10:00:00','ANNUAL',123456)"
run_expect_fail "FIX_IN 缺补卡时间" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-12','FIX_IN',NULL,'理由','2026-06-11 10:00:00')"
run_expect_fail "补卡时间超出 TIME 上限" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-12','FIX_IN','24:00:00','理由','2026-06-11 10:00:00')"
run_expect_fail "理由为空白" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','   ','2026-06-11 10:00:00')"
run_expect_fail "kind 非法" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-12','SICK','09:00:00','理由','2026-06-11 10:00:00')"
run_expect_fail "kind 尾随空格" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-12','FIX_IN ','09:00:00','理由','2026-06-11 10:00:00')"
run_expect_fail "status 非法" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','DONE','2026-06-11 10:00:00')"
run_expect_fail "status 尾随空格" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','PENDING ','2026-06-11 10:00:00')"
run_expect_fail "PENDING 却带处理字段" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,handled_by,handled_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','2026-06-11 10:00:00',1,'2026-06-11 11:00:00')"
run_expect_fail "PENDING 却带意见" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,comment) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','2026-06-11 10:00:00','意见')"
run_expect_fail "APPROVED 无处理时间" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at,handled_by) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','APPROVED','2026-06-11 10:00:00',1)"
run_expect_fail "处理时间早于提交时间" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at,handled_by,handled_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','APPROVED','2026-06-11 10:00:00',1,'2026-06-11 09:59:59')"
run_expect_fail "REJECTED 无意见" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at,handled_by,handled_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','REJECTED','2026-06-11 10:00:00',1,'2026-06-11 11:00:00')"
run_expect_fail "REJECTED 意见为空白" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at,handled_by,handled_at,comment) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','REJECTED','2026-06-11 10:00:00',1,'2026-06-11 11:00:00','   ')"
run_expect_fail "处理人不存在（外键）" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at,handled_by,handled_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','APPROVED','2026-06-11 10:00:00',999,'2026-06-11 11:00:00')"
run_expect_fail "同人同日同方向已有待审（active_kind 唯一键）" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (1,'2026-06-10','FIX_OUT','18:05:00','重复','2026-06-11 09:00:00')"
run_expect_ok "合法的 REJECTED（带意见）" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,status,submitted_at,handled_by,handled_at,comment) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','REJECTED','2026-06-11 10:00:00',1,'2026-06-11 11:00:00','资料不足')"
run_expect_ok "同日不同方向可各有一条待审" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-12','FIX_IN','09:00:00','补上班','2026-06-11 10:00:00'),(2,'2026-06-12','FIX_OUT','18:10:00','补下班','2026-06-11 10:05:00')"
run_expect_ok "补卡时间边界 23:59:59" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-12','FIX_IN','23:59:59','理由','2026-06-11 10:00:00')"
run_expect_ok "驳回后可重新提交同方向" "UPDATE attendance_request SET status='REJECTED', handled_by=1, handled_at='2026-06-11 09:30:00', comment='请补充说明' WHERE id=1; INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (1,'2026-06-10','FIX_OUT','18:01:00','重新提交','2026-06-11 10:00:00')"

echo "== 7. overtime_request =="
run_expect_fail "start_time = end_time" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','18:00:00','18:00:00','理由','2026-06-15 10:00:00')"
run_expect_fail "start_time > end_time" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','20:00:00','18:00:00','理由','2026-06-15 10:00:00')"
run_expect_fail "end_time 超过 23:59:59" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','18:00:00','24:00:00','理由','2026-06-15 10:00:00')"
run_expect_fail "start_time 早于 00:00:00" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','-01:00:00','18:00:00','理由','2026-06-15 10:00:00')"
run_expect_fail "reason 为空白" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','18:00:00','19:00:00','   ','2026-06-15 10:00:00')"
run_expect_fail "status 非法" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','DONE','2026-06-15 10:00:00')"
run_expect_fail "PENDING 却带处理人" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at,handled_by) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','2026-06-15 10:00:00',1)"
run_expect_fail "PENDING 却带处理时间" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at,handled_at) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','2026-06-15 10:00:00','2026-06-15 11:00:00')"
run_expect_fail "PENDING 却带意见" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at,comment) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','2026-06-15 10:00:00','意见')"
run_expect_fail "APPROVED 缺处理人" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_at) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','APPROVED','2026-06-15 10:00:00','2026-06-15 11:00:00')"
run_expect_fail "APPROVED 缺处理时间" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_by) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','APPROVED','2026-06-15 10:00:00',1)"
run_expect_fail "处理时间早于提交时间" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_by,handled_at) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','APPROVED','2026-06-15 10:00:00',1,'2026-06-15 09:59:59')"
run_expect_fail "REJECTED 无意见" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_by,handled_at) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','REJECTED','2026-06-15 10:00:00',1,'2026-06-15 11:00:00')"
run_expect_fail "REJECTED 意见为空白" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_by,handled_at,comment) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','REJECTED','2026-06-15 10:00:00',1,'2026-06-15 11:00:00','   ')"
run_expect_fail "职工不存在（外键）" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (999,'2026-06-16','18:00:00','19:00:00','理由','2026-06-15 10:00:00')"
run_expect_fail "当日无日历行（外键）" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2027-01-02','18:00:00','19:00:00','理由','2026-06-15 10:00:00')"
run_expect_fail "处理人不存在（外键）" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_by,handled_at) VALUES (2,'2026-06-16','18:00:00','19:00:00','理由','APPROVED','2026-06-15 10:00:00',999,'2026-06-15 11:00:00')"
run_expect_ok "合法 PENDING" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','18:00:00','20:00:00','理由','2026-06-15 10:00:00')"
run_expect_ok "合法 APPROVED（带意见）" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_by,handled_at,comment) VALUES (2,'2026-06-17','18:00:00','20:00:00','理由','APPROVED','2026-06-15 10:00:00',1,'2026-06-16 09:00:00','同意')"
run_expect_ok "合法 REJECTED（带意见）" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,status,submitted_at,handled_by,handled_at,comment) VALUES (2,'2026-06-17','19:00:00','21:00:00','理由','REJECTED','2026-06-15 10:00:00',1,'2026-06-16 09:00:00','资料不足')"
run_expect_fail "同人同日第二条待审/已批（active_date 唯一键）" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-18','18:00:00','19:00:00','第一条','2026-06-17 10:00:00'); INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-18','19:00:00','20:00:00','第二条','2026-06-17 10:05:00')"
run_expect_ok "驳回后可重提同日加班" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-23','18:00:00','19:00:00','第一次','2026-06-22 10:00:00'); UPDATE overtime_request SET status='REJECTED', handled_by=1, handled_at='2026-06-22 11:00:00', comment='驳回' WHERE employee_id=2 AND work_date='2026-06-23'; INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-23','18:00:00','20:00:00','重新提交','2026-06-22 12:00:00')"
run_expect_value "PENDING 的 active_date = work_date" "2026-06-16" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','18:00:00','20:00:00','理由','2026-06-15 10:00:00'); SELECT active_date FROM overtime_request WHERE employee_id=2 AND work_date='2026-06-16'"
run_expect_value "驳回后 active_date 为 NULL" "NULL" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-24','18:00:00','19:00:00','理由','2026-06-23 10:00:00'); UPDATE overtime_request SET status='REJECTED', handled_by=1, handled_at='2026-06-23 11:00:00', comment='驳回' WHERE employee_id=2 AND work_date='2026-06-24'; SELECT IFNULL(active_date,'NULL') FROM overtime_request WHERE employee_id=2 AND work_date='2026-06-24'"

echo "== 8. active_kind 与假种生成结果 =="
run_expect_value "PENDING 的 active_kind = kind" "FIX_OUT" "SELECT active_kind FROM attendance_request WHERE id=1"
run_expect_value "APPROVED 的 active_kind = kind" "LEAVE" "SELECT active_kind FROM attendance_request WHERE id=2"
run_expect_value "驳回后 active_kind 为 NULL" "NULL" "UPDATE attendance_request SET status='REJECTED', handled_by=1, handled_at='2026-06-11 09:30:00', comment='请补充说明' WHERE id=1; SELECT IFNULL(active_kind,'NULL') FROM attendance_request WHERE id=1"
run_expect_value "撤回后 active_kind 为 NULL" "NULL" "UPDATE attendance_request SET status='CANCELLED', handled_by=2, handled_at='2026-06-11 09:30:00' WHERE id=1; SELECT IFNULL(active_kind,'NULL') FROM attendance_request WHERE id=1"
run_expect_value "批准后 active_kind 仍为 kind" "FIX_OUT" "UPDATE attendance_request SET status='APPROVED', handled_by=1, handled_at='2026-06-11 09:30:00' WHERE id=1; SELECT active_kind FROM attendance_request WHERE id=1"
run_expect_value "已批假在视图中的 leave_type=PERSONAL" "PERSONAL" "SELECT leave_type FROM v_approved_day WHERE employee_id=1 AND work_date='2026-06-11'"
run_expect_value "已批补卡的 leave_type 为 NULL" "NULL" "UPDATE attendance_request SET status='APPROVED', handled_by=1, handled_at='2026-06-11 09:30:00' WHERE id=1; SELECT IFNULL(leave_type,'NULL') FROM v_approved_day WHERE employee_id=1 AND work_date='2026-06-10'"

echo "== 9. 视图每人日最多一行 =="
run_expect_value "v_raw_day 无重复（职工, 日期）" "0" "SELECT COUNT(*) FROM (SELECT employee_id, work_date FROM v_raw_day GROUP BY employee_id, work_date HAVING COUNT(*) > 1) t"
run_expect_value "v_approved_day 无重复（职工, 日期）" "0" "SELECT COUNT(*) FROM (SELECT employee_id, work_date FROM v_approved_day GROUP BY employee_id, work_date HAVING COUNT(*) > 1) t"

echo
echo "结果：通过 ${PASSED} 项，失败 ${FAILED} 项"
[[ "$FAILED" -eq 0 ]]
