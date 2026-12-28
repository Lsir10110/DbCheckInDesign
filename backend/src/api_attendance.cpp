#include "api.hpp"

#include <algorithm>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "errors.hpp"
#include "util.hpp"

namespace att {
namespace {

struct ReportCounters {
  uint64_t work_days = 0;
  uint64_t leave_days = 0;
  uint64_t normal_days = 0;
  uint64_t abnormal_days = 0;
  uint64_t missing_days = 0;
  uint64_t absent_days = 0;
  uint64_t late_days = 0;
  uint64_t early_days = 0;
  uint64_t late_minutes = 0;
  uint64_t early_minutes = 0;
};

Json counters_to_json(const ReportCounters& c) {
  const uint64_t expected = c.work_days - c.leave_days;
  const uint64_t complete = c.normal_days + c.abnormal_days;
  const std::optional<double> rate = percent_rate(complete, expected);
  return Json{
      {"work_days", c.work_days},
      {"leave_days", c.leave_days},
      {"normal_days", c.normal_days},
      {"abnormal_days", c.abnormal_days},
      {"missing_days", c.missing_days},
      {"absent_days", c.absent_days},
      {"expected_days", expected},
      {"complete_days", complete},
      {"complete_rate", rate ? Json(*rate) : Json(nullptr)},
      {"late_days", c.late_days},
      {"early_days", c.early_days},
      {"late_minutes", c.late_minutes},
      {"early_minutes", c.early_minutes},
  };
}

}  // namespace

// 日详情：DayResult + 当日全部申请记录（含终态）。
Json Api::build_day_detail(DbConn& db, const EmployeeInfo& emp, const std::string& date,
                           int64_t as_of) {
  const std::string next = *add_days(date, 1);
  Transaction tx(db, true);
  MonthSnapshot snap = load_snapshot(db, date, next, emp.id, true);
  if (is_employed_on(emp, date) && snap.calendar.find(date) == snap.calendar.end()) {
    throw calendar_incomplete({date});
  }
  const std::string today = beijing_date(as_of);
  const int now_seconds = beijing_time_of_day(as_of);
  DayResult day = compute_for_day(snap, emp, date, today, now_seconds);

  Json j = day;
  Statement st(db,
               "SELECT id FROM attendance_request "
               "WHERE employee_id = ? AND work_date = ? "
               "ORDER BY submitted_at ASC, id ASC");
  st.i64(0, static_cast<int64_t>(emp.id)).str(1, date);
  Result r = st.query();
  Json requests = Json::array();
  for (const auto& row : r.rows) {
    uint64_t rid = 0;
    if (!parse_u64(row[0].value_or(""), rid)) continue;
    auto rec = find_request_record(db, rid);
    if (rec) requests.push_back(Json(*rec));
  }
  j["requests"] = requests;
  tx.commit();
  return j;
}

// ---------- GET /attendance/day ----------

void Api::handle_attendance_day(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);

    const auto q = parse_query_params(req, {"date", "employee_id"});
    const std::string date = trim(query_required(q, "date"));
    if (!is_valid_date(date)) throw invalid_field("date", "date 必须为 YYYY-MM-DD");

    EmployeeInfo emp;
    if (auth.user.role == "EMPLOYEE") {
      if (q.find("employee_id") != q.end()) {
        throw forbidden("职工身份只能查看本人考勤，不能指定 employee_id");
      }
      if (!auth.user.employee_id) throw forbidden("职工账号未绑定职工");
      emp = require_employee_exists(db, *auth.user.employee_id);
    } else {
      const std::string raw = query_required(q, "employee_id");
      const uint64_t emp_id = parse_id_value(raw, "employee_id");
      emp = require_employee_exists(db, emp_id);
    }

    Json day = build_day_detail(db, emp, date, as_of);
    send_json(res, 200, day, format_timestamp(as_of));
  });
}

// ---------- GET /attendance/month ----------

void Api::handle_attendance_month(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);

    const auto q = parse_query_params(req, {"month", "employee_id"});
    const std::string month = trim(query_required(q, "month"));
    if (!is_valid_month(month)) throw invalid_field("month", "month 必须为 YYYY-MM");

    EmployeeInfo emp;
    if (auth.user.role == "EMPLOYEE") {
      if (q.find("employee_id") != q.end()) {
        throw forbidden("职工身份只能查看本人考勤，不能指定 employee_id");
      }
      if (!auth.user.employee_id) throw forbidden("职工账号未绑定职工");
      emp = require_employee_exists(db, *auth.user.employee_id);
    } else {
      const std::string raw = query_required(q, "employee_id");
      const uint64_t emp_id = parse_id_value(raw, "employee_id");
      emp = require_employee_exists(db, emp_id);
    }

    const std::vector<std::string> dates = month_dates(month);
    const std::string start = month_start(month);
    const std::string end = month_end_exclusive(month);
    const std::string today = beijing_date(as_of);
    const int now_seconds = beijing_time_of_day(as_of);

    Transaction tx(db, true);
    MonthSnapshot snap = load_snapshot(db, start, end, emp.id, true);

    std::vector<std::string> missing;
    for (const std::string& d : dates) {
      if (is_employed_on(emp, d) && snap.calendar.find(d) == snap.calendar.end()) {
        missing.push_back(d);
      }
    }
    if (!missing.empty()) throw calendar_incomplete(missing);

    Json days = Json::array();
    for (const std::string& d : dates) {
      DayResult r = compute_for_day(snap, emp, d, today, now_seconds);
      days.push_back(Json(r));
    }
    tx.commit();
    send_json(res, 200, Json{{"month", month}, {"days", days}}, format_timestamp(as_of));
  });
}

// ---------- GET /reports/monthly ----------

void Api::handle_report_monthly(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);

    const auto q =
        parse_query_params(req, {"month", "department_id", "employee_id"});
    const std::string month = trim(query_required(q, "month"));
    if (!is_valid_month(month)) throw invalid_field("month", "month 必须为 YYYY-MM");

    std::optional<uint64_t> filter_department;
    std::optional<uint64_t> filter_employee;
    if (auth.user.role == "EMPLOYEE") {
      if (q.find("department_id") != q.end() || q.find("employee_id") != q.end()) {
        throw forbidden("职工身份只能查看本人月报，不能指定 department_id 或 employee_id");
      }
      if (!auth.user.employee_id) throw forbidden("职工账号未绑定职工");
      filter_employee = *auth.user.employee_id;
    } else {
      if (auto v = query_optional(q, "department_id")) {
        filter_department = parse_id_value(*v, "department_id");
      }
      if (auto v = query_optional(q, "employee_id")) {
        filter_employee = parse_id_value(*v, "employee_id");
        if (!find_employee(db, *filter_employee)) throw not_found("职工不存在");
      }
    }

    const std::string start = month_start(month);
    const std::string end = month_end_exclusive(month);
    const std::string month_last = *add_days(end, -1);
    const std::string today = beijing_date(as_of);
    const std::string yesterday = *add_days(today, -1);
    std::optional<std::string> cutoff;
    if (yesterday >= start) {
      cutoff = (yesterday < month_last) ? yesterday : month_last;
    }
    const int now_seconds = beijing_time_of_day(as_of);

    Transaction tx(db, true);

    // 取与自然月有在职交集的人员（即使无卡、无假也保留）。
    std::vector<EmployeeInfo> employees;
    {
      std::string sql =
          "SELECT e.id, e.employee_no, e.name, e.department_id, d.name, e.hire_date, "
          "       e.last_work_date "
          "FROM employee e JOIN department d ON d.id = e.department_id "
          "WHERE e.hire_date <= ? AND (e.last_work_date IS NULL OR e.last_work_date >= ?)";
      if (filter_department) sql += " AND e.department_id = ?";
      if (filter_employee) sql += " AND e.id = ?";
      sql += " ORDER BY e.department_id ASC, e.employee_no ASC, e.id ASC";
      Statement st(db, sql);
      int idx = 0;
      st.str(idx++, month_last);
      st.str(idx++, start);
      if (filter_department) st.i64(idx++, static_cast<int64_t>(*filter_department));
      if (filter_employee) st.i64(idx++, static_cast<int64_t>(*filter_employee));
      Result r = st.query();
      for (const auto& row : r.rows) {
        EmployeeInfo e;
        e.id = parse_id_value(row[0].value_or(""), "employee.id");
        e.employee_no = row[1].value_or("");
        e.name = row[2].value_or("");
        e.department_id = parse_id_value(row[3].value_or(""), "employee.department_id");
        e.department_name = row[4].value_or("");
        e.hire_date = row[5].value_or("");
        if (row[6].has_value()) e.last_work_date = *row[6];
        employees.push_back(std::move(e));
      }
    }

    MonthSnapshot snap = load_snapshot(db, start, end, std::nullopt, false);
    const std::vector<std::string> dates = month_dates(month);

    // 月报是整月的业务：在职交集内任一日期缺日历都视为配置错误，返回缺失日期而非少算
    // （即使该日尚未到统计截止日，也不允许静默跳过）。
    {
      std::set<std::string> missing;
      for (const auto& emp : employees) {
        for (const std::string& d : dates) {
          if (!is_employed_on(emp, d)) continue;
          if (snap.calendar.find(d) == snap.calendar.end()) missing.insert(d);
        }
      }
      if (!missing.empty()) {
        throw calendar_incomplete(std::vector<std::string>(missing.begin(), missing.end()));
      }
    }

    ReportCounters totals;
    Json rows = Json::array();
    for (const auto& emp : employees) {
      ReportCounters c;
      if (cutoff) {
        for (const std::string& d : dates) {
          if (d > *cutoff) continue;
          if (!is_employed_on(emp, d)) continue;
          const DayResult r = compute_for_day(snap, emp, d, today, now_seconds);
          if (r.day_status == "REST") continue;
          ++c.work_days;
          if (r.day_status == "LEAVE") {
            ++c.leave_days;
          } else if (r.day_status == "NORMAL") {
            ++c.normal_days;
          } else if (r.day_status == "ABNORMAL") {
            ++c.abnormal_days;
          } else if (r.day_status == "MISSING") {
            ++c.missing_days;
          } else if (r.day_status == "ABSENT") {
            ++c.absent_days;
          } else {
            throw data_inconsistent("月报统计日出现非预期日状态：" + r.day_status);
          }
          if (r.day_status == "NORMAL" || r.day_status == "ABNORMAL") {
            if (!r.late_minutes || !r.early_minutes) {
              throw data_inconsistent("双卡日缺少迟到/早退分钟数");
            }
            if (*r.late_minutes > 0) {
              ++c.late_days;
              c.late_minutes += static_cast<uint64_t>(*r.late_minutes);
            }
            if (*r.early_minutes > 0) {
              ++c.early_days;
              c.early_minutes += static_cast<uint64_t>(*r.early_minutes);
            }
          }
        }
        if (c.work_days != c.leave_days + c.normal_days + c.abnormal_days + c.missing_days +
                                c.absent_days) {
          throw data_inconsistent("月报守恒校验失败");
        }
      }

      Json row = counters_to_json(c);
      row["employee_id"] = std::to_string(emp.id);
      row["employee_no"] = emp.employee_no;
      row["name"] = emp.name;
      row["department_id"] = std::to_string(emp.department_id);
      row["department_name"] = emp.department_name;
      rows.push_back(std::move(row));

      totals.work_days += c.work_days;
      totals.leave_days += c.leave_days;
      totals.normal_days += c.normal_days;
      totals.abnormal_days += c.abnormal_days;
      totals.missing_days += c.missing_days;
      totals.absent_days += c.absent_days;
      totals.late_days += c.late_days;
      totals.early_days += c.early_days;
      totals.late_minutes += c.late_minutes;
      totals.early_minutes += c.early_minutes;
    }

    tx.commit();
    Json data;
    data["month"] = month;
    data["cutoff_date"] = cutoff ? Json(*cutoff) : Json(nullptr);
    data["rows"] = rows;
    data["totals"] = counters_to_json(totals);
    send_json(res, 200, data, format_timestamp(as_of));
  });
}

}  // namespace att
