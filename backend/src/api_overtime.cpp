#include "api.hpp"

#include <algorithm>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "errors.hpp"
#include "util.hpp"

namespace att {
namespace {

std::string overtime_record_select_sql() {
  return "SELECT o.id, o.employee_id, e.employee_no, e.name, e.department_id, d.name, "
         "       o.work_date, o.start_time, o.end_time, o.reason, o.status, o.submitted_at, "
         "       o.handled_by, "
         "       CASE WHEN ha.id IS NULL THEN NULL "
         "            WHEN ha.role = 'ADMIN' THEN ha.username "
         "            ELSE e.name END AS handler_name, "
         "       o.handled_at, o.comment "
         "FROM overtime_request o "
         "JOIN employee e ON e.id = o.employee_id "
         "JOIN department d ON d.id = e.department_id "
         "LEFT JOIN account ha ON ha.id = o.handled_by";
}

std::string col_required(const std::optional<std::string>& value, const char* name) {
  if (!value) throw data_inconsistent(std::string("加班记录缺少列：") + name);
  return *value;
}

uint64_t col_u64(const std::optional<std::string>& value, const char* name) {
  uint64_t out = 0;
  if (!value || !parse_u64(*value, out)) {
    throw data_inconsistent(std::string("加班记录列非数字：") + name);
  }
  return out;
}

std::optional<uint64_t> col_opt_u64(const std::optional<std::string>& value) {
  if (!value) return std::nullopt;
  uint64_t out = 0;
  if (!parse_u64(*value, out)) return std::nullopt;
  return out;
}

OvertimeRecord overtime_record_from_row(const std::vector<std::optional<std::string>>& row) {
  OvertimeRecord rec;
  rec.id = col_u64(row[0], "overtime_request.id");
  rec.employee_id = col_u64(row[1], "overtime_request.employee_id");
  rec.employee_no = col_required(row[2], "employee.employee_no");
  rec.employee_name = col_required(row[3], "employee.name");
  rec.department_id = col_u64(row[4], "employee.department_id");
  rec.department_name = col_required(row[5], "department.name");
  rec.work_date = col_required(row[6], "overtime_request.work_date");
  rec.start_time = col_required(row[7], "overtime_request.start_time");
  rec.end_time = col_required(row[8], "overtime_request.end_time");
  rec.reason = col_required(row[9], "overtime_request.reason");
  rec.status = col_required(row[10], "overtime_request.status");
  rec.submitted_at =
      db_time_to_api(col_required(row[11], "overtime_request.submitted_at"));
  rec.handled_by = col_opt_u64(row[12]);
  if (row[13]) rec.handler_name = *row[13];
  if (row[14]) rec.handled_at = db_time_to_api(*row[14]);
  if (row[15]) rec.review_comment = *row[15];
  return rec;
}

RawCards snapshot_raw(const MonthSnapshot& snap, uint64_t employee_id, const std::string& date) {
  RawCards raw;
  auto eit = snap.raw.find(employee_id);
  if (eit != snap.raw.end()) {
    auto dit = eit->second.find(date);
    if (dit != eit->second.end()) raw = dit->second;
  }
  return raw;
}

ApprovedCards snapshot_approved(const MonthSnapshot& snap, uint64_t employee_id,
                                const std::string& date) {
  ApprovedCards approved;
  auto eit = snap.approved.find(employee_id);
  if (eit != snap.approved.end()) {
    auto dit = eit->second.find(date);
    if (dit != eit->second.end()) approved = dit->second;
  }
  return approved;
}

void apply_overtime_derived(OvertimeRecord& rec, const MonthSnapshot& snap) {
  const RawCards raw = snapshot_raw(snap, rec.employee_id, rec.work_date);
  const ApprovedCards approved = snapshot_approved(snap, rec.employee_id, rec.work_date);
  const OvertimeDerived d = compute_overtime(rec.employee_no, rec.work_date, rec.start_time,
                                             rec.end_time, rec.status, raw, approved);
  rec.effective_in = d.effective_in;
  rec.effective_out = d.effective_out;
  rec.verification_status = d.verification_status;
  rec.overtime_minutes = d.overtime_minutes;
  rec.overtime_hours = d.overtime_hours;
}

}  // namespace

std::optional<OvertimeRecord> Api::find_overtime_record(DbConn& db, uint64_t id) {
  Statement st(db, overtime_record_select_sql() + " WHERE o.id = ?");
  st.i64(0, static_cast<int64_t>(id));
  Result r = st.query();
  if (r.empty()) return std::nullopt;
  OvertimeRecord rec = overtime_record_from_row(r.rows[0]);
  const auto next = add_days(rec.work_date, 1);
  if (!next) throw data_inconsistent("加班日期非法，无法计算次日");
  const MonthSnapshot snap = load_snapshot(db, rec.work_date, *next, rec.employee_id, false);
  apply_overtime_derived(rec, snap);
  return rec;
}

OvertimeRecord Api::require_overtime_record(DbConn& db, uint64_t id) {
  auto rec = find_overtime_record(db, id);
  if (!rec) throw not_found("加班申请不存在或不可用");
  return *rec;
}

// ---------- POST /overtime-requests ----------

void Api::handle_overtime_requests_post(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body =
        parse_json_object(req, {"work_date", "start_time", "end_time", "reason"});
    const std::string work_date = trim(require_string(body, "work_date"));
    if (!is_valid_date(work_date)) {
      throw invalid_field("work_date", "work_date 必须为 YYYY-MM-DD");
    }
    const std::string start_time = trim(require_string(body, "start_time"));
    if (!is_valid_time(start_time)) {
      throw invalid_field("start_time", "start_time 必须为 HH:mm:ss");
    }
    const std::string end_time = trim(require_string(body, "end_time"));
    if (!is_valid_time(end_time)) {
      throw invalid_field("end_time", "end_time 必须为 HH:mm:ss");
    }
    if (end_time <= start_time) {
      throw invalid_field("end_time", "end_time 必须晚于 start_time");
    }
    if (start_time < "18:00:00") {
      throw invalid_field("start_time", "工作日加班开始时间不得早于 18:00:00");
    }
    const std::string reason = require_text(body, "reason", 300, "加班事由");

    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_employee(auth);
    const uint64_t employee_id = *auth.user.employee_id;

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);
    // 取得互斥锁后再取时并校验日期（docs/02 R1）。
    const int64_t as_of = now_epoch();
    const std::string today = beijing_date(as_of);
    const std::string db_submitted = format_db_datetime(as_of);
    const EmployeeInfo emp = require_employee_exists(db, employee_id);

    // R7 校验顺序：字段/格式/时间规则 → 当前在职与日期窗口 → 日历 → 工作日 → 在职区间 → 冲突。
    if (!is_employed_on(emp, today)) {
      throw ApiError(422, "NOT_EMPLOYED", "当前不在职（入职前或已离职），不能提交加班申请",
                     "work_date");
    }
    if (work_date > today) {
      throw date_out_of_range("work_date", "加班日期不得晚于今天");
    }

    bool is_workday = false;
    {
      Statement st(db,
                   "SELECT is_workday FROM work_calendar WHERE work_date = ? FOR UPDATE");
      st.str(0, work_date);
      Result r = st.query();
      if (r.empty()) throw calendar_incomplete({work_date});
      is_workday = r.rows[0][0].value_or("0") == "1";
    }
    if (!is_workday) {
      throw not_workday("加班日期必须为工作日", "work_date");
    }
    if (!is_employed_on(emp, work_date)) {
      throw ApiError(422, "NOT_EMPLOYED", "加班日期不在职工在职区间内，不能提交申请",
                     "work_date");
    }

    {
      Statement st(db,
                   "SELECT id FROM overtime_request "
                   "WHERE employee_id = ? AND work_date = ? AND status IN ('PENDING', 'APPROVED') "
                   "LIMIT 1");
      st.i64(0, static_cast<int64_t>(employee_id)).str(1, work_date);
      Result r = st.query();
      if (!r.empty()) {
        ApiError err = request_conflict("该职工当日已有待审或已批准的加班申请，冲突日期：" +
                                        work_date);
        err.conflict_dates = std::vector<std::string>{work_date};
        throw err;
      }
    }

    uint64_t new_id = 0;
    try {
      Statement ins(db,
                    "INSERT INTO overtime_request "
                    "(employee_id, work_date, start_time, end_time, reason, status, "
                    " submitted_at, handled_by, handled_at, comment) "
                    "VALUES (?, ?, ?, ?, ?, 'PENDING', ?, NULL, NULL, NULL)");
      ins.i64(0, static_cast<int64_t>(employee_id))
          .str(1, work_date)
          .str(2, start_time)
          .str(3, end_time)
          .str(4, reason)
          .str(5, db_submitted);
      ins.exec();
      new_id = ins.insert_id();
    } catch (const DbError& e) {
      if (is_duplicate_key(e)) {
        ApiError err =
            request_conflict("该职工当日已有待审或已批准的加班申请，冲突日期：" + work_date);
        err.conflict_dates = std::vector<std::string>{work_date};
        throw err;
      }
      throw;
    }
    tx.commit();
    auto rec = find_overtime_record(db, new_id);
    if (!rec) throw data_inconsistent("加班申请已写入但无法读取");
    send_json(res, 201, Json(*rec), format_timestamp(as_of));
  });
}

// ---------- GET /overtime-requests ----------

void Api::handle_overtime_requests_get(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);

    const auto q =
        parse_query_params(req, {"month", "status", "employee_id", "page", "size"});
    std::optional<uint64_t> filter_employee;
    if (auth.user.role == "EMPLOYEE") {
      if (q.find("employee_id") != q.end()) {
        throw forbidden("职工身份只能查看本人加班申请，不能指定 employee_id");
      }
      if (!auth.user.employee_id) throw forbidden("职工账号未绑定职工");
      filter_employee = *auth.user.employee_id;
    } else if (auto v = query_optional(q, "employee_id")) {
      filter_employee = parse_id_value(*v, "employee_id");
    }

    std::optional<std::string> month;
    if (auto v = query_optional(q, "month")) {
      if (!is_valid_month(*v)) throw invalid_field("month", "month 必须为 YYYY-MM");
      month = *v;
    }
    std::optional<std::string> status;
    if (auto v = query_optional(q, "status")) {
      if (*v != "PENDING" && *v != "APPROVED" && *v != "REJECTED" && *v != "CANCELLED") {
        throw invalid_field("status", "status 只能为 PENDING、APPROVED、REJECTED 或 CANCELLED");
      }
      status = *v;
    }
    const Pagination pg = parse_pagination(q);

    std::string where = " WHERE 1=1";
    if (filter_employee) where += " AND o.employee_id = ?";
    if (month) where += " AND o.work_date >= ? AND o.work_date < ?";
    if (status) where += " AND o.status = ?";

    auto bind_where = [&](Statement& s) -> int {
      int idx = 0;
      if (filter_employee) s.i64(idx++, static_cast<int64_t>(*filter_employee));
      if (month) {
        s.str(idx++, month_start(*month));
        s.str(idx++, month_end_exclusive(*month));
      }
      if (status) s.str(idx++, *status);
      return idx;
    };

    uint64_t total = 0;
    {
      Statement cs(db, "SELECT COUNT(*) FROM overtime_request o" + where);
      bind_where(cs);
      Result r = cs.query();
      if (r.empty() || !parse_u64(r.rows[0][0].value_or(""), total)) {
        throw data_inconsistent("无法读取加班申请总数");
      }
    }

    std::vector<OvertimeRecord> records;
    {
      Statement st(db, overtime_record_select_sql() + where +
                           " ORDER BY o.submitted_at DESC, o.id DESC LIMIT ? OFFSET ?");
      int idx = bind_where(st);
      st.integer(idx++, pg.size);
      st.integer(idx++, pg.offset());
      Result r = st.query();
      for (const auto& row : r.rows) records.push_back(overtime_record_from_row(row));
    }

    if (!records.empty()) {
      std::string min_date = records.front().work_date;
      std::string max_date = records.front().work_date;
      for (const auto& rec : records) {
        if (rec.work_date < min_date) min_date = rec.work_date;
        if (rec.work_date > max_date) max_date = rec.work_date;
      }
      const auto max_next = add_days(max_date, 1);
      if (!max_next) throw data_inconsistent("加班日期非法，无法计算次日");
      const MonthSnapshot snap =
          load_snapshot(db, min_date, *max_next, filter_employee, false);
      for (auto& rec : records) apply_overtime_derived(rec, snap);
    }

    Json items = Json::array();
    for (const auto& rec : records) items.push_back(Json(rec));
    send_json(res, 200,
              Json{{"items", items}, {"total", total}, {"page", pg.page}, {"size", pg.size}},
              format_timestamp(as_of));
  });
}

// ---------- POST /overtime-requests/{id}/cancel ----------

void Api::handle_overtime_cancel(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const uint64_t overtime_id = parse_id_value(req.matches[1].str(), "id");
    parse_optional_empty_body(req);
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_employee(auth);
    const uint64_t employee_id = *auth.user.employee_id;

    // 先只读定位，统一处理不存在/他人申请。
    {
      Statement loc(db, "SELECT employee_id FROM overtime_request WHERE id = ?");
      loc.i64(0, static_cast<int64_t>(overtime_id));
      Result lr = loc.query();
      uint64_t owner = 0;
      if (lr.empty() || !parse_u64(lr.rows[0][0].value_or(""), owner) || owner != employee_id) {
        throw not_found("加班申请不存在或不可用");
      }
    }

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);
    const int64_t as_of = now_epoch();
    const std::string db_handled = format_db_datetime(as_of);

    {
      Statement st(db, "SELECT status FROM overtime_request WHERE id = ? FOR UPDATE");
      st.i64(0, static_cast<int64_t>(overtime_id));
      Result r = st.query();
      if (r.empty()) throw not_found("加班申请不存在或不可用");
      if (r.rows[0][0].value_or("") != "PENDING") {
        throw ApiError(409, "ALREADY_HANDLED", "该加班申请已处理，不能撤回");
      }
    }
    {
      Statement up(db,
                   "UPDATE overtime_request "
                   "SET status = 'CANCELLED', handled_by = ?, handled_at = ?, comment = NULL "
                   "WHERE id = ? AND status = 'PENDING'");
      up.i64(0, static_cast<int64_t>(auth.user.account_id))
          .str(1, db_handled)
          .i64(2, static_cast<int64_t>(overtime_id));
      if (up.exec() != 1) {
        throw ApiError(409, "ALREADY_HANDLED", "该加班申请已被处理，请刷新后查看");
      }
    }
    tx.commit();
    auto rec = find_overtime_record(db, overtime_id);
    if (!rec) throw data_inconsistent("加班申请已撤回但无法读取");
    send_json(res, 200, Json(*rec), format_timestamp(as_of));
  });
}

// ---------- POST /overtime-requests/{id}/review ----------

void Api::handle_overtime_review(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const uint64_t overtime_id = parse_id_value(req.matches[1].str(), "id");
    const Json body = parse_json_object(req, {"decision", "comment"});
    const std::string decision = trim(require_string(body, "decision"));
    if (decision != "APPROVED" && decision != "REJECTED") {
      throw invalid_field("decision", "decision 只能为 APPROVED 或 REJECTED");
    }
    std::optional<std::string> comment;
    if (auto c = optional_string(body, "comment")) {
      const std::string t = trim(*c);
      if (utf8_char_count(t) > 300) {
        throw invalid_field("comment", "审核意见长度不能超过 300 个字符");
      }
      comment = t;
    }
    if (decision == "REJECTED" && (!comment || comment->empty())) {
      throw invalid_field("comment", "驳回必须填写审核意见");
    }
    if (comment && comment->empty()) comment.reset();

    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_admin(auth);

    uint64_t employee_id = 0;
    {
      Statement loc(db, "SELECT employee_id FROM overtime_request WHERE id = ?");
      loc.i64(0, static_cast<int64_t>(overtime_id));
      Result lr = loc.query();
      if (lr.empty()) throw not_found("加班申请不存在或不可用");
      if (!parse_u64(lr.rows[0][0].value_or(""), employee_id)) {
        throw data_inconsistent("加班申请缺少职工标识");
      }
    }

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);
    const int64_t as_of = now_epoch();
    const std::string db_handled = format_db_datetime(as_of);
    const EmployeeInfo emp = require_employee_exists(db, employee_id);

    uint64_t locked_employee = 0;
    std::string locked_date;
    std::string locked_start;
    std::string locked_end;
    std::string locked_status;
    {
      Statement st(db,
                   "SELECT employee_id, work_date, start_time, end_time, status "
                   "FROM overtime_request WHERE id = ? FOR UPDATE");
      st.i64(0, static_cast<int64_t>(overtime_id));
      Result r = st.query();
      if (r.empty()) throw not_found("加班申请不存在或不可用");
      if (!parse_u64(r.rows[0][0].value_or(""), locked_employee)) {
        throw data_inconsistent("加班申请缺少职工标识");
      }
      locked_date = r.rows[0][1].value_or("");
      locked_start = r.rows[0][2].value_or("");
      locked_end = r.rows[0][3].value_or("");
      locked_status = r.rows[0][4].value_or("");
    }
    if (locked_employee != employee_id) throw data_inconsistent("加班申请职工标识不一致");
    if (locked_status != "PENDING") {
      throw ApiError(409, "ALREADY_HANDLED", "该加班申请已处理，不能重复审核");
    }

    // 审批复核（R7）：批准与驳回前均复核日历、工作日与在职区间；失败保持 PENDING。
    bool is_workday = false;
    {
      Statement st(db,
                   "SELECT is_workday FROM work_calendar WHERE work_date = ? FOR UPDATE");
      st.str(0, locked_date);
      Result r = st.query();
      if (r.empty()) throw calendar_incomplete({locked_date});
      is_workday = r.rows[0][0].value_or("0") == "1";
    }
    if (!is_workday) {
      throw not_workday("加班日期已调整为休息日，不能审核", "work_date");
    }
    if (!is_employed_on(emp, locked_date)) {
      throw ApiError(422, "NOT_EMPLOYED", "加班日期不在职工在职区间内，不能审核",
                     "work_date");
    }

    {
      Statement up(db,
                   "UPDATE overtime_request "
                   "SET status = ?, handled_by = ?, handled_at = ?, comment = ? "
                   "WHERE id = ? AND status = 'PENDING'");
      up.str(0, decision)
          .i64(1, static_cast<int64_t>(auth.user.account_id))
          .str(2, db_handled)
          .opt_str(3, comment)
          .i64(4, static_cast<int64_t>(overtime_id));
      if (up.exec() != 1) {
        throw ApiError(409, "ALREADY_HANDLED", "该加班申请已被处理，请刷新后查看");
      }
    }
    tx.commit();
    auto rec = find_overtime_record(db, overtime_id);
    if (!rec) throw data_inconsistent("加班申请已处理但无法读取");
    send_json(res, 200, Json(*rec), format_timestamp(as_of));
  });
}

}  // namespace att
