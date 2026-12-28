#include "api.hpp"

#include <algorithm>
#include <optional>
#include <string>
#include <vector>

#include "errors.hpp"
#include "util.hpp"

namespace att {
namespace {

struct ActiveRequest {
  uint64_t id = 0;
  std::string kind;
  std::string status;
};

RawCards load_raw_cards(DbConn& db, uint64_t employee_id, const std::string& date) {
  RawCards raw;
  Statement st(db, "SELECT raw_in, raw_out FROM v_raw_day WHERE employee_id = ? AND work_date = ?");
  st.i64(0, static_cast<int64_t>(employee_id)).str(1, date);
  Result r = st.query();
  if (!r.empty()) {
    if (r.rows[0][0].has_value()) raw.raw_in = *r.rows[0][0];
    if (r.rows[0][1].has_value()) raw.raw_out = *r.rows[0][1];
  }
  return raw;
}

ApprovedCards load_approved_cards(DbConn& db, uint64_t employee_id, const std::string& date) {
  ApprovedCards a;
  Statement st(db,
               "SELECT is_leave, fix_in, fix_out, leave_request_id, in_request_id, "
               "       out_request_id "
               "FROM v_approved_day WHERE employee_id = ? AND work_date = ?");
  st.i64(0, static_cast<int64_t>(employee_id)).str(1, date);
  Result r = st.query();
  if (!r.empty()) {
    a.is_leave = r.rows[0][0].value_or("0") == "1";
    if (r.rows[0][1].has_value()) a.fix_in = *r.rows[0][1];
    if (r.rows[0][2].has_value()) a.fix_out = *r.rows[0][2];
    if (r.rows[0][3].has_value()) {
      uint64_t v = 0;
      if (parse_u64(*r.rows[0][3], v)) a.leave_request_id = v;
    }
    if (r.rows[0][4].has_value()) {
      uint64_t v = 0;
      if (parse_u64(*r.rows[0][4], v)) a.in_request_id = v;
    }
    if (r.rows[0][5].has_value()) {
      uint64_t v = 0;
      if (parse_u64(*r.rows[0][5], v)) a.out_request_id = v;
    }
  }
  return a;
}

std::vector<ActiveRequest> load_active_requests(DbConn& db, uint64_t employee_id,
                                                const std::string& date,
                                                std::optional<uint64_t> exclude_id) {
  std::vector<ActiveRequest> out;
  std::string sql =
      "SELECT id, kind, status FROM attendance_request "
      "WHERE employee_id = ? AND work_date = ? AND status IN ('PENDING', 'APPROVED')";
  if (exclude_id) sql += " AND id <> ?";
  sql += " ORDER BY id";
  Statement st(db, sql);
  int idx = 0;
  st.i64(idx++, static_cast<int64_t>(employee_id));
  st.str(idx++, date);
  if (exclude_id) st.i64(idx++, static_cast<int64_t>(*exclude_id));
  Result r = st.query();
  for (const auto& row : r.rows) {
    ActiveRequest a;
    uint64_t id = 0;
    if (!parse_u64(row[0].value_or(""), id)) continue;
    a.id = id;
    a.kind = row[1].value_or("");
    a.status = row[2].value_or("");
    out.push_back(a);
  }
  return out;
}

bool has_kind(const std::vector<ActiveRequest>& active, const std::string& kind) {
  return std::any_of(active.begin(), active.end(),
                     [&](const ActiveRequest& a) { return a.kind == kind; });
}

std::string db_status_message(const std::string& status) {
  if (status == "APPROVED") return "已批准";
  if (status == "REJECTED") return "已驳回";
  if (status == "CANCELLED") return "已撤回";
  return status;
}

}  // namespace

// ---------- POST /requests ----------

void Api::handle_requests_post(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body =
        parse_json_object(req, {"work_date", "kind", "proposed_time", "reason"});
    const std::string work_date = trim(require_string(body, "work_date"));
    if (!is_valid_date(work_date)) {
      throw invalid_field("work_date", "work_date 必须为 YYYY-MM-DD");
    }
    const std::string kind = trim(require_string(body, "kind"));
    if (kind != "LEAVE" && kind != "FIX_IN" && kind != "FIX_OUT") {
      throw invalid_field("kind", "kind 只能为 LEAVE、FIX_IN 或 FIX_OUT");
    }
    const std::string reason = require_text(body, "reason", 300, "申请理由");

    std::optional<std::string> proposed_time;
    if (kind == "LEAVE") {
      if (auto p = optional_string(body, "proposed_time")) {
        throw invalid_field("proposed_time", "整日假不应填写补卡时间");
      }
    } else {
      const std::string raw = trim(require_string(body, "proposed_time"));
      if (!is_valid_time(raw)) {
        throw invalid_field("proposed_time", "补卡时间格式必须为 HH:mm:ss");
      }
      proposed_time = raw;
    }

    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_employee(auth);
    const uint64_t employee_id = *auth.user.employee_id;

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);
    const int64_t as_of = now_epoch();
    const std::string today = beijing_date(as_of);
    const std::string db_submitted = format_db_datetime(as_of);
    const EmployeeInfo emp = require_employee_exists(db, employee_id);

    if (!is_employed_on(emp, today)) {
      throw ApiError(422, "NOT_EMPLOYED", "当前不在职（入职前或已离职），不能提交新申请",
                     "work_date");
    }
    if (kind == "LEAVE") {
      if (work_date < today) {
        throw date_out_of_range("work_date", "整日假只能申请今天或未来的日期，不允许追补");
      }
      if (!is_employed_on(emp, work_date)) {
        throw date_out_of_range("work_date", "申请日期不在职工在职区间内");
      }
    } else {
      if (work_date >= today) {
        throw date_out_of_range("work_date", "补卡只能针对已结束的工作日（今天之前）");
      }
      if (!is_employed_on(emp, work_date)) {
        throw date_out_of_range("work_date", "申请日期不在职工在职区间内");
      }
    }

    // 锁日历日期：与管理员调整日历、其他申请互斥。
    {
      Statement st(db, "SELECT is_workday FROM work_calendar WHERE work_date = ? FOR UPDATE");
      st.str(0, work_date);
      Result r = st.query();
      if (r.empty()) throw calendar_incomplete({work_date});
      if (r.rows[0][0].value_or("0") != "1") {
        throw not_workday("该日期为休息日，不能提交申请");
      }
    }

    const RawCards raw = load_raw_cards(db, employee_id, work_date);
    const ApprovedCards approved = load_approved_cards(db, employee_id, work_date);
    const std::vector<ActiveRequest> active =
        load_active_requests(db, employee_id, work_date, std::nullopt);

    if (kind == "LEAVE") {
      if (raw.raw_in || raw.raw_out) {
        throw request_conflict("当天已有原始打卡记录，不能申请整日假", "work_date");
      }
      if (!active.empty()) {
        throw request_conflict("当天已有待审或已批准申请，不能重复申请", "work_date");
      }
    } else {
      if (has_kind(active, "LEAVE")) {
        throw request_conflict("补卡日不能有待审或已批准整日假", "work_date");
      }
      if (has_kind(active, kind)) {
        throw request_conflict("同日同方向已有待审或已批准补卡申请", "kind");
      }
      if (kind == "FIX_IN") {
        if (raw.raw_in) {
          throw request_conflict("该日已有上班原始卡，不能用补卡改写", "kind");
        }
        if (approved.fix_in) {
          throw request_conflict("该日已有已批准补上班卡", "kind");
        }
        const std::optional<std::string> eff_out =
            raw.raw_out ? raw.raw_out : approved.fix_out;
        if (eff_out && *proposed_time >= *eff_out) {
          throw invalid_time_order("补上班时间必须早于下班时间 " + *eff_out, "proposed_time");
        }
      } else {
        if (raw.raw_out) {
          throw request_conflict("该日已有下班原始卡，不能用补卡改写", "kind");
        }
        if (approved.fix_out) {
          throw request_conflict("该日已有已批准补下班卡", "kind");
        }
        const std::optional<std::string> eff_in =
            raw.raw_in ? raw.raw_in : approved.fix_in;
        if (eff_in && *proposed_time <= *eff_in) {
          throw invalid_time_order("补下班时间必须晚于上班时间 " + *eff_in, "proposed_time");
        }
      }
    }

    uint64_t id = 0;
    try {
      Statement ins(db,
                    "INSERT INTO attendance_request "
                    "(employee_id, work_date, kind, proposed_time, reason, status, "
                    " submitted_at, handled_by, handled_at, comment) "
                    "VALUES (?, ?, ?, ?, ?, 'PENDING', ?, NULL, NULL, NULL)");
      ins.i64(0, static_cast<int64_t>(employee_id))
          .str(1, work_date)
          .str(2, kind)
          .opt_str(3, proposed_time)
          .str(4, reason)
          .str(5, db_submitted);
      ins.exec();
      id = ins.insert_id();
    } catch (const DbError& e) {
      if (is_duplicate_key(e)) {
        throw request_conflict("该日已存在同类型的有效申请", "kind");
      }
      throw;
    }
    tx.commit();
    send_json(res, 201, Json{{"id", std::to_string(id)}, {"status", "PENDING"}},
              format_timestamp(as_of));
  });
}

// ---------- GET /requests ----------

void Api::handle_requests_get(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);

    const auto q =
        parse_query_params(req, {"month", "status", "kind", "employee_id", "page", "size"});
    std::optional<uint64_t> filter_employee;
    if (auth.user.role == "EMPLOYEE") {
      if (q.find("employee_id") != q.end()) {
        throw forbidden("职工身份只能查看本人申请，不能指定 employee_id");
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
    std::optional<std::string> kind;
    if (auto v = query_optional(q, "kind")) {
      if (*v != "LEAVE" && *v != "FIX_IN" && *v != "FIX_OUT") {
        throw invalid_field("kind", "kind 只能为 LEAVE、FIX_IN 或 FIX_OUT");
      }
      kind = *v;
    }
    const Pagination pg = parse_pagination(q);

    std::string where = " WHERE 1=1";
    if (filter_employee) where += " AND r.employee_id = ?";
    if (month) where += " AND r.work_date >= ? AND r.work_date < ?";
    if (status) where += " AND r.status = ?";
    if (kind) where += " AND r.kind = ?";

    auto bind_filters = [&](Statement& s) -> int {
      int idx = 0;
      if (filter_employee) s.i64(idx++, static_cast<int64_t>(*filter_employee));
      if (month) {
        s.str(idx++, month_start(*month));
        s.str(idx++, month_end_exclusive(*month));
      }
      if (status) s.str(idx++, *status);
      if (kind) s.str(idx++, *kind);
      return idx;
    };

    uint64_t total = 0;
    {
      Statement cs(db, "SELECT COUNT(*) FROM attendance_request r" + where);
      bind_filters(cs);
      Result r = cs.query();
      if (r.empty() || !parse_u64(r.rows[0][0].value_or(""), total)) {
        throw data_inconsistent("无法读取申请总数");
      }
    }

    Json items = Json::array();
    {
      Statement st(db,
                   request_record_select_sql() + where +
                       " ORDER BY r.submitted_at DESC, r.id DESC LIMIT ? OFFSET ?");
      int idx = bind_filters(st);
      st.integer(idx++, pg.size);
      st.integer(idx++, pg.offset());
      Result r = st.query();
      for (const auto& row : r.rows) {
        items.push_back(Json(request_record_from_row(row)));
      }
    }
    send_json(res, 200,
              Json{{"items", items}, {"total", total}, {"page", pg.page}, {"size", pg.size}},
              format_timestamp(as_of));
  });
}

// ---------- POST /requests/{id}/cancel ----------

void Api::handle_request_cancel(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const uint64_t request_id = parse_id_value(req.matches[1].str(), "id");
    parse_optional_empty_body(req);
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_employee(auth);
    const uint64_t employee_id = *auth.user.employee_id;

    // 先只读定位，统一处理“不存在 / 他人申请”，不泄露存在性。
    {
      Statement loc(db, "SELECT employee_id FROM attendance_request WHERE id = ?");
      loc.i64(0, static_cast<int64_t>(request_id));
      Result lr = loc.query();
      if (lr.empty() || lr.rows[0][0].value_or("") != std::to_string(employee_id)) {
        throw not_found("申请不存在或不可用");
      }
    }

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);
    const int64_t op_as_of = now_epoch();
    (void)as_of;

    std::string current_status;
    {
      Statement st(db, "SELECT status FROM attendance_request WHERE id = ? FOR UPDATE");
      st.i64(0, static_cast<int64_t>(request_id));
      Result r = st.query();
      if (r.empty()) throw not_found("申请不存在或不可用");
      current_status = r.rows[0][0].value_or("");
    }
    if (current_status != "PENDING") {
      throw ApiError(409, "ALREADY_HANDLED",
                     "该申请已处理（" + db_status_message(current_status) + "），不能撤回");
    }
    const std::string db_handled = format_db_datetime(op_as_of);
    {
      Statement up(db,
                   "UPDATE attendance_request "
                   "SET status = 'CANCELLED', handled_by = ?, handled_at = ?, comment = NULL "
                   "WHERE id = ? AND status = 'PENDING'");
      up.i64(0, static_cast<int64_t>(auth.user.account_id))
          .str(1, db_handled)
          .i64(2, static_cast<int64_t>(request_id));
      const uint64_t affected = up.exec();
      if (affected != 1) {
        throw ApiError(409, "ALREADY_HANDLED", "该申请已被处理，请刷新后查看");
      }
    }
    tx.commit();
    auto rec = find_request_record(db, request_id);
    if (!rec) throw not_found("申请不存在或不可用");
    send_json(res, 200, Json(*rec), format_timestamp(op_as_of));
  });
}

// ---------- POST /requests/{id}/review ----------

void Api::handle_request_review(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const uint64_t request_id = parse_id_value(req.matches[1].str(), "id");
    const Json body = parse_json_object(req, {"decision", "comment"});
    const std::string decision = trim(require_string(body, "decision"));
    if (decision != "APPROVED" && decision != "REJECTED") {
      throw invalid_field("decision", "decision 只能为 APPROVED 或 REJECTED");
    }
    std::optional<std::string> comment;
    if (auto c = optional_string(body, "comment")) {
      std::string t = trim(*c);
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

    // 只读定位职工与日期，随后按 账号 → 职工 → 日历 → 申请 顺序加锁。
    uint64_t employee_id = 0;
    std::string work_date;
    {
      Statement loc(db, "SELECT employee_id, work_date FROM attendance_request WHERE id = ?");
      loc.i64(0, static_cast<int64_t>(request_id));
      Result lr = loc.query();
      if (lr.empty()) throw not_found("申请不存在或不可用");
      if (!parse_u64(lr.rows[0][0].value_or(""), employee_id)) {
        throw data_inconsistent("申请缺少职工标识");
      }
      work_date = lr.rows[0][1].value_or("");
    }

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);

    const int64_t as_of = now_epoch();
    const std::string today = beijing_date(as_of);
    const std::string db_handled = format_db_datetime(as_of);
    const EmployeeInfo emp = require_employee_exists(db, employee_id);

    if (decision == "APPROVED") {
      Statement cal(db,
                    "SELECT is_workday FROM work_calendar WHERE work_date = ? FOR UPDATE");
      cal.str(0, work_date);
      Result cr = cal.query();
      if (cr.empty()) throw calendar_incomplete({work_date});
      if (cr.rows[0][0].value_or("0") != "1") {
        throw request_conflict("该日期已调整为休息日，不能批准申请", "work_date");
      }
    }

    // 锁定并重读申请状态。
    std::string kind;
    std::optional<std::string> proposed_time;
    std::string current_status;
    {
      Statement st(db,
                   "SELECT kind, proposed_time, status FROM attendance_request "
                   "WHERE id = ? FOR UPDATE");
      st.i64(0, static_cast<int64_t>(request_id));
      Result r = st.query();
      if (r.empty()) throw not_found("申请不存在或不可用");
      kind = r.rows[0][0].value_or("");
      if (r.rows[0][1].has_value()) proposed_time = *r.rows[0][1];
      current_status = r.rows[0][2].value_or("");
    }
    if (current_status != "PENDING") {
      throw ApiError(409, "ALREADY_HANDLED",
                     "该申请已处理（" + db_status_message(current_status) + "），不能重复审核");
    }

    if (decision == "APPROVED") {
      if (!is_employed_on(emp, work_date)) {
        throw request_conflict("申请日期不在职工在职区间内，不能批准", "work_date");
      }
      const RawCards raw = load_raw_cards(db, employee_id, work_date);
      const ApprovedCards approved = load_approved_cards(db, employee_id, work_date);
      const std::vector<ActiveRequest> active =
          load_active_requests(db, employee_id, work_date, request_id);

      if (kind == "LEAVE") {
        if (raw.raw_in || raw.raw_out) {
          throw request_conflict("当天已有原始打卡记录，不能批准整日假", "work_date");
        }
        if (!active.empty()) {
          throw request_conflict("当天存在其他待审或已批准申请，不能批准整日假", "work_date");
        }
      } else if (kind == "FIX_IN" || kind == "FIX_OUT") {
        if (work_date >= today) {
          throw request_conflict("补卡日期尚未结束，不能批准", "work_date");
        }
        if (!proposed_time) {
          throw data_inconsistent("补卡申请缺少补卡时间");
        }
        if (has_kind(active, "LEAVE")) {
          throw request_conflict("补卡日存在待审或已批准整日假，不能批准补卡", "work_date");
        }
        if (kind == "FIX_IN") {
          if (raw.raw_in) {
            throw request_conflict("该日已有上班原始卡，不能用补卡改写", "work_date");
          }
          if (approved.fix_in) {
            throw request_conflict("该日已有已批准补上班卡，不能重复批准", "work_date");
          }
          const std::optional<std::string> eff_out =
              raw.raw_out ? raw.raw_out : approved.fix_out;
          if (eff_out && *proposed_time >= *eff_out) {
            throw request_conflict("补上班时间必须早于下班时间 " + *eff_out + "，审批冲突",
                                   "proposed_time");
          }
        } else {
          if (raw.raw_out) {
            throw request_conflict("该日已有下班原始卡，不能用补卡改写", "work_date");
          }
          if (approved.fix_out) {
            throw request_conflict("该日已有已批准补下班卡，不能重复批准", "work_date");
          }
          const std::optional<std::string> eff_in =
              raw.raw_in ? raw.raw_in : approved.fix_in;
          if (eff_in && *proposed_time <= *eff_in) {
            throw request_conflict("补下班时间必须晚于上班时间 " + *eff_in + "，审批冲突",
                                   "proposed_time");
          }
        }
      } else {
        throw data_inconsistent("申请类型不合法");
      }
    }

    {
      Statement up(db,
                   "UPDATE attendance_request "
                   "SET status = ?, handled_by = ?, handled_at = ?, comment = ? "
                   "WHERE id = ? AND status = 'PENDING'");
      up.str(0, decision)
          .i64(1, static_cast<int64_t>(auth.user.account_id))
          .str(2, db_handled)
          .opt_str(3, comment)
          .i64(4, static_cast<int64_t>(request_id));
      const uint64_t affected = up.exec();
      if (affected != 1) {
        throw ApiError(409, "ALREADY_HANDLED", "该申请已被处理，请刷新后查看");
      }
    }
    tx.commit();
    auto rec = find_request_record(db, request_id);
    if (!rec) throw not_found("申请不存在或不可用");
    send_json(res, 200, Json(*rec), format_timestamp(as_of));
  });
}

}  // namespace att
