#!/usr/bin/env bash
# check_migration.sh — 旧结构 → 2026-12-29 结构的迁移实测（在独立临时实例上执行）
#
# 覆盖：
#   1. 用 db/tests/fixtures/pre_20261229/ 的旧 01_schema/02_views/03_grants 与旧 seed（02、05）建“旧库”；
#   2. att_admin 执行 db/migrations/20261229_p0_expansion.sql（无 GRANT OPTION，授权步骤应跳过）；
#   3. 校验历史 LEAVE 回填（leave_type=PERSONAL、group_id=id）、FIX 两列 NULL、视图 9 列与 leave_type；
#   4. MySQL 管理员执行 db/migrations/20261229_p0_expansion_grants.sql 后，校验 att_app 新表权限；
#   5. 重跑迁移脚本验证幂等（不重复建列/约束/索引/表，数据与行数不变）；
#   6. 在升级后的库上实测新 CHECK/唯一键（LEAVE 缺假种、FIX 带假种、加班时间区间、重复加班、账号标志）；
#   7. 在升级后的库上载入新 seed/05_demo_2026_12.sql：9201–9203 多日假与 9301–9304 加班可插入，
#      旧行 9106 保持迁移回填的 PERSONAL（新种子的 SICK 不会被 IGNORE 覆盖）；
#   8. 在升级后的库上运行 check_constraints.sh 与 check_grants.sh。
#
# 用法：
#   bash db/tests/check_migration.sh
# 可覆盖：MIGRATION_DEV_DIR(默认 /tmp/attendance-migration-check)
#         MIGRATION_DEV_PORT(默认 3310)   # 勿与共享 3307、开发 3308 冲突
# 说明：脚本只操作自己启动的独立实例（由 db/dev_instance.sh 启动），会先 DROP 该实例上的
#       attendance 库再重建旧库；严禁把 MIGRATION_DEV_PORT 指向共享库。结束时停止该实例。
# 退出码：0 = 全部通过；非 0 = 有失败项（看 FAIL 行）。

set -uo pipefail

cd "$(dirname "$0")/../.."

DEV_DIR="${MIGRATION_DEV_DIR:-/tmp/attendance-migration-check}"
DEV_PORT="${MIGRATION_DEV_PORT:-3310}"
SOCK="$DEV_DIR/run/mysqld.sock"
HOST="127.0.0.1"
DB="attendance"
ATT_ADMIN_PASS="${MYSQL_ATT_ADMIN_PASSWORD:-AttendanceAdmin_2026!}"

FIX="db/tests/fixtures/pre_20261229"
TMP="$(mktemp -d /tmp/att-migration-check.XXXXXX)"

PASSED=0
FAILED=0
pass() { echo "PASS  $1"; PASSED=$((PASSED + 1)); }
fail() { echo "FAIL  $1"; FAILED=$((FAILED + 1)); }

stop_instance() {
  ATTENDANCE_DEV_DIR="$DEV_DIR" ATTENDANCE_DEV_PORT="$DEV_PORT" \
    bash db/dev_instance.sh stop >/dev/null 2>&1 || true
}
cleanup() {
  stop_instance
  rm -rf "$TMP"
}
trap cleanup EXIT

root_sql() {
  env -u MYSQL_HOST -u MYSQL_PORT -u MYSQL_PWD \
    mysql --default-character-set=utf8mb4 --socket="$SOCK" -uroot "$@"
}
att_sql() {
  MYSQL_PWD="$ATT_ADMIN_PASS" mysql --default-character-set=utf8mb4 \
    -h"$HOST" -P"$DEV_PORT" -uatt_admin -D"$DB" "$@"
}

echo "== 0. 启动独立实例 ${DEV_DIR} : ${DEV_PORT} 并重建 attendance 旧库"
ATTENDANCE_DEV_DIR="$DEV_DIR" ATTENDANCE_DEV_PORT="$DEV_PORT" \
  bash db/dev_instance.sh start >/dev/null || { echo "独立实例启动失败"; exit 1; }
root_sql -e "DROP DATABASE IF EXISTS \`${DB}\`;" || { echo "无法清理旧库（root 连接失败）"; exit 1; }

if ! root_sql < db/00_database.sql; then echo "00_database.sql 失败"; exit 1; fi
att_sql < "$FIX/01_schema.sql" || { echo "旧 01_schema 失败"; exit 1; }
att_sql < "$FIX/02_views.sql" || { echo "旧 02_views 失败"; exit 1; }
att_sql < db/seed/01_base.sql || { echo "seed/01_base 失败"; exit 1; }
att_sql < "$FIX/seed_02_demo.sql" || { echo "旧 seed_02 失败"; exit 1; }
att_sql < "$FIX/seed_05_demo_2026_12.sql" || { echo "旧 seed_05 失败"; exit 1; }
root_sql < "$FIX/03_grants.sql" || { echo "旧 03_grants 失败"; exit 1; }

echo "== 1. 前置断言：确实处于旧结构（6 表、无 leave_type、9 申请、107 打卡、视图 8 列）"
pre=$(att_sql -N -B -e "
  SELECT CONCAT_WS('|',
    (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'),
    (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'attendance_request' AND column_name = 'leave_type'),
    (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'overtime_request'),
    (SELECT COUNT(*) FROM attendance_request),
    (SELECT COUNT(*) FROM punch),
    (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'v_approved_day')
  );")
if [[ "$pre" == "6|0|0|9|107|8" ]]; then
  pass "旧库前置状态 $pre"
else
  fail "旧库前置状态异常：期望 6|0|0|9|107|8，实际 $pre"
fi

echo "== 2. att_admin 执行迁移脚本（应跳过授权步骤）"
if MYSQL_PWD="$ATT_ADMIN_PASS" mysql --default-character-set=utf8mb4 \
     -h"$HOST" -P"$DEV_PORT" -uatt_admin -D"$DB" \
     < db/migrations/20261229_p0_expansion.sql > "$TMP/migrate1.out" 2> "$TMP/migrate1.err"; then
  pass "迁移脚本第一次执行退出码 0"
else
  fail "迁移脚本第一次执行失败：$(head -n 3 "$TMP/migrate1.err" | tr '\n' ' ')"
fi
if grep -q 'MIGRATION CORE CHECKS: PASS (22/22)' "$TMP/migrate1.out"; then
  pass "迁移核心校验 PASS (22/22)"
else
  fail "迁移核心校验未通过：$(grep -n 'MIGRATION CORE CHECKS' "$TMP/migrate1.out" | tail -n 1)"
  grep 'FAIL' "$TMP/migrate1.out" | head -n 5 || true
fi
if grep -q 'GRANT STEP: SKIPPED' "$TMP/migrate1.out"; then
  pass "att_admin 无 GRANT OPTION，授权步骤按预期跳过并提示"
else
  fail "迁移脚本未输出授权跳过提示"
fi

echo "== 3. 回填与结构断言（升级后、补授权前）"
up=$(att_sql -N -B -e "
  SELECT CONCAT_WS('|',
    (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'),
    (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'attendance_request' AND column_name = 'leave_type'),
    (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'overtime_request'),
    (SELECT COUNT(*) FROM attendance_request),
    (SELECT COUNT(*) FROM attendance_request WHERE kind = 'LEAVE' AND leave_type = 'PERSONAL' AND group_id = id),
    (SELECT COUNT(*) FROM attendance_request WHERE kind = 'LEAVE'),
    (SELECT COUNT(*) FROM attendance_request WHERE kind IN ('FIX_IN','FIX_OUT') AND leave_type IS NULL AND group_id IS NULL),
    (SELECT COUNT(*) FROM attendance_request WHERE kind IN ('FIX_IN','FIX_OUT')),
    (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'v_approved_day')
  );")
if [[ "$up" == "7|1|1|9|4|4|5|5|9" ]]; then
  pass "升级后结构/回填状态 $up（6→7 表；4 条 LEAVE 全部 PERSONAL 且 group_id=id；5 条 FIX 两列 NULL）"
else
  fail "升级后结构/回填异常：期望 7|1|1|9|4|4|5|5|9，实际 $up"
fi

if [[ "$(att_sql -N -B -e "SELECT CONCAT_WS('|', leave_type, group_id) FROM attendance_request WHERE id = 2")" == "PERSONAL|2" ]]; then
  pass "历史 6/11 已批 LEAVE（id=2）回填为 PERSONAL、group_id=2"
else
  fail "6/11 LEAVE 回填异常"
fi
if [[ "$(att_sql -N -B -e "SELECT CONCAT_WS('|', leave_type, group_id) FROM attendance_request WHERE id IN (9102,9104,9106) ORDER BY id" | tr '\n' ';')" == "PERSONAL|9102;PERSONAL|9104;PERSONAL|9106;" ]]; then
  pass "历史 12 月 LEAVE（9102/9104/9106）均按契约默认回填为 PERSONAL、group_id=id（9106 旧值不保留，业务可后续修正）"
else
  fail "12 月历史 LEAVE 回填异常：$(att_sql -N -B -e "SELECT CONCAT_WS('|', id, leave_type, group_id) FROM attendance_request WHERE id IN (9102,9104,9106) ORDER BY id" | tr '\n' ';')"
fi
if [[ "$(att_sql -N -B -e "SELECT CONCAT_WS('|', IFNULL(leave_type,'NULL'), IFNULL(CAST(group_id AS CHAR),'NULL')) FROM attendance_request WHERE id = 1")" == "NULL|NULL" ]]; then
  pass "历史 6/10 FIX_OUT（id=1）两列保持 NULL"
else
  fail "历史 FIX 行两列未保持 NULL"
fi
if [[ "$(att_sql -N -B -e "SELECT CONCAT_WS('|', IFNULL(leave_type,'NULL'), CAST(is_leave AS CHAR), CAST(leave_request_id AS CHAR)) FROM v_approved_day WHERE employee_id = 1 AND work_date = '2026-06-11'")" == "PERSONAL|1|2" ]]; then
  pass "v_approved_day 升级后 leave_type=PERSONAL（9 列，旧 8 列语义不变）"
else
  fail "v_approved_day leave_type 异常"
fi

echo "== 4. 管理员补授权 + 重跑迁移（幂等 + 授权分支）"
if root_sql -D "$DB" < db/migrations/20261229_p0_expansion_grants.sql > "$TMP/grants.out" 2> "$TMP/grants.err"; then
  pass "管理员执行 20261229_p0_expansion_grants.sql 退出码 0"
else
  fail "补授权脚本失败：$(head -n 3 "$TMP/grants.err" | tr '\n' ' ')"
fi
priv=$(root_sql -N -B -e "
  SELECT CONCAT_WS('|',
    COUNT(DISTINCT GRANTEE),
    COUNT(DISTINCT PRIVILEGE_TYPE),
    SUM(PRIVILEGE_TYPE = 'DELETE'))
  FROM information_schema.TABLE_PRIVILEGES
  WHERE TABLE_SCHEMA = '${DB}' AND TABLE_NAME = 'overtime_request'
    AND GRANTEE LIKE '''att_app''@%';")
if [[ "$priv" == "2|3|0" ]]; then
  pass "补授权后 att_app 两主机各有 SELECT/INSERT/UPDATE 且无 DELETE（2|3|0）"
else
  fail "补授权结果异常：期望 2|3|0，实际 $priv"
fi
if MYSQL_PWD="$ATT_ADMIN_PASS" mysql --default-character-set=utf8mb4 \
     -h"$HOST" -P"$DEV_PORT" -uatt_admin -D"$DB" \
     < db/migrations/20261229_p0_expansion.sql > "$TMP/migrate2.out" 2> "$TMP/migrate2.err"; then
  pass "att_admin 重跑迁移退出码 0（幂等）"
else
  fail "att_admin 重跑迁移失败：$(head -n 3 "$TMP/migrate2.err" | tr '\n' ' ')"
fi
if grep -q 'MIGRATION CORE CHECKS: PASS (22/22)' "$TMP/migrate2.out" && grep -q 'MIGRATION GRANT CHECKS: SKIPPED' "$TMP/migrate2.out"; then
  pass "att_admin 重跑：核心 PASS (22/22)，授权校验因不可见而 SKIPPED（不误报）"
else
  fail "att_admin 重跑校验未通过：$(grep 'MIGRATION' "$TMP/migrate2.out" | tail -n 3 | tr '\n' ' ')"
fi
if root_sql -D "$DB" < db/migrations/20261229_p0_expansion.sql > "$TMP/migrate3.out" 2> "$TMP/migrate3.err"; then
  pass "root 执行迁移脚本退出码 0（走有 GRANT OPTION 的授权分支）"
else
  fail "root 执行迁移脚本失败：$(head -n 3 "$TMP/migrate3.err" | tr '\n' ' ')"
fi
if grep -q 'GRANT STEP: executed' "$TMP/migrate3.out" \
   && grep -q 'MIGRATION CORE CHECKS: PASS (22/22)' "$TMP/migrate3.out" \
   && grep -q 'MIGRATION GRANT CHECKS: PASS (2/2)' "$TMP/migrate3.out"; then
  pass "root 重跑：GRANT STEP executed，核心 PASS (22/22)，授权校验 PASS (2/2)"
else
  fail "root 重跑校验未通过：$(grep -E 'GRANT STEP|MIGRATION' "$TMP/migrate3.out" | tail -n 4 | tr '\n' ' ')"
fi
after_rerun=$(att_sql -N -B -e "SELECT CONCAT_WS('|', (SELECT COUNT(*) FROM attendance_request), (SELECT COUNT(*) FROM overtime_request), (SELECT COUNT(*) FROM department))")
if [[ "$after_rerun" == "9|0|3" ]]; then
  pass "重跑未改变数据（9 申请 / 0 加班 / 3 部门）"
else
  fail "重跑改变了数据：$after_rerun"
fi

echo "== 5. 迁移后的新约束实测（事务内回滚）"
check_reject() {
  local label="$1" stmt="$2" out
  if out=$(att_sql -e "START TRANSACTION; ${stmt}; ROLLBACK;" 2>&1); then
    fail "reject: ${label} — 语句竟然成功"
  else
    pass "reject: ${label} — $(printf '%s' "$out" | head -n 1)"
  fi
}
check_accept() {
  local label="$1" stmt="$2" out
  if out=$(att_sql -e "START TRANSACTION; ${stmt}; ROLLBACK;" 2>&1); then
    pass "accept: ${label}"
  else
    fail "accept: ${label} — $(printf '%s' "$out" | head -n 1)"
  fi
}
check_reject "LEAVE 缺 leave_type" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00')"
check_reject "LEAVE 假种非法" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00','VACATION')"
check_reject "FIX_IN 带 leave_type" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type) VALUES (2,'2026-06-12','FIX_IN','09:00:00','理由','2026-06-11 10:00:00','PERSONAL')"
check_accept "LEAVE 合法假种 SICK" "INSERT INTO attendance_request(employee_id,work_date,kind,proposed_time,reason,submitted_at,leave_type,group_id) VALUES (2,'2026-06-17','LEAVE',NULL,'理由','2026-06-16 10:00:00','SICK',0)"
check_reject "account.must_change_password 非 0/1" "INSERT INTO account(username,password_hash,role,employee_id,must_change_password) VALUES ('probe','x','EMPLOYEE',4,2)"
check_reject "account.temp_password_used 非 0/1" "INSERT INTO account(username,password_hash,role,employee_id,temp_password_used) VALUES ('probe','x','EMPLOYEE',4,2)"
check_reject "加班 start >= end" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','19:00:00','18:00:00','理由','2026-06-15 10:00:00')"
check_reject "加班 同人同日重复（active_date 唯一键）" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-18','18:00:00','19:00:00','一','2026-06-17 10:00:00'); INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-18','19:00:00','20:00:00','二','2026-06-17 10:05:00')"
check_accept "加班 合法待审" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at) VALUES (2,'2026-06-16','18:00:00','20:00:00','理由','2026-06-15 10:00:00')"
check_reject "加班 PENDING 带处理人" "INSERT INTO overtime_request(employee_id,work_date,start_time,end_time,reason,submitted_at,handled_by) VALUES (2,'2026-06-16','18:00:00','20:00:00','理由','2026-06-15 10:00:00',1)"

echo "== 6. 升级后的库载入新 seed/05（旧行 9101–9107 已存在，新行 9201–9203 / 9301–9304 插入）"
if att_sql < db/seed/05_demo_2026_12.sql > "$TMP/seed05.out" 2> "$TMP/seed05.err"; then
  pass "在升级后的库执行新 seed/05 退出码 0"
else
  fail "升级库执行新 seed/05 失败：$(head -n 3 "$TMP/seed05.err" | tr '\n' ' ')"
fi
newrows=$(att_sql -N -B -e "
  SELECT CONCAT_WS('|',
    (SELECT COUNT(*) FROM attendance_request WHERE id IN (9201,9202,9203)),
    (SELECT COUNT(*) FROM attendance_request WHERE id IN (9201,9202,9203) AND leave_type = 'ANNUAL' AND group_id = 9201 AND status = 'PENDING'),
    (SELECT COUNT(*) FROM overtime_request WHERE id IN (9301,9302,9303,9304)),
    (SELECT COUNT(*) FROM attendance_request),
    (SELECT COUNT(*) FROM overtime_request),
    (SELECT COUNT(*) FROM punch),
    (SELECT COUNT(*) FROM attendance_request WHERE id = 9106),
    (SELECT leave_type FROM attendance_request WHERE id = 9106)
  );")
if [[ "$newrows" == "3|3|4|12|4|107|1|PERSONAL" ]]; then
  pass "升级库 + 新 seed/05：多日假 3 行、加班 4 行；总申请 12（旧 9 + 新 3）、打卡仍 107；旧 9106 保持迁移值 PERSONAL"
else
  fail "升级库 + 新 seed/05 结果异常：期望 3|3|4|12|4|107|1|PERSONAL，实际 $newrows"
fi

echo "== 7. 升级后的库运行约束与权限测试（check_constraints.sh / check_grants.sh）"
if MYSQL_PORT="$DEV_PORT" bash db/tests/check_constraints.sh > "$TMP/constraints.out" 2>&1; then
  pass "升级库 check_constraints.sh：$(grep '结果：' "$TMP/constraints.out" | tail -n 1)"
else
  fail "升级库 check_constraints.sh 失败：$(grep '^FAIL' "$TMP/constraints.out" | head -n 3 | tr '\n' ' ')"
fi
if MYSQL_PORT="$DEV_PORT" bash db/tests/check_grants.sh > "$TMP/grants_chk.out" 2>&1; then
  pass "升级库 check_grants.sh：$(grep '结果：' "$TMP/grants_chk.out" | tail -n 1)"
else
  fail "升级库 check_grants.sh 失败：$(grep '^FAIL' "$TMP/grants_chk.out" | head -n 3 | tr '\n' ' ')"
fi

echo
echo "结果：通过 ${PASSED} 项，失败 ${FAILED} 项"
[[ "$FAILED" -eq 0 ]]
