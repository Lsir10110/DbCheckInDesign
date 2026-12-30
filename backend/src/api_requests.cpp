#include "api.hpp"

#include <algorithm>
#include <map>
#include <optional>
#include <set>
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

struct LockedRequestRow {
  uint64_t id = 0;
  std::string work_date;
  std::string kind;
  std::optional<std::string> leave_type;
  std::optional<std::string> proposed_time;
  std::string status;
};

std::string join_dates(const std::vector<std::string>& dates) {
  std::string out;
  for (std::size_t i = 0; i < dates.size(); ++i) {
    if (i > 0) out += "、";
    out += dates[i];
  }
  return out;
}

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
               "       out_request_id, leave_type "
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
    if (r.rows[0][6].has_value()) a.leave_type = *r.rows[0][6];
  }
  return a;
}

std::vector<ActiveRequest> load_active_requests(DbConn& db, uint64_t employee_id,
                                                const std::string& date,
                                                std::optional<uint64_t> exclude_logical_id) {
  std::vector<ActiveRequest> out;
  std::string sql =
      "SELECT COALESCE(group_id, id), kind, status FROM attendance_request "
      "WHERE employee_id = ? AND work_date = ? AND status IN ('PENDING', 'APPROVED')";
  if (exclude_logical_id) sql += " AND COALESCE(group_id, id) <> ?";
  sql += " ORDER BY id";
  Statement st(db, sql);
  int idx = 0;
  st.i64(idx++, static_cast<int64_t>(employee_id));
  st.str(idx++, date);
  if (exclude_logical_id) st.i64(idx++, static_cast<int64_t>(*exclude_logical_id));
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

uint64_t insert_request_row(DbConn& db, uint64_t employee_id, const std::string& work_date,
                            const std::string& kind, const std::optional<std::string>& leave_type,
                            const std::optional<uint64_t>& group_id,
                            const std::optional<std::string>& proposed_time,
                            const std::string& reason, const std::string& submitted_at) {
  Statement ins(db,
                "INSERT INTO attendance_request "
                "(employee_id, work_date, kind, leave_type, group_id, proposed_time, reason, "
                " status, submitted_at, handled_by, handled_at, comment) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, NULL, NULL, NULL)");
  std::optional<int64_t> group_bind;
  if (group_id) group_bind = static_cast<int64_t>(*group_id);
  ins.i64(0, static_cast<int64_t>(employee_id))
      .str(1, work_date)
      .str(2, kind)
      .opt_str(3, leave_type)
      .opt_i64(4, group_bind)
      .opt_str(5, proposed_time)
      .str(6, reason)
      .str(7, submitted_at);
  ins.exec();
  return ins.insert_id();
}

std::vector<std::string> submit_conflict_dates(DbConn& db, uint64_t employee_id,
                                               const std::string& start_date,
                                               const std::string& end_date,
                                               const std::vector<std::string>& work_dates) {
  const std::set<std::string> wanted(work_dates.begin(), work_dates.end());
  std::set<std::string> conflicts;
  {
    Statement st(db,
                 "SELECT DISTINCT work_date FROM v_raw_day "
                 "WHERE employee_id = ? AND work_date >= ? AND work_date <= ? "
                 "  AND (raw_in IS NOT NULL OR raw_out IS NOT NULL)");
    st.i64(0, static_cast<int64_t>(employee_id)).str(1, start_date).str(2, end_date);
    Result r = st.query();
    for (const auto& row : r.rows) {
      const std::string d = row[0].value_or("");
      if (wanted.count(d)) conflicts.insert(d);
    }
  }
  {
    Statement st(db,
                 "SELECT DISTINCT work_date FROM attendance_request "
                 "WHERE employee_id = ? AND work_date >= ? AND work_date <= ? "
                 "  AND status IN ('PENDING', 'APPROVED')");
    st.i64(0, static_cast<int64_t>(employee_id)).str(1, start_date).str(2, end_date);
    Result r = st.query();
    for (const auto& row : r.rows) {
      const std::string d = row[0].value_or("");
      if (wanted.count(d)) conflicts.insert(d);
    }
  }
  return std::vector<std::string>(conflicts.begin(), conflicts.end());
}

std::vector<std::string> natural_dates(const std::string& start_date,
                                       const std::string& end_date) {
  std::vector<std::string> out;
  std::string cur = start_date;
  while (true) {
    out.push_back(cur);
    if (cur == end_date) break;
    auto next = add_days(cur, 1);
    if (!next) break;
    cur = *next;
  }
  return out;
}

int inclusive_day_span(const std::string& start_date, const std::string& end_date) {
  int span = 1;
  std::string cur = start_date;
  while (cur < end_date) {
    auto next = add_days(cur, 1);
    if (!next) return 1000;
    cur = *next;
    ++span;
    if (span > 31) return span;
  }
  return span;
}

}  // namespace

// ---------- POST /requests ----------

void Api::handle_requests_post(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body = parse_json_object_raw(req);
    const std::string kind = trim(require_string(body, "kind"));
    if (kind != "LEAVE" && kind != "FIX_IN" && kind != "FIX_OUT") {
      throw invalid_field("kind", "kind 只能为 LEAVE、FIX_IN 或 FIX_OUT");
    }

    if (kind == "LEAVE") {
      ensure_allowed_fields(body, {"kind", "leave_type", "start_date", "end_date", "reason"});
      const std::string leave_type =
          normalize_required(require_string(body, "leave_type"), "leave_type", 8, true);
      if (leave_type != "PERSONAL" && leave_type != "SICK" && leave_type != "ANNUAL") {
        throw invalid_field("leave_type", "leave_type 只能为 PERSONAL、SICK 或 ANNUAL");
      }
      const std::string start_date = trim(require_string(body, "start_date"));
      if (!is_valid_date(start_date)) {
        throw invalid_field("start_date", "start_date 必须为 YYYY-MM-DD");
      }
      const std::string end_date = trim(require_string(body, "end_date"));
      if (!is_valid_date(end_date)) {
        throw invalid_field("end_date", "end_date 必须为 YYYY-MM-DD");
      }
      if (end_date < start_date) {
        throw invalid_field("end_date", "结束日期不得早于开始日期");
      }
      if (inclusive_day_span(start_date, end_date) > 31) {
        throw invalid_field("end_date", "单次请假最长 31 个自然日");
      }
      const std::string reason = require_text(body, "reason", 300, "申请理由");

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
                       "start_date");
      }
      if (start_date < today) {
        throw date_out_of_range("start_date", "整日假只能申请今天或未来的日期，不允许追补");
      }

      const std::vector<std::string> all_dates = natural_dates(start_date, end_date);
      std::map<std::string, bool> calendar;
      {
        Statement st(db,
                     "SELECT work_date, is_workday FROM work_calendar "
                     "WHERE work_date >= ? AND work_date <= ? ORDER BY work_date FOR UPDATE");
        st.str(0, start_date).str(1, end_date);
        Result r = st.query();
        for (const auto& row : r.rows) {
          calendar[row[0].value_or("")] = row[1].value_or("0") == "1";
        }
      }
      std::vector<std::string> missing;
      for (const auto& d : all_dates) {
        if (calendar.find(d) == calendar.end()) missing.push_back(d);
      }
      if (!missing.empty()) throw calendar_incomplete(missing);

      std::vector<std::string> work_dates;
      for (const auto& d : all_dates) {
        if (calendar[d]) work_dates.push_back(d);
      }
      if (work_dates.empty()) {
        throw not_workday("申请区间内没有工作日，不能申请整日假", "start_date");
      }
      for (const auto& d : work_dates) {
        if (!is_employed_on(emp, d)) {
          throw date_out_of_range("start_date", "申请区间包含不在职工在职区间内的工作日");
        }
      }
      const std::vector<std::string> conflicts =
          submit_conflict_dates(db, employee_id, start_date, end_date, work_dates);
      if (!conflicts.empty()) {
        ApiError err = request_conflict(
            "申请区间内存在原始卡或有效申请，冲突日期：" + join_dates(conflicts));
        err.conflict_dates = conflicts;
        throw err;
      }

      uint64_t logical_id = 0;
      try {
        logical_id = insert_request_row(db, employee_id, work_dates.front(), kind, leave_type,
                                        std::nullopt, std::nullopt, reason, db_submitted);
        {
          Statement up(db,
                       "UPDATE attendance_request SET group_id = ? WHERE id = ?");
          up.i64(0, static_cast<int64_t>(logical_id))
              .i64(1, static_cast<int64_t>(logical_id))
              .exec();
        }
        for (std::size_t i = 1; i < work_dates.size(); ++i) {
          insert_request_row(db, employee_id, work_dates[i], kind, leave_type, logical_id,
                             std::nullopt, reason, db_submitted);
        }
      } catch (const DbError& e) {
        if (is_duplicate_key(e)) {
          ApiError err = request_conflict("申请区间内已存在有效申请");
          std::vector<std::string> cd =
              submit_conflict_dates(db, employee_id, start_date, end_date, work_dates);
          if (cd.empty()) cd = work_dates;
          err.conflict_dates = cd;
          throw err;
        }
        throw;
      }
      tx.commit();
      auto rec = find_request_record(db, logical_id);
      if (!rec) throw data_inconsistent("申请已写入但无法读取");
      send_json(res, 201, Json(*rec), format_timestamp(as_of));
      return;
    }

    // ---- FIX_IN / FIX_OUT：保持既有单日补卡契约 ----
    ensure_allowed_fields(body, {"kind", "work_date", "proposed_time", "reason"});
    const std::string work_date = trim(require_string(body, "work_date"));
    if (!is_valid_date(work_date)) {
      throw invalid_field("work_date", "work_date 必须为 YYYY-MM-DD");
    }
    const std::string reason = require_text(body, "reason", 300, "申请理由");
    const std::string prop_raw = trim(require_string(body, "proposed_time"));
    if (!is_valid_time(prop_raw)) {
      throw invalid_field("proposed_time", "补卡时间格式必须为 HH:mm:ss");
    }
    const std::optional<std::string> proposed_time = prop_raw;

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
    if (work_date >= today) {
      throw date_out_of_range("work_date", "补卡只能针对已结束的工作日（今天之前）");
    }
    if (!is_employed_on(emp, work_date)) {
      throw date_out_of_range("work_date", "申请日期不在职工在职区间内");
    }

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

    uint64_t id = 0;
    try {
      id = insert_request_row(db, employee_id, work_date, kind, std::nullopt, std::nullopt,
                              proposed_time, reason, db_submitted);
    } catch (const DbError& e) {
      if (is_duplicate_key(e)) {
        throw request_conflict("该日已存在同类型的有效申请", "kind");
      }
      throw;
    }
    tx.commit();
    auto rec = find_request_record(db, id);
    if (!rec) throw data_inconsistent("申请已写入但无法读取");
    send_json(res, 201, Json(*rec), format_timestamp(as_of));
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
    std::string having;
    if (month) {
      having +=
          " AND MAX(CASE WHEN r.work_date >= ? AND r.work_date < ? THEN 1 ELSE 0 END) = 1";
    }
    if (status) having += " AND MAX(CASE WHEN r.status = ? THEN 1 ELSE 0 END) = 1";
    if (kind) having += " AND MAX(CASE WHEN r.kind = ? THEN 1 ELSE 0 END) = 1";

    auto bind_filters = [&](Statement& s) -> int {
      int idx = 0;
      if (filter_employee) s.i64(idx++, static_cast<int64_t>(*filter_employee));
      return idx;
    };
    auto bind_having = [&](Statement& s, int idx) -> int {
      if (month) {
        s.str(idx++, month_start(*month));
        s.str(idx++, month_end_exclusive(*month));
      }
      if (status) s.str(idx++, *status);
      if (kind) s.str(idx++, *kind);
      return idx;
    };
    const std::string group_expr = " GROUP BY COALESCE(r.group_id, r.id)";

    uint64_t total = 0;
    {
      Statement cs(db,
                   "SELECT COUNT(*) FROM (SELECT COALESCE(r.group_id, r.id) AS logical_id "
                   "FROM attendance_request r" +
                       where + group_expr + (having.empty() ? "" : " HAVING 1=1" + having) +
                       ") t");
      int idx = bind_filters(cs);
      idx = bind_having(cs, idx);
      (void)idx;
      Result r = cs.query();
      if (r.empty() || !parse_u64(r.rows[0][0].value_or(""), total)) {
        throw data_inconsistent("无法读取申请总数");
      }
    }

    std::vector<uint64_t> logical_ids;
    {
      Statement st(db,
                   "SELECT COALESCE(r.group_id, r.id) AS logical_id, "
                   "       MIN(r.submitted_at) AS min_submitted "
                   "FROM attendance_request r" +
                       where + group_expr + (having.empty() ? "" : " HAVING 1=1" + having) +
                       " ORDER BY min_submitted DESC, logical_id DESC LIMIT ? OFFSET ?");
      int idx = bind_filters(st);
      idx = bind_having(st, idx);
      st.integer(idx++, pg.size);
      st.integer(idx++, pg.offset());
      Result r = st.query();
      for (const auto& row : r.rows) {
        uint64_t lid = 0;
        if (!parse_u64(row[0].value_or(""), lid)) throw data_inconsistent("申请逻辑标识非数字");
        logical_ids.push_back(lid);
      }
    }

    Json items = Json::array();
    if (!logical_ids.empty()) {
      std::string in_list;
      for (std::size_t i = 0; i < logical_ids.size(); ++i) {
        if (i > 0) in_list += ", ";
        in_list += "?";
      }
      Statement st(db,
                   request_record_rows_sql() +
                       " WHERE COALESCE(r.group_id, r.id) IN (" + in_list + ") "
                       " ORDER BY COALESCE(r.group_id, r.id), r.work_date ASC, r.id ASC");
      for (std::size_t i = 0; i < logical_ids.size(); ++i) {
        st.i64(static_cast<int>(i), static_cast<int64_t>(logical_ids[i]));
      }
      Result r = st.query();
      std::map<uint64_t, Result> grouped;
      for (const auto& row : r.rows) {
        uint64_t lid = 0;
        if (!parse_u64(row[0].value_or(""), lid)) throw data_inconsistent("申请逻辑标识非数字");
        grouped[lid].rows.push_back(row);
      }
      for (uint64_t lid : logical_ids) {
        auto it = grouped.find(lid);
        if (it == grouped.end()) throw data_inconsistent("申请分组读取失败");
        items.push_back(Json(aggregate_request_rows(it->second)));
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
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_employee(auth);
    const uint64_t employee_id = *auth.user.employee_id;

    // 先只读定位逻辑申请（仅首行 id 能匹配逻辑 id），统一处理不存在/他人申请。
    {
      Statement loc(db,
                    "SELECT employee_id FROM attendance_request "
                    "WHERE COALESCE(group_id, id) = ? LIMIT 1");
      loc.i64(0, static_cast<int64_t>(request_id));
      Result lr = loc.query();
      uint64_t owner = 0;
      if (lr.empty() || !parse_u64(lr.rows[0][0].value_or(""), owner) || owner != employee_id) {
        throw not_found("申请不存在或不可用");
      }
    }

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);
    const int64_t op_as_of = now_epoch();

    std::vector<std::string> statuses;
    {
      Statement st(db,
                   "SELECT status FROM attendance_request "
                   "WHERE COALESCE(group_id, id) = ? ORDER BY id FOR UPDATE");
      st.i64(0, static_cast<int64_t>(request_id));
      Result r = st.query();
      for (const auto& row : r.rows) statuses.push_back(row[0].value_or(""));
    }
    if (statuses.empty()) throw not_found("申请不存在或不可用");
    for (const auto& st : statuses) {
      if (st != "PENDING") {
        throw ApiError(409, "ALREADY_HANDLED",
                       "该申请已处理（" + db_status_message(st) + "），不能撤回");
      }
    }
    const std::string db_handled = format_db_datetime(op_as_of);
    {
      Statement up(db,
                   "UPDATE attendance_request "
                   "SET status = 'CANCELLED', handled_by = ?, handled_at = ?, comment = NULL "
                   "WHERE COALESCE(group_id, id) = ? AND status = 'PENDING'");
      up.i64(0, static_cast<int64_t>(auth.user.account_id))
          .str(1, db_handled)
          .i64(2, static_cast<int64_t>(request_id));
      const uint64_t affected = up.exec();
      if (affected != statuses.size()) {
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

    // 只读定位逻辑申请；仅首行 id 能匹配逻辑 id。
    uint64_t employee_id = 0;
    std::string pre_kind;
    {
      Statement loc(db,
                    "SELECT employee_id, kind FROM attendance_request "
                    "WHERE COALESCE(group_id, id) = ? ORDER BY id LIMIT 1");
      loc.i64(0, static_cast<int64_t>(request_id));
      Result lr = loc.query();
      if (lr.empty()) throw not_found("申请不存在或不可用");
      if (!parse_u64(lr.rows[0][0].value_or(""), employee_id)) {
        throw data_inconsistent("申请缺少职工标识");
      }
      pre_kind = lr.rows[0][1].value_or("");
    }

    Transaction tx(db);
    lock_actor(db, auth);
    lock_employee(db, employee_id);

    const int64_t as_of = now_epoch();
    const std::string today = beijing_date(as_of);
    const std::string db_handled = format_db_datetime(as_of);
    const EmployeeInfo emp = require_employee_exists(db, employee_id);

    std::vector<std::string> work_dates;
    {
      Statement st(db,
                   "SELECT work_date FROM attendance_request "
                   "WHERE COALESCE(group_id, id) = ? ORDER BY work_date ASC, id ASC");
      st.i64(0, static_cast<int64_t>(request_id));
      Result r = st.query();
      for (const auto& row : r.rows) work_dates.push_back(row[0].value_or(""));
    }
    if (work_dates.empty()) throw not_found("申请不存在或不可用");

    // 锁顺序：日历日期（升序）→ 申请行。
    std::map<std::string, bool> calendar;
    const bool need_calendar = (decision == "APPROVED" && (pre_kind == "LEAVE" ||
                                                           pre_kind == "FIX_IN" ||
                                                           pre_kind == "FIX_OUT"));
    if (need_calendar) {
      std::string in_list;
      for (std::size_t i = 0; i < work_dates.size(); ++i) {
        if (i > 0) in_list += ", ";
        in_list += "?";
      }
      Statement st(db,
                   "SELECT work_date, is_workday FROM work_calendar "
                   "WHERE work_date IN (" + in_list + ") ORDER BY work_date FOR UPDATE");
      for (std::size_t i = 0; i < work_dates.size(); ++i) {
        st.str(static_cast<int>(i), work_dates[i]);
      }
      Result r = st.query();
      for (const auto& row : r.rows) {
        calendar[row[0].value_or("")] = row[1].value_or("0") == "1";
      }
    }

    std::vector<LockedRequestRow> rows;
    {
      Statement st(db,
                   "SELECT id, work_date, kind, leave_type, proposed_time, status "
                   "FROM attendance_request WHERE COALESCE(group_id, id) = ? "
                   "ORDER BY id ASC FOR UPDATE");
      st.i64(0, static_cast<int64_t>(request_id));
      Result r = st.query();
      for (const auto& row : r.rows) {
        LockedRequestRow lr;
        lr.id = 0;
        if (!parse_u64(row[0].value_or(""), lr.id)) throw data_inconsistent("申请 id 非数字");
        lr.work_date = row[1].value_or("");
        lr.kind = row[2].value_or("");
        if (row[3].has_value()) lr.leave_type = *row[3];
        if (row[4].has_value()) lr.proposed_time = *row[4];
        lr.status = row[5].value_or("");
        rows.push_back(lr);
      }
    }
    if (rows.empty()) throw not_found("申请不存在或不可用");
    for (const auto& row : rows) {
      if (row.status != "PENDING") {
        throw ApiError(409, "ALREADY_HANDLED",
                       "该申请已处理（" + db_status_message(row.status) + "），不能重复审核");
      }
    }
    const std::string kind = rows.front().kind;
    for (const auto& row : rows) {
      if (row.kind != kind) throw data_inconsistent("同一逻辑申请包含多种类型");
    }

    if (decision == "APPROVED") {
      if (kind == "LEAVE") {
        std::vector<std::string> missing;
        for (const auto& d : work_dates) {
          if (calendar.find(d) == calendar.end()) missing.push_back(d);
        }
        if (!missing.empty()) throw calendar_incomplete(missing);

        std::set<std::string> conflicts;
        for (const auto& d : work_dates) {
          if (!calendar[d]) conflicts.insert(d);  // 已调整为休息日
          if (!is_employed_on(emp, d)) conflicts.insert(d);
          const RawCards raw = load_raw_cards(db, employee_id, d);
          if (raw.raw_in || raw.raw_out) conflicts.insert(d);
          const std::vector<ActiveRequest> active =
              load_active_requests(db, employee_id, d, request_id);
          if (!active.empty()) conflicts.insert(d);
        }
        if (!conflicts.empty()) {
          const std::vector<std::string> cd(conflicts.begin(), conflicts.end());
          ApiError err = request_conflict(
              "申请包含不再满足批准条件的工作日，冲突日期：" + join_dates(cd));
          err.conflict_dates = cd;
          throw err;
        }
      } else if (kind == "FIX_IN" || kind == "FIX_OUT") {
        if (work_dates.size() != 1) throw data_inconsistent("补卡申请不应包含多日");
        const std::string work_date = rows.front().work_date;
        if (calendar.find(work_date) == calendar.end()) throw calendar_incomplete({work_date});
        if (!calendar[work_date]) {
          throw request_conflict("该日期已调整为休息日，不能批准申请", "work_date");
        }
        if (work_date >= today) {
          throw request_conflict("补卡日期尚未结束，不能批准", "work_date");
        }
        if (!is_employed_on(emp, work_date)) {
          throw request_conflict("申请日期不在职工在职区间内，不能批准", "work_date");
        }
        const std::optional<std::string>& proposed_time = rows.front().proposed_time;
        if (!proposed_time) throw data_inconsistent("补卡申请缺少补卡时间");
        const RawCards raw = load_raw_cards(db, employee_id, work_date);
        const ApprovedCards approved = load_approved_cards(db, employee_id, work_date);
        const std::vector<ActiveRequest> active =
            load_active_requests(db, employee_id, work_date, request_id);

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
                   "WHERE COALESCE(group_id, id) = ? AND status = 'PENDING'");
      up.str(0, decision)
          .i64(1, static_cast<int64_t>(auth.user.account_id))
          .str(2, db_handled)
          .opt_str(3, comment)
          .i64(4, static_cast<int64_t>(request_id));
      const uint64_t affected = up.exec();
      if (affected != rows.size()) {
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
