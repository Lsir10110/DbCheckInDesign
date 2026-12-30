#include "api.hpp"

#include <algorithm>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "errors.hpp"
#include "util.hpp"
#include "xlsx.hpp"

namespace att {
namespace {


Json counters_to_json(const ReportCounters& c, uint64_t overtime_minutes = 0) {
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
      {"overtime_minutes", overtime_minutes},
      {"overtime_hours", overtime_hours_from_minutes(overtime_minutes)},
  };
}



}  // namespace

// 月报与 Excel 导出共用的唯一统计实现（R5/R7/R9）。
MonthlyReportData Api::compute_monthly_report(DbConn& db, const std::string& month,
                                         const std::optional<uint64_t>& filter_department,
                                         const std::optional<uint64_t>& filter_employee,
                                         int64_t as_of) {
  const std::string start = month_start(month);
  const std::string end = month_end_exclusive(month);
  const std::string month_last = *add_days(end, -1);
  const std::string today = beijing_date(as_of);
  const std::string yesterday = *add_days(today, -1);
  std::optional<std::string> cutoff;
  if (yesterday >= start) cutoff = (yesterday < month_last) ? yesterday : month_last;
  const int now_seconds = beijing_time_of_day(as_of);

  MonthlyReportData report;
  report.month = month;
  report.cutoff = cutoff;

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

  for (const auto& emp : employees) {
    ReportRowData row;
    row.employee = emp;
    if (cutoff) {
      for (const std::string& d : dates) {
        if (d > *cutoff) continue;
        if (!is_employed_on(emp, d)) continue;
        const DayResult r = compute_for_day(snap, emp, d, today, now_seconds);
        if (r.day_status == "REST") continue;
        ++row.counters.work_days;
        if (r.day_status == "LEAVE") {
          ++row.counters.leave_days;
        } else if (r.day_status == "NORMAL") {
          ++row.counters.normal_days;
        } else if (r.day_status == "ABNORMAL") {
          ++row.counters.abnormal_days;
        } else if (r.day_status == "MISSING") {
          ++row.counters.missing_days;
        } else if (r.day_status == "ABSENT") {
          ++row.counters.absent_days;
        } else {
          throw data_inconsistent("月报统计日出现非预期日状态：" + r.day_status);
        }
        if (r.day_status == "NORMAL" || r.day_status == "ABNORMAL") {
          if (!r.late_minutes || !r.early_minutes) {
            throw data_inconsistent("双卡日缺少迟到/早退分钟数");
          }
          if (*r.late_minutes > 0) {
            ++row.counters.late_days;
            row.counters.late_minutes += static_cast<uint64_t>(*r.late_minutes);
          }
          if (*r.early_minutes > 0) {
            ++row.counters.early_days;
            row.counters.early_minutes += static_cast<uint64_t>(*r.early_minutes);
          }
        }
      }
      if (row.counters.work_days !=
          row.counters.leave_days + row.counters.normal_days + row.counters.abnormal_days +
              row.counters.missing_days + row.counters.absent_days) {
        throw data_inconsistent("月报守恒校验失败");
      }
    }
    report.rows.push_back(std::move(row));
  }

  // 加班：仅 APPROVED 且读时核定 VERIFIED，work_date 在月内且不晚于 cutoff；
  // 先累加分钟再换算小时（R7/R9），不进入 W/L/N/B/M/A 或守恒。
  if (cutoff && !report.rows.empty()) {
    std::map<uint64_t, std::size_t> index_by_employee;
    for (std::size_t i = 0; i < report.rows.size(); ++i) {
      index_by_employee[report.rows[i].employee.id] = i;
    }
    std::string sql =
        "SELECT o.employee_id, o.work_date, o.start_time, o.end_time "
        "FROM overtime_request o "
        "WHERE o.status = 'APPROVED' AND o.work_date >= ? AND o.work_date < ? "
        "  AND o.work_date <= ?";
    if (filter_employee) sql += " AND o.employee_id = ?";
    sql += " ORDER BY o.id";
    Statement st(db, sql);
    int idx = 3;
    st.str(0, start).str(1, end).str(2, *cutoff);
    if (filter_employee) st.i64(idx++, static_cast<int64_t>(*filter_employee));
    Result r = st.query();
    for (const auto& row : r.rows) {
      uint64_t employee_id = 0;
      if (!parse_u64(row[0].value_or(""), employee_id)) {
        throw data_inconsistent("加班记录职工标识非数字");
      }
      auto it = index_by_employee.find(employee_id);
      if (it == index_by_employee.end()) continue;
      const ReportRowData& rr = report.rows[it->second];
      const std::string work_date = row[1].value_or("");
      const std::string start_time = row[2].value_or("");
      const std::string end_time = row[3].value_or("");
      RawCards raw;
      auto rit = snap.raw.find(employee_id);
      if (rit != snap.raw.end()) {
        auto dit = rit->second.find(work_date);
        if (dit != rit->second.end()) raw = dit->second;
      }
      ApprovedCards approved;
      auto ait = snap.approved.find(employee_id);
      if (ait != snap.approved.end()) {
        auto dit = ait->second.find(work_date);
        if (dit != ait->second.end()) approved = dit->second;
      }
      const OvertimeDerived derived = compute_overtime(
          rr.employee.employee_no, work_date, start_time, end_time, "APPROVED", raw, approved);
      if (derived.verification_status && *derived.verification_status == "VERIFIED" &&
          derived.overtime_minutes) {
        report.rows[it->second].overtime_minutes += *derived.overtime_minutes;
      }
    }
  }

  for (const auto& row : report.rows) {
    report.totals.work_days += row.counters.work_days;
    report.totals.leave_days += row.counters.leave_days;
    report.totals.normal_days += row.counters.normal_days;
    report.totals.abnormal_days += row.counters.abnormal_days;
    report.totals.missing_days += row.counters.missing_days;
    report.totals.absent_days += row.counters.absent_days;
    report.totals.late_days += row.counters.late_days;
    report.totals.early_days += row.counters.early_days;
    report.totals.late_minutes += row.counters.late_minutes;
    report.totals.early_minutes += row.counters.early_minutes;
    report.total_overtime_minutes += row.overtime_minutes;
  }
  tx.commit();
  return report;
}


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
               "SELECT COALESCE(group_id, id) AS logical_id, MIN(submitted_at), MIN(id) "
               "FROM attendance_request "
               "WHERE employee_id = ? AND work_date = ? "
               "GROUP BY COALESCE(group_id, id) "
               "ORDER BY MIN(submitted_at) ASC, logical_id ASC");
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

    const MonthlyReportData report =
        compute_monthly_report(db, month, filter_department, filter_employee, as_of);

    Json rows = Json::array();
    for (const auto& rr : report.rows) {
      Json row = counters_to_json(rr.counters, rr.overtime_minutes);
      row["employee_id"] = std::to_string(rr.employee.id);
      row["employee_no"] = rr.employee.employee_no;
      row["name"] = rr.employee.name;
      row["department_id"] = std::to_string(rr.employee.department_id);
      row["department_name"] = rr.employee.department_name;
      rows.push_back(std::move(row));
    }

    Json data;
    data["month"] = report.month;
    data["cutoff_date"] = report.cutoff ? Json(*report.cutoff) : Json(nullptr);
    data["rows"] = rows;
    data["totals"] = counters_to_json(report.totals, report.total_overtime_minutes);
    send_json(res, 200, data, format_timestamp(as_of));
  });
}

// ---------- GET /reports/monthly/export ----------

void Api::handle_report_export(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);
    require_admin(auth);

    const auto q = parse_query_params(req, {"month", "department_id"});
    const std::string month = trim(query_required(q, "month"));
    if (!is_valid_month(month)) throw invalid_field("month", "month 必须为 YYYY-MM");
    std::optional<uint64_t> filter_department;
    if (auto v = query_optional(q, "department_id")) {
      filter_department = parse_id_value(*v, "department_id");
    }

    const MonthlyReportData report =
        compute_monthly_report(db, month, filter_department, std::nullopt, as_of);

    XlsxReportInput input;
    input.month = month;
    if (!filter_department) {
      input.department_display = "部门：全体";
    } else {
      std::string department_name;
      bool found = false;
      {
        Statement st(db, "SELECT name FROM department WHERE id = ?");
        st.i64(0, static_cast<int64_t>(*filter_department));
        Result r = st.query();
        if (!r.empty()) {
          found = true;
          department_name = r.rows[0][0].value_or("");
        }
      }
      input.department_display =
          found ? ("部门：" + department_name)
                : ("部门#" + std::to_string(*filter_department));
    }
    input.cutoff_display =
        report.cutoff ? ("统计截止：" + *report.cutoff) : "统计截止：—（尚无已结束日期）";
    input.generated_display = "生成时间：" + format_db_datetime(as_of);

    for (const auto& rr : report.rows) {
      XlsxReportRow row;
      row.employee_no = rr.employee.employee_no;
      row.name = rr.employee.name;
      row.department_name = rr.employee.department_name;
      row.expected_days = rr.counters.work_days - rr.counters.leave_days;
      row.late_days = rr.counters.late_days;
      row.early_days = rr.counters.early_days;
      row.leave_days = rr.counters.leave_days;
      row.overtime_hours = overtime_hours_from_minutes(rr.overtime_minutes);
      input.rows.push_back(std::move(row));
    }
    input.total_expected_days = report.totals.work_days - report.totals.leave_days;
    input.total_late_days = report.totals.late_days;
    input.total_early_days = report.totals.early_days;
    input.total_leave_days = report.totals.leave_days;
    input.total_overtime_hours = overtime_hours_from_minutes(report.total_overtime_minutes);

    const std::string bytes = build_monthly_xlsx(input);
    res.status = 200;
    res.set_header("Content-Disposition",
                   "attachment; filename=\"attendance-monthly-" + month + ".xlsx\"");
    res.set_content(bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  });
}

}  // namespace att
