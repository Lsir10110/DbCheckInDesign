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

std::optional<uint64_t> parse_department_filter(const std::map<std::string, std::string>& q) {
  std::optional<uint64_t> dept;
  if (auto v = query_optional(q, "department_id")) {
    dept = parse_id_value(*v, "department_id");
  }
  return dept;
}

std::vector<EmployeeInfo> load_department_employees(DbConn& db,
                                                    const std::optional<uint64_t>& dept) {
  std::string sql =
      "SELECT e.id, e.employee_no, e.name, e.department_id, d.name, e.hire_date, "
      "       e.last_work_date "
      "FROM employee e JOIN department d ON d.id = e.department_id ";
  if (dept) sql += "WHERE e.department_id = ? ";
  sql += "ORDER BY e.department_id ASC, e.employee_no ASC, e.id ASC";
  Statement st(db, sql);
  if (dept) st.i64(0, static_cast<int64_t>(*dept));
  Result r = st.query();
  std::vector<EmployeeInfo> out;
  for (const auto& row : r.rows) {
    EmployeeInfo e;
    e.id = parse_id_value(row[0].value_or(""), "employee.id");
    e.employee_no = row[1].value_or("");
    e.name = row[2].value_or("");
    e.department_id = parse_id_value(row[3].value_or(""), "employee.department_id");
    e.department_name = row[4].value_or("");
    e.hire_date = row[5].value_or("");
    if (row[6].has_value()) e.last_work_date = *row[6];
    out.push_back(std::move(e));
  }
  return out;
}

const ApprovedCards* snapshot_approved_ptr(const MonthSnapshot& snap, uint64_t employee_id,
                                           const std::string& date) {
  auto eit = snap.approved.find(employee_id);
  if (eit == snap.approved.end()) return nullptr;
  auto dit = eit->second.find(date);
  if (dit == eit->second.end()) return nullptr;
  return &dit->second;
}

struct PendingCounts {
  uint64_t leave = 0;
  uint64_t fix = 0;
  uint64_t overtime = 0;
};

PendingCounts count_pending(DbConn& db, const std::optional<uint64_t>& dept) {
  PendingCounts out;
  {
    std::string sql =
        "SELECT COUNT(DISTINCT CASE WHEN r.kind = 'LEAVE' THEN COALESCE(r.group_id, r.id) END), "
        "       COUNT(DISTINCT CASE WHEN r.kind <> 'LEAVE' THEN COALESCE(r.group_id, r.id) END) "
        "FROM attendance_request r JOIN employee e ON e.id = r.employee_id "
        "WHERE r.status = 'PENDING'";
    if (dept) sql += " AND e.department_id = ?";
    Statement st(db, sql);
    if (dept) st.i64(0, static_cast<int64_t>(*dept));
    Result r = st.query();
    if (r.empty()) throw data_inconsistent("无法读取待审申请计数");
    if (!parse_u64(r.rows[0][0].value_or("0"), out.leave) ||
        !parse_u64(r.rows[0][1].value_or("0"), out.fix)) {
      throw data_inconsistent("待审申请计数非数字");
    }
  }
  {
    std::string sql =
        "SELECT COUNT(*) FROM overtime_request o JOIN employee e ON e.id = o.employee_id "
        "WHERE o.status = 'PENDING'";
    if (dept) sql += " AND e.department_id = ?";
    Statement st(db, sql);
    if (dept) st.i64(0, static_cast<int64_t>(*dept));
    Result r = st.query();
    if (r.empty() || !parse_u64(r.rows[0][0].value_or("0"), out.overtime)) {
      throw data_inconsistent("无法读取待审加班计数");
    }
  }
  return out;
}

}  // namespace

// ---------- GET /dashboard/summary ----------

void Api::handle_dashboard_summary(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);
    require_admin(auth);

    const auto q = parse_query_params(req, {"department_id"});
    const std::optional<uint64_t> dept = parse_department_filter(q);

    const std::string today = beijing_date(as_of);
    const int now_seconds = beijing_time_of_day(as_of);
    const std::string tomorrow = *add_days(today, 1);

    Transaction tx(db, true);
    const std::vector<EmployeeInfo> employees = load_department_employees(db, dept);
    const PendingCounts pending = count_pending(db, dept);
    const MonthSnapshot snap = load_snapshot(db, today, tomorrow, std::nullopt, false);
    if (snap.calendar.find(today) == snap.calendar.end()) {
      throw calendar_incomplete({today});
    }
    const bool is_workday = snap.calendar.at(today).is_workday;

    uint64_t expected_today = 0;
    uint64_t punched_in_today = 0;
    uint64_t on_leave_today = 0;
    uint64_t leave_personal = 0;
    uint64_t leave_sick = 0;
    uint64_t leave_annual = 0;

    if (is_workday) {
      uint64_t employed = 0;
      for (const auto& emp : employees) {
        if (!is_employed_on(emp, today)) continue;
        ++employed;
        const DayResult day = compute_for_day(snap, emp, today, today, now_seconds);
        if (day.raw_in) ++punched_in_today;
        if (day.leave_approved) {
          ++on_leave_today;
          const ApprovedCards* ap = snapshot_approved_ptr(snap, emp.id, today);
          if (!ap || !ap->leave_type) {
            throw data_inconsistent("已批准整日假缺少假种");
          }
          if (*ap->leave_type == "PERSONAL") {
            ++leave_personal;
          } else if (*ap->leave_type == "SICK") {
            ++leave_sick;
          } else if (*ap->leave_type == "ANNUAL") {
            ++leave_annual;
          } else {
            throw data_inconsistent("已批准整日假假种非法");
          }
        }
      }
      if (on_leave_today > employed) throw data_inconsistent("今日已批整日假人数超过在职人数");
      expected_today = employed - on_leave_today;
    }
    tx.commit();

    const uint64_t pending_total = pending.leave + pending.fix + pending.overtime;
    Json data = {
        {"date", today},
        {"is_workday", is_workday},
        {"expected_today", expected_today},
        {"punched_in_today", punched_in_today},
        {"on_leave_today", on_leave_today},
        {"on_leave_by_type",
         Json{{"personal", leave_personal}, {"sick", leave_sick}, {"annual", leave_annual}}},
        {"pending_approvals", pending_total},
        {"pending_breakdown",
         Json{{"leave", pending.leave}, {"fix", pending.fix}, {"overtime", pending.overtime}}},
    };
    send_json(res, 200, data, format_timestamp(as_of));
  });
}

// ---------- GET /dashboard/trend ----------

void Api::handle_dashboard_trend(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);
    require_admin(auth);

    const auto q = parse_query_params(req, {"department_id"});
    const std::optional<uint64_t> dept = parse_department_filter(q);

    const std::string today = beijing_date(as_of);
    const std::string from = *add_days(today, -7);
    const std::string to = *add_days(today, -1);
    const std::string end_exclusive = *add_days(to, 1);
    const int now_seconds = beijing_time_of_day(as_of);

    std::vector<std::string> dates;
    {
      std::string cur = from;
      while (cur <= to) {
        dates.push_back(cur);
        const auto next = add_days(cur, 1);
        if (!next) break;
        cur = *next;
      }
    }

    Transaction tx(db, true);
    const std::vector<EmployeeInfo> employees = load_department_employees(db, dept);
    const MonthSnapshot snap = load_snapshot(db, from, end_exclusive, std::nullopt, false);

    std::vector<std::string> missing;
    for (const auto& d : dates) {
      if (snap.calendar.find(d) == snap.calendar.end()) missing.push_back(d);
    }
    if (!missing.empty()) throw calendar_incomplete(missing);

    Json points = Json::array();
    for (const auto& d : dates) {
      const bool is_workday = snap.calendar.at(d).is_workday;
      if (!is_workday) {
        points.push_back(Json{{"date", d},
                              {"is_workday", false},
                              {"expected", nullptr},
                              {"complete", nullptr},
                              {"complete_rate", nullptr},
                              {"abnormal_count", nullptr}});
        continue;
      }
      uint64_t employed = 0;
      uint64_t leave = 0;
      uint64_t complete = 0;
      uint64_t abnormal = 0;
      for (const auto& emp : employees) {
        if (!is_employed_on(emp, d)) continue;
        ++employed;
        const DayResult day = compute_for_day(snap, emp, d, today, now_seconds);
        if (day.leave_approved) ++leave;
        if (day.day_status == "NORMAL" || day.day_status == "ABNORMAL") ++complete;
        if (day.day_status == "ABNORMAL" || day.day_status == "MISSING" ||
            day.day_status == "ABSENT") {
          ++abnormal;
        }
      }
      if (leave > employed) throw data_inconsistent("趋势日已批整日假人数超过在职人数");
      const uint64_t expected = employed - leave;
      const std::optional<double> rate = percent_rate(complete, expected);
      points.push_back(Json{{"date", d},
                            {"is_workday", true},
                            {"expected", expected},
                            {"complete", complete},
                            {"complete_rate", rate ? Json(*rate) : Json(nullptr)},
                            {"abnormal_count", abnormal}});
    }
    tx.commit();
    send_json(res, 200, Json{{"from", from}, {"to", to}, {"points", points}},
              format_timestamp(as_of));
  });
}

// ---------- GET /dashboard/abnormal ----------

void Api::handle_dashboard_abnormal(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);
    require_admin(auth);

    const auto q = parse_query_params(req, {"date", "department_id"});
    const std::string date = trim(query_required(q, "date"));
    if (!is_valid_date(date)) throw invalid_field("date", "date 必须为 YYYY-MM-DD");
    const std::optional<uint64_t> dept = parse_department_filter(q);

    const std::string today = beijing_date(as_of);
    if (date >= today) {
      throw date_out_of_range("date", "只能查询早于今天的已结束日期");
    }
    const int now_seconds = beijing_time_of_day(as_of);
    const std::string next = *add_days(date, 1);

    Transaction tx(db, true);
    const std::vector<EmployeeInfo> employees = load_department_employees(db, dept);
    const MonthSnapshot snap = load_snapshot(db, date, next, std::nullopt, false);
    if (snap.calendar.find(date) == snap.calendar.end()) {
      throw calendar_incomplete({date});
    }

    Json items = Json::array();
    if (snap.calendar.at(date).is_workday) {
      for (const auto& emp : employees) {
        if (!is_employed_on(emp, date)) continue;
        const DayResult day = compute_for_day(snap, emp, date, today, now_seconds);
        if (day.day_status != "ABNORMAL" && day.day_status != "MISSING" &&
            day.day_status != "ABSENT") {
          continue;
        }
        items.push_back(Json{
            {"employee_id", std::to_string(emp.id)},
            {"employee_no", emp.employee_no},
            {"name", emp.name},
            {"department_id", std::to_string(emp.department_id)},
            {"department_name", emp.department_name},
            {"day_status", day.day_status},
            {"late_minutes", day.late_minutes ? Json(*day.late_minutes) : Json(nullptr)},
            {"early_minutes", day.early_minutes ? Json(*day.early_minutes) : Json(nullptr)},
            {"missing_direction",
             day.missing_direction ? Json(*day.missing_direction) : Json(nullptr)},
            {"reasons", day.reasons},
        });
      }
    }
    tx.commit();
    send_json(res, 200,
              Json{{"date", date}, {"total", items.size()}, {"items", items}},
              format_timestamp(as_of));
  });
}

}  // namespace att
