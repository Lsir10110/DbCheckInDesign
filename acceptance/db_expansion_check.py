#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""db_expansion_check.py — P0 扩展数据层与迁移演练验收（隔离库，不触碰共享 3307）

覆盖：
  * 扩展后数据层：7 表、overtime_request（12 列/4 CHECK/4 索引/唯一键/3 FK/生成列）、
    attendance_request 新列与 CHECK、account 两列与 CHECK、v_approved_day 9 列、
    v_raw_day 4 列不变、att_app 对 overtime_request 的权限；
  * seed_05（2026-12 演示）在全新演示库中的关键事实；
  * 数据库约束负向测试（全部在事务中执行并回滚，不留残留）；
  * 迁移演练：在临时库 attendance_mig_qa 装入 2026-12-29 之前的旧结构+旧演示数据，
    执行 db/migrations/20261229_p0_expansion.sql 两次（幂等），断言回填与校验汇总。
    仅当提供 --mysql-socket 时执行（run_acceptance.sh 会传入私有实例 socket）。

用法（隔离实例）：
  python3 acceptance/db_expansion_check.py \
    --mysql-port 3317 --mysql-socket /tmp/att-acceptance-mysql/run/mysqld.sock \
    --mysql-password 'AttendanceAdmin_2026!' --out acceptance/evidence/<ts>/08c-db-expansion.json

退出码：0 全通过；1 有失败项；2 无法连接主库/缺少 mysql 客户端。
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
MYSQL = shutil.which("mysql") or "mysql"
RESULTS = []
TOTAL = 0
PASSED = 0
FAILED = 0
CURRENT_CASE = "DB-main"


def parse_args():
    ap = argparse.ArgumentParser(description="P0 扩展数据层/迁移演练验收（隔离库）")
    ap.add_argument("--mysql-host", default="127.0.0.1")
    ap.add_argument("--mysql-port", type=int, default=3317)
    ap.add_argument("--mysql-db", default="attendance")
    ap.add_argument("--mysql-user", default="att_admin")
    ap.add_argument("--mysql-password", default="AttendanceAdmin_2026!")
    ap.add_argument("--mysql-socket", default="", help="私有实例 root socket；提供才执行迁移演练")
    ap.add_argument("--migration", default=os.path.join(ROOT, "db", "migrations", "20261229_p0_expansion.sql"))
    ap.add_argument("--fixtures", default=os.path.join(ROOT, "db", "tests", "fixtures", "pre_20261229"))
    ap.add_argument("--base-seed", default=os.path.join(ROOT, "db", "seed", "01_base.sql"))
    ap.add_argument("--keep-migration-db", action="store_true")
    ap.add_argument("--out", default="")
    return ap.parse_args()


ARGS = parse_args()
DB = ARGS.mysql_db
MIG_DB = "attendance_mig_qa"
if MIG_DB == DB:
    MIG_DB = DB + "_mig"


def note(msg):
    print("[SKIP] %s %s" % (CURRENT_CASE, msg))


def check(name, cond, detail=""):
    global TOTAL, PASSED, FAILED
    TOTAL += 1
    if cond:
        PASSED += 1
        print("[PASS] %s %s" % (CURRENT_CASE, name))
    else:
        FAILED += 1
        print("[FAIL] %s %s" % (CURRENT_CASE, name))
        if detail:
            text = str(detail)
            if len(text) > 700:
                text = text[:700] + "…"
            print("       %s" % text.replace("\n", "\n       "))
    RESULTS.append({"case": CURRENT_CASE, "name": name, "passed": bool(cond)})


def clean_env():
    env = os.environ.copy()
    for key in ("MYSQL_HOST", "MYSQL_TCP_PORT", "MYSQL_PWD", "MYSQL_UNIX_PORT", "MYSQL_USER"):
        env.pop(key, None)
    return env


def mysql_run(sql=None, admin=True, db=None, force=False, file=None, timeout=300):
    """执行 mysql 客户端。-N -B 输出制表符分隔；返回 (stdout, stderr, rc)。"""
    cmd = [MYSQL, "--no-defaults", "--default-character-set=utf8mb4", "-N", "-B"]
    if force:
        cmd.append("--force")
    env = clean_env()
    if admin:
        cmd += ["-h", ARGS.mysql_host, "-P", str(ARGS.mysql_port), "-u", ARGS.mysql_user, "-D", db or DB]
        env["MYSQL_PWD"] = ARGS.mysql_password
    else:
        if not ARGS.mysql_socket:
            return "", "未提供 --mysql-socket", 2
        cmd += ["--socket", ARGS.mysql_socket, "-uroot"]
        if db:
            cmd += ["-D", db]
    if sql is not None:
        cmd += ["-e", sql]
    try:
        if file is not None:
            with open(file, "rb") as fh:
                proc = subprocess.run(cmd, stdin=fh, capture_output=True, timeout=timeout, env=env)
        else:
            proc = subprocess.run(cmd, input=b"", capture_output=True, timeout=timeout, env=env)
    except Exception as exc:  # noqa: BLE001
        return "", str(exc), 1
    return (
        proc.stdout.decode("utf-8", "replace"),
        proc.stderr.decode("utf-8", "replace"),
        proc.returncode,
    )


def qcheck(name, query, expected, admin=True, db=None, root=False):
    out, err, rc = mysql_run(query, admin=admin and not root, db=db)
    got = (out or "").strip()
    ok = rc == 0 and got == expected
    detail = ""
    if not ok:
        detail = "expected=%r got=%r rc=%s stderr=%s" % (expected, got, rc, (err or "").strip()[-400:])
    check(name, ok, detail)
    return got


def qcheck_root(name, query, expected):
    return qcheck(name, query, expected, admin=False, db=MIG_DB, root=True)


def neg_check(name, stmt, marker):
    """负向约束测试：事务内执行，--force 保证出错后仍执行 ROLLBACK。

    marker 可为字符串或字符串元组：多约束同时可能被违反时，任一约束拒绝即视为通过。
    """
    out, err, rc = mysql_run("START TRANSACTION;\n" + stmt + ";\nROLLBACK;", admin=True, force=True)
    combined = (out or "") + "\n" + (err or "")
    markers = marker if isinstance(marker, (tuple, list)) else (marker,)
    ok = "ERROR " in combined and any(m in combined for m in markers)
    check(name, ok, combined.strip()[-500:])


def txn_ok_check(name, stmt, marker):
    """正向约束测试：事务内执行成功后输出标记并回滚；失败则不得出现标记。"""
    out, err, rc = mysql_run(
        "START TRANSACTION;\n" + stmt + ";\nSELECT '%s';\nROLLBACK;" % marker, admin=True
    )
    combined = (out or "") + "\n" + (err or "")
    ok = rc == 0 and marker in (out or "") and "ERROR " not in combined
    check(name, ok, combined.strip()[-500:])


# ============================================================ 主库：扩展后数据层
def db_main_checks():
    global CURRENT_CASE
    CURRENT_CASE = "DB-main"
    print("\n=== 主库 %s：扩展后数据层 ===" % DB)

    qcheck("D01 基础表 7 张", "SELECT COUNT(*) FROM information_schema.TABLES "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'", "7")
    qcheck("D02 视图 2 个", "SELECT COUNT(*) FROM information_schema.VIEWS WHERE TABLE_SCHEMA=DATABASE()", "2")

    qcheck("D03 overtime_request 12 列",
           "SELECT COUNT(*) FROM information_schema.COLUMNS "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='overtime_request'", "12")
    qcheck("D04 overtime_request 4 个命名 CHECK",
           "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS "
           "WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='overtime_request' AND CONSTRAINT_TYPE='CHECK' "
           "AND CONSTRAINT_NAME IN ('ck_overtime_time_range','ck_overtime_reason','ck_overtime_status','ck_overtime_handling')", "4")
    qcheck("D05 overtime_request 4 个命名索引",
           "SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='overtime_request' "
           "AND INDEX_NAME IN ('uq_overtime_active','idx_overtime_employee_date','idx_overtime_date_employee','idx_overtime_status_submitted')", "4")
    qcheck("D06 uq_overtime_active = (employee_id,active_date) 唯一",
           "SELECT CONCAT(MIN(NON_UNIQUE),':',GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)) "
           "FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='overtime_request' "
           "AND INDEX_NAME='uq_overtime_active'", "0:employee_id,active_date")
    qcheck("D07 active_date 为 STORED 生成列",
           "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() "
           "AND TABLE_NAME='overtime_request' AND COLUMN_NAME='active_date' "
           "AND EXTRA LIKE '%GENERATED%' AND EXTRA LIKE '%STORED%'", "1")
    qcheck("D08 overtime_request 3 个外键",
           "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() "
           "AND TABLE_NAME='overtime_request' AND CONSTRAINT_TYPE='FOREIGN KEY' "
           "AND CONSTRAINT_NAME IN ('fk_overtime_employee','fk_overtime_work_calendar','fk_overtime_handled_by')", "3")

    qcheck("D09 attendance_request 新增 2 个可空列",
           "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() "
           "AND TABLE_NAME='attendance_request' AND COLUMN_NAME IN ('leave_type','group_id') AND IS_NULLABLE='YES'", "2")
    qcheck("D10 leave_type = varchar(8)/可空/utf8mb4_0900_bin",
           "SELECT CONCAT(COLUMN_TYPE,'|',IS_NULLABLE,'|',COLLATION_NAME) FROM information_schema.COLUMNS "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='attendance_request' AND COLUMN_NAME='leave_type'",
           "varchar(8)|YES|utf8mb4_0900_bin")
    qcheck("D11 group_id = bigint unsigned/可空",
           "SELECT CONCAT(COLUMN_TYPE,'|',IS_NULLABLE) FROM information_schema.COLUMNS "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='attendance_request' AND COLUMN_NAME='group_id'",
           "bigint unsigned|YES")
    qcheck("D12 idx_request_group 存在",
           "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() "
           "AND TABLE_NAME='attendance_request' AND INDEX_NAME='idx_request_group' AND SEQ_IN_INDEX=1 AND COLUMN_NAME='group_id'", "1")
    qcheck("D13 ck_request_leave_type 为 CHECK",
           "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() "
           "AND TABLE_NAME='attendance_request' AND CONSTRAINT_TYPE='CHECK' AND CONSTRAINT_NAME='ck_request_leave_type'", "1")

    qcheck("D14 account 两列 NOT NULL DEFAULT 0",
           "SELECT GROUP_CONCAT(CONCAT(COLUMN_NAME,':',IS_NULLABLE,':',COLUMN_DEFAULT) ORDER BY ORDINAL_POSITION) "
           "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='account' "
           "AND COLUMN_NAME IN ('must_change_password','temp_password_used')",
           "must_change_password:NO:0,temp_password_used:NO:0")
    qcheck("D15 account 两列为 tinyint unsigned",
           "SELECT GROUP_CONCAT(COLUMN_TYPE ORDER BY ORDINAL_POSITION) FROM information_schema.COLUMNS "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='account' "
           "AND COLUMN_NAME IN ('must_change_password','temp_password_used')",
           "tinyint unsigned,tinyint unsigned")
    qcheck("D16 account 两个命名 CHECK",
           "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() "
           "AND TABLE_NAME='account' AND CONSTRAINT_TYPE='CHECK' "
           "AND CONSTRAINT_NAME IN ('ck_account_must_change_password','ck_account_temp_password_used')", "2")

    qcheck("D17 v_approved_day 9 列且 leave_type 为末列",
           "SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) FROM information_schema.COLUMNS "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='v_approved_day'",
           "employee_id,work_date,is_leave,fix_in,fix_out,leave_request_id,in_request_id,out_request_id,leave_type")
    qcheck("D18 v_raw_day 4 列不变",
           "SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) FROM information_schema.COLUMNS "
           "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='v_raw_day'",
           "employee_id,work_date,raw_in,raw_out")

    qcheck("D19 所有 LEAVE 行 leave_type/group_id 非空",
           "SELECT COUNT(*) FROM attendance_request WHERE kind='LEAVE' AND (leave_type IS NULL OR group_id IS NULL)", "0")
    qcheck("D20 所有 FIX 行 leave_type/group_id 为 NULL",
           "SELECT COUNT(*) FROM attendance_request WHERE kind IN ('FIX_IN','FIX_OUT') "
           "AND (leave_type IS NOT NULL OR group_id IS NOT NULL)", "0")
    qcheck("D21 account 两标志取值仅 0/1",
           "SELECT COUNT(*) FROM account WHERE must_change_password NOT IN (0,1) OR temp_password_used NOT IN (0,1)", "0")
    qcheck("D22 演示库 seed：12 月 10 条申请 / 4 条加班 / 102 条打卡",
           "SELECT CONCAT((SELECT COUNT(*) FROM attendance_request WHERE work_date BETWEEN '2026-12-01' AND '2026-12-31'),"
           "'/',(SELECT COUNT(*) FROM overtime_request),"
           "'/',(SELECT COUNT(*) FROM punch WHERE work_date BETWEEN '2026-12-01' AND '2026-12-31'))", "10/4/102")
    qcheck("D23 加班 seed 状态与 active_date",
           "SELECT GROUP_CONCAT(CONCAT(id,':',status,':',IFNULL(active_date,'NULL')) ORDER BY id) FROM overtime_request",
           "9301:APPROVED:2026-12-09,9302:APPROVED:2026-12-10,9303:PENDING:2026-12-23,9304:REJECTED:NULL")
    qcheck("D24 请假 seed 假种与组",
           "SELECT GROUP_CONCAT(CONCAT(id,':',leave_type,':',group_id) ORDER BY id) "
           "FROM attendance_request WHERE kind='LEAVE'",
           "2:PERSONAL:2,9102:PERSONAL:9102,9104:PERSONAL:9104,9106:SICK:9106,9201:ANNUAL:9201,9202:ANNUAL:9201,9203:ANNUAL:9201")
    qcheck("D25 多日假组大小（9201 组 3 行，其余单日 1 行）",
           "SELECT GROUP_CONCAT(CONCAT(group_id,':',c) ORDER BY group_id) FROM "
           "(SELECT group_id, COUNT(*) c FROM attendance_request WHERE kind='LEAVE' GROUP BY group_id) t",
           "2:1,9102:1,9104:1,9106:1,9201:3")
    qcheck("D26 多日假 group_id = 组内最小 id（仅 9201 组非自身）",
           "SELECT COUNT(*) FROM attendance_request WHERE kind='LEAVE' AND group_id<>id AND group_id<>9201", "0")
    qcheck("D27 v_approved_day 假种映射（PERSONAL:2、SICK:1）",
           "SELECT GROUP_CONCAT(CONCAT(leave_type,':',c) ORDER BY leave_type) FROM "
           "(SELECT leave_type, COUNT(*) c FROM v_approved_day WHERE is_leave=1 GROUP BY leave_type) t",
           "PERSONAL:2,SICK:1")

    # 负向约束测试（事务内，全部回滚）
    print("\n--- DB 约束负向验证（事务内回滚） ---")
    neg_check("D29 加班起止相等被 ck_overtime_time_range 拒绝",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at) "
              "VALUES (1,'2026-12-04','18:00:00','18:00:00','测试','PENDING','2026-12-04 19:00:00')",
              "ck_overtime_time_range")
    neg_check("D30 PENDING 带处理人被 ck_overtime_handling 拒绝",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at,"
              "handled_by,handled_at,comment) VALUES (1,'2026-12-04','18:00:00','19:00:00','测试','PENDING',"
              "'2026-12-04 19:00:00',1,'2026-12-04 20:00:00','同意')", "ck_overtime_handling")
    neg_check("D31 REJECTED 缺意见被 ck_overtime_handling 拒绝",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at,"
              "handled_by,handled_at,comment) VALUES (1,'2026-12-04','18:00:00','19:00:00','测试','REJECTED',"
              "'2026-12-04 19:00:00',1,'2026-12-04 20:00:00',NULL)", "ck_overtime_handling")
    neg_check("D32 APPROVED 处理早于提交被 ck_overtime_handling 拒绝",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at,"
              "handled_by,handled_at,comment) VALUES (1,'2026-12-04','18:00:00','19:00:00','测试','APPROVED',"
              "'2026-12-04 19:00:00',1,'2026-12-04 18:00:00','同意')", "ck_overtime_handling")
    neg_check("D33 同员工同日重复待审/已批被 uq_overtime_active 拒绝",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at) "
              "VALUES (1,'2026-12-09','18:00:00','19:00:00','重复','PENDING','2026-12-09 19:00:00')",
              "uq_overtime_active")
    neg_check("D34 加班理由空白被 ck_overtime_reason 拒绝",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at) "
              "VALUES (1,'2026-12-04','18:00:00','19:00:00','   ','PENDING','2026-12-04 19:00:00')",
              "ck_overtime_reason")
    neg_check("D35 加班状态非法被 CHECK 拒绝（ck_overtime_status/ck_overtime_handling）",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at) "
              "VALUES (1,'2026-12-04','18:00:00','19:00:00','测试','DONE','2026-12-04 19:00:00')",
              ("ck_overtime_status", "ck_overtime_handling"))
    neg_check("D36 加班日期不在工作日历被 fk_overtime_work_calendar 拒绝",
              "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at) "
              "VALUES (1,'2026-11-30','18:00:00','19:00:00','测试','PENDING','2026-11-30 19:00:00')",
              "fk_overtime_work_calendar")
    neg_check("D37 请假缺 leave_type 被 ck_request_leave_type 拒绝",
              "INSERT INTO attendance_request (employee_id,work_date,kind,proposed_time,reason,status,submitted_at) "
              "VALUES (1,'2026-12-04','LEAVE',NULL,'测试','PENDING','2026-12-04 10:00:00')",
              "ck_request_leave_type")
    neg_check("D38 请假假种非法被 ck_request_leave_type 拒绝",
              "INSERT INTO attendance_request (employee_id,work_date,kind,proposed_time,reason,status,submitted_at,"
              "leave_type,group_id) VALUES (1,'2026-12-04','LEAVE',NULL,'测试','PENDING','2026-12-04 10:00:00','BAD',NULL)",
              "ck_request_leave_type")
    neg_check("D39 补卡带 leave_type 被 ck_request_leave_type 拒绝",
              "INSERT INTO attendance_request (employee_id,work_date,kind,proposed_time,reason,status,submitted_at,"
              "leave_type,group_id) VALUES (1,'2026-12-04','FIX_IN','09:00:00','测试','PENDING','2026-12-04 10:00:00','PERSONAL',NULL)",
              "ck_request_leave_type")
    neg_check("D40 account 标志只能 0/1（UPDATE 2 被拒）",
              "UPDATE account SET must_change_password=2 WHERE id=1", "ck_account_must_change_password")

    # 正向：约定 group_id 无 DB 非空 CHECK；被驳回的加班不占唯一键
    print("\n--- DB 约定正向验证（事务内回滚） ---")
    txn_ok_check("D41 DB 不强制 LEAVE.group_id 非空（无 NOT NULL CHECK）",
                 "INSERT INTO attendance_request (employee_id,work_date,kind,proposed_time,reason,status,submitted_at,"
                 "leave_type,group_id) VALUES (1,'2026-12-04','LEAVE',NULL,'组可空验证','PENDING',"
                 "'2026-12-04 10:00:00','PERSONAL',NULL)", "GROUP_ID_NULL_OK")
    txn_ok_check("D42 被驳回加班不占位：E03 12/22 可重提 PENDING",
                 "INSERT INTO overtime_request (employee_id,work_date,start_time,end_time,reason,status,submitted_at) "
                 "VALUES (3,'2026-12-22','19:00:00','20:00:00','重提','PENDING','2026-12-22 21:00:00')",
                 "REAPPLY_OK")

    # 授权（需 root socket；att_admin 看不到他人授权）
    if ARGS.mysql_socket:
        out, err, rc = mysql_run(
            "SELECT GROUP_CONCAT(DISTINCT PRIVILEGE_TYPE ORDER BY PRIVILEGE_TYPE) "
            "FROM information_schema.TABLE_PRIVILEGES WHERE TABLE_SCHEMA='%s' AND TABLE_NAME='overtime_request' "
            "AND GRANTEE LIKE '''att_app''@%%'" % DB, admin=False)
        got = (out or "").strip()
        check("D43 att_app 对 overtime_request 仅 SELECT/INSERT/UPDATE",
              rc == 0 and got == "INSERT,SELECT,UPDATE", "got=%r rc=%s stderr=%s" % (got, rc, (err or "").strip()[-300:]))
        qcheck("D44 att_app 对 overtime_request 无 DELETE",
               "SELECT COUNT(*) FROM information_schema.TABLE_PRIVILEGES WHERE TABLE_SCHEMA='%s' "
               "AND TABLE_NAME='overtime_request' AND GRANTEE LIKE '''att_app''@%%' AND PRIVILEGE_TYPE='DELETE'" % DB,
               "0", admin=False)
    else:
        note("未提供 --mysql-socket：跳过 att_app 授权复核")


# ============================================================ 迁移演练（旧结构 → 新结构）
def db_migration_checks():
    global CURRENT_CASE
    CURRENT_CASE = "DB-migration"
    print("\n=== 迁移演练（临时库 %s） ===" % MIG_DB)
    if not ARGS.mysql_socket:
        note("未提供 --mysql-socket：跳过迁移演练")
        return
    if not os.path.exists(ARGS.migration):
        check("M01 迁移脚本存在", False, ARGS.migration)
        return
    if not os.path.isdir(ARGS.fixtures):
        check("M01 旧结构夹具目录存在", False, ARGS.fixtures)
        return

    out, err, rc = mysql_run("SELECT 1", admin=False)
    if rc != 0:
        check("M01 root socket 可连接", False, "rc=%s %s" % (rc, (err or "").strip()[-300:]))
        return
    check("M01 root socket 可连接", True)

    setup_sql = ("DROP DATABASE IF EXISTS `%s`;\n"
                 "CREATE DATABASE `%s` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;" % (MIG_DB, MIG_DB))
    out, err, rc = mysql_run(setup_sql, admin=False)
    if rc != 0:
        check("M01 创建临时迁移库", False, (err or "").strip()[-300:])
        return
    check("M01 创建临时迁移库", True)

    try:
        files = [
            (os.path.join(ARGS.fixtures, "01_schema.sql"), "旧结构 6 表"),
            (os.path.join(ARGS.fixtures, "02_views.sql"), "旧视图（8 列）"),
            (ARGS.base_seed, "基础管理员"),
            (os.path.join(ARGS.fixtures, "seed_02_demo.sql"), "旧 2026-06 演示数据"),
            (os.path.join(ARGS.fixtures, "seed_05_demo_2026_12.sql"), "旧 2026-12 演示数据"),
        ]
        ok = True
        for path, label in files:
            if not os.path.exists(path):
                check("M02 装载 %s" % label, False, "缺少 " + path)
                ok = False
                break
            out, err, rc = mysql_run(db=MIG_DB, file=path, admin=False)
            check("M02 装载 %s" % label, rc == 0, (err or "").strip()[-400:] if rc != 0 else "")
            if rc != 0:
                ok = False
                break
        if not ok:
            return

        def apply_migration(tag):
            out, err, rc = mysql_run(db=MIG_DB, file=ARGS.migration, admin=False)
            txt = (out or "") + "\n" + (err or "")
            m = re.search(r"MIGRATION CORE CHECKS: PASS \((\d+)/(\d+)\)", txt)
            passed = rc == 0 and m is not None and m.group(1) == m.group(2) and int(m.group(1)) > 0
            detail = ""
            if not passed:
                detail = "rc=%s stderr=%s tail=%s" % (rc, (err or "").strip()[-500:], txt.strip()[-800:])
            check("M03 %s：rc=0 且 CORE CHECKS PASS" % tag, passed, detail)
            check("M03 %s：无 CORE FAIL 汇总" % tag, "MIGRATION CORE CHECKS: FAIL" not in txt, txt.strip()[-400:])
            return passed

        apply_migration("首次迁移")

        qcheck_root("M04 迁移后申请 9 行（4 假 + 5 补卡）",
                    "SELECT CONCAT((SELECT COUNT(*) FROM attendance_request),'/',"
                    "(SELECT COUNT(*) FROM attendance_request WHERE kind='LEAVE'),'/',"
                    "(SELECT COUNT(*) FROM attendance_request WHERE kind IN ('FIX_IN','FIX_OUT')))", "9/4/5")
        qcheck_root("M05 历史 4 条 LEAVE 回填 PERSONAL 且 group_id=id",
                    "SELECT CONCAT(COUNT(*),'/',SUM(leave_type='PERSONAL'),'/',SUM(group_id=id)) "
                    "FROM attendance_request WHERE kind='LEAVE'", "4/4/4")
        qcheck_root("M06 历史 5 条 FIX 两列保持 NULL",
                    "SELECT COUNT(*) FROM attendance_request WHERE kind IN ('FIX_IN','FIX_OUT') "
                    "AND (leave_type IS NOT NULL OR group_id IS NOT NULL)", "0")
        qcheck_root("M07 account 标志全 0",
                    "SELECT COUNT(*) FROM account WHERE must_change_password<>0 OR temp_password_used<>0", "0")
        qcheck_root("M08 overtime_request 建表成功且为空", "SELECT COUNT(*) FROM overtime_request", "0")
        qcheck_root("M09 迁移后 7 张基础表 / 2 个视图",
                    "SELECT CONCAT((SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='%s' "
                    "AND TABLE_TYPE='BASE TABLE'),'/',(SELECT COUNT(*) FROM information_schema.VIEWS "
                    "WHERE TABLE_SCHEMA='%s'))" % (MIG_DB, MIG_DB), "7/2")
        qcheck_root("M10 迁移后 v_approved_day 历史假种统一回填 PERSONAL（3 条已批假）",
                    "SELECT GROUP_CONCAT(CONCAT(leave_type,':',c) ORDER BY leave_type) FROM "
                    "(SELECT leave_type, COUNT(*) c FROM v_approved_day WHERE is_leave=1 GROUP BY leave_type) t",
                    "PERSONAL:3")
        qcheck_root("M11 迁移后 attendance_request 新列/索引/CHECK 就位",
                    "SELECT CONCAT((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='%s' "
                    "AND TABLE_NAME='attendance_request' AND COLUMN_NAME IN ('leave_type','group_id')),'/',"
                    "(SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='%s' "
                    "AND TABLE_NAME='attendance_request' AND INDEX_NAME='idx_request_group'),'/',"
                    "(SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='%s' "
                    "AND TABLE_NAME='attendance_request' AND CONSTRAINT_TYPE='CHECK' "
                    "AND CONSTRAINT_NAME='ck_request_leave_type'))" % (MIG_DB, MIG_DB, MIG_DB), "2/1/1")

        apply_migration("重复迁移（幂等）")
        qcheck_root("M12 重复迁移后数据不变（9/4/5）",
                    "SELECT CONCAT((SELECT COUNT(*) FROM attendance_request),'/',"
                    "(SELECT COUNT(*) FROM attendance_request WHERE kind='LEAVE'),'/',"
                    "(SELECT COUNT(*) FROM attendance_request WHERE kind IN ('FIX_IN','FIX_OUT')))", "9/4/5")
        qcheck_root("M13 重复迁移后历史假种保持 PERSONAL（4）且不重复加 CHECK",
                    "SELECT CONCAT((SELECT COUNT(*) FROM attendance_request WHERE kind='LEAVE' "
                    "AND leave_type='PERSONAL'),'/',(SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS "
                    "WHERE CONSTRAINT_SCHEMA='%s' AND TABLE_NAME='attendance_request' AND CONSTRAINT_TYPE='CHECK' "
                    "AND CONSTRAINT_NAME='ck_request_leave_type'))" % MIG_DB, "4/1")
        qcheck_root("M14 重复迁移后 overtime_request 仍为空、account 标志仍 0",
                    "SELECT CONCAT((SELECT COUNT(*) FROM overtime_request),'/',"
                    "(SELECT COUNT(*) FROM account WHERE must_change_password<>0 OR temp_password_used<>0))", "0/0")
    finally:
        if not ARGS.keep_migration_db:
            out, err, rc = mysql_run("DROP DATABASE IF EXISTS `%s`" % MIG_DB, admin=False)
            if rc != 0:
                note("删除临时迁移库 %s 失败：%s" % (MIG_DB, (err or "").strip()[-200:]))
            else:
                note("已删除临时迁移库 %s" % MIG_DB)
        else:
            note("按 --keep-migration-db 保留临时迁移库 %s" % MIG_DB)


def main():
    out, err, rc = mysql_run("SELECT 1", admin=True)
    if rc != 0:
        print("[ERROR] 无法连接隔离数据库 %s:%s（db=%s, user=%s）：%s"
              % (ARGS.mysql_host, ARGS.mysql_port, DB, ARGS.mysql_user, (err or "").strip()[-400:]))
        print("        请使用 acceptance/run_acceptance.sh 的隔离实例（默认 3317）；切勿指向共享 3307。")
        sys.exit(2)
    db_main_checks()
    db_migration_checks()
    print("\n=== 汇总 ===")
    print("total=%d passed=%d failed=%d" % (TOTAL, PASSED, FAILED))
    if ARGS.out:
        path = os.path.abspath(ARGS.out)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"total": TOTAL, "passed": PASSED, "failed": FAILED, "results": RESULTS},
                      f, ensure_ascii=False, indent=2)
        print("evidence: " + path)
    sys.exit(1 if FAILED else 0)


if __name__ == "__main__":
    main()
