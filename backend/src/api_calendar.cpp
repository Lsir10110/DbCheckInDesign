#include "api.hpp"

#include <algorithm>
#include <set>
#include <vector>

#include "errors.hpp"
#include "holidays.hpp"
#include "util.hpp"

namespace att {

// ---------- 工作日历 ----------

void Api::handle_calendar_get(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);
    (void)auth;

    const auto q = parse_query_params(req, {"month"});
    const std::string month = query_required(q, "month");
    if (!is_valid_month(month)) throw invalid_field("month", "month 必须为 YYYY-MM");

    const std::string start = month_start(month);
    const std::string end = month_end_exclusive(month);
    Statement st(db,
                 "SELECT work_date, is_workday, note FROM work_calendar "
                 "WHERE work_date >= ? AND work_date < ? ORDER BY work_date");
    st.str(0, start).str(1, end);
    Result r = st.query();

    const std::vector<std::string> all_dates = month_dates(month);
    std::set<std::string> present;
    Json days = Json::array();
    for (const auto& row : r.rows) {
      const std::string date = row[0].value_or("");
      present.insert(date);
      days.push_back(Json{{"work_date", date},
                          {"is_workday", row[1].value_or("0") == "1"},
                          {"note", row[2] ? Json(*row[2]) : Json(nullptr)}});
    }
    Json missing = Json::array();
    for (const auto& d : all_dates) {
      if (present.find(d) == present.end()) missing.push_back(d);
    }
    send_json(res, 200,
              Json{{"month", month}, {"days", days}, {"missing_dates", missing}},
              format_timestamp(as_of));
  });
}

void Api::handle_calendar_init(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body = parse_json_object(req, {"month"});
    const std::string month = trim(require_string(body, "month"));
    if (!is_valid_month(month)) throw invalid_field("month", "month 必须为 YYYY-MM");

    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_admin(auth);

    Transaction tx(db);
    lock_actor(db, auth);
    const int64_t as_of = now_epoch();

    const std::string start = month_start(month);
    const std::string end = month_end_exclusive(month);
    std::set<std::string> existing;
    {
      Statement st(db,
                   "SELECT work_date FROM work_calendar "
                   "WHERE work_date >= ? AND work_date < ? ORDER BY work_date FOR UPDATE");
      st.str(0, start).str(1, end);
      Result r = st.query();
      for (const auto& row : r.rows) existing.insert(row[0].value_or(""));
    }

    // docs/02 R1：内置节假日数据优先（isOffDay=false 为调休上班），无记录回退周末规则；
    // 该年数据缺失或无法解析时整年回退，load_holiday_year 会记警告。已有行只保留、不覆盖。
    const int year = std::stoi(month.substr(0, 4));
    const HolidayYear holiday_year = load_holiday_year(cfg_.holiday_dir, year);

    uint64_t created = 0;
    uint64_t kept = static_cast<uint64_t>(existing.size());
    for (const std::string& date : month_dates(month)) {
      if (existing.find(date) != existing.end()) continue;
      const bool workday = default_is_workday(date, holiday_year);
      // 使用 INSERT IGNORE 处理并发初始化时的唯一键竞争；只补缺，不覆盖人工调整。
      Statement ins(db,
                    "INSERT IGNORE INTO work_calendar (work_date, is_workday, note) "
                    "VALUES (?, ?, NULL)");
      ins.str(0, date).integer(1, workday ? 1 : 0);
      const uint64_t affected = ins.exec();
      created += affected;
    }
    tx.commit();
    send_json(res, 200,
              Json{{"month", month}, {"created", created}, {"kept", kept}},
              format_timestamp(as_of));
  });
}

void Api::handle_calendar_patch(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const std::string date = req.matches[1].str();
    if (!is_valid_date(date)) throw invalid_field("date", "date 必须为 YYYY-MM-DD");
    const Json body = parse_json_object(req, {"is_workday", "note"});
    const bool is_workday = require_bool(body, "is_workday");
    const std::string note = require_text(body, "note", 100, "调整说明");

    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_admin(auth);

    Transaction tx(db);
    lock_actor(db, auth);
    const int64_t as_of = now_epoch();
    const std::string today = beijing_date(as_of);
    const std::string tomorrow = *add_days(today, 1);
    if (date < tomorrow) {
      throw date_out_of_range("date", "只能调整明天及以后的日期");
    }

    {
      Statement st(db, "SELECT work_date FROM work_calendar WHERE work_date = ? FOR UPDATE");
      st.str(0, date);
      if (st.query().empty()) throw calendar_incomplete({date});
    }

    if (!is_workday) {
      bool has_active = false;
      {
        Statement qs(db,
                     "SELECT COUNT(*) FROM attendance_request "
                     "WHERE work_date = ? AND status IN ('PENDING', 'APPROVED')");
        qs.str(0, date);
        Result qr = qs.query();
        uint64_t count = 0;
        parse_u64(qr.rows.empty() ? "" : qr.rows[0][0].value_or(""), count);
        has_active = count > 0;
      }
      if (!has_active) {
        Statement qo(db,
                     "SELECT COUNT(*) FROM overtime_request "
                     "WHERE work_date = ? AND status IN ('PENDING', 'APPROVED')");
        qo.str(0, date);
        Result qr = qo.query();
        uint64_t count = 0;
        parse_u64(qr.rows.empty() ? "" : qr.rows[0][0].value_or(""), count);
        has_active = count > 0;
      }
      if (has_active) {
        ApiError err =
            request_conflict("该日期存在待审或已批准申请（含加班），不能改为休息日", "date");
        err.conflict_dates = std::vector<std::string>{date};
        throw err;
      }
    }

    {
      Statement up(db, "UPDATE work_calendar SET is_workday = ?, note = ? WHERE work_date = ?");
      up.integer(0, is_workday ? 1 : 0).str(1, note).str(2, date);
      up.exec();
    }
    tx.commit();
    send_json(res, 200,
              Json{{"work_date", date}, {"is_workday", is_workday}, {"note", note}},
              format_timestamp(as_of));
  });
}

// ---------- 打卡 ----------

void Api::handle_punch_post(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body = parse_json_object(req, {"direction"});
    const std::string direction = trim(require_string(body, "direction"));
    if (direction != "IN" && direction != "OUT") {
      throw invalid_field("direction", "direction 只能为 IN 或 OUT");
    }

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
    const int now_seconds = beijing_time_of_day(as_of);
    const std::string db_now = format_db_datetime(as_of);

    const EmployeeInfo emp = require_employee_exists(db, employee_id);
    if (!is_employed_on(emp, today)) {
      throw ApiError(422, "NOT_EMPLOYED", "当前不在职（入职前或已离职），不能打卡", "work_date");
    }

    {
      Statement st(db,
                   "SELECT is_workday FROM work_calendar WHERE work_date = ? FOR UPDATE");
      st.str(0, today);
      Result r = st.query();
      if (r.empty()) throw calendar_incomplete({today});
      if (r.rows[0][0].value_or("0") != "1") {
        throw not_workday("今天不是工作日，不能打卡");
      }
    }

    // 已批准整日假或待审请假禁止打卡。
    {
      Statement st(db,
                   "SELECT kind, status FROM attendance_request "
                   "WHERE employee_id = ? AND work_date = ? "
                   "  AND status IN ('PENDING', 'APPROVED') AND kind = 'LEAVE'");
      st.i64(0, static_cast<int64_t>(employee_id)).str(1, today);
      Result r = st.query();
      if (!r.empty()) {
        const std::string status = r.rows[0][1].value_or("");
        if (status == "APPROVED") {
          throw request_conflict("当日已批准整日假，不能打卡", "direction");
        }
        throw request_conflict("当日整日假待审核，不能打卡（可先撤回申请）", "direction");
      }
    }

    // 读取当日已存在原始卡。
    bool has_in = false;
    bool has_out = false;
    std::string in_time, out_time;
    {
      Statement st(db,
                   "SELECT direction, TIME(punched_at) FROM punch "
                   "WHERE employee_id = ? AND work_date = ? ORDER BY id");
      st.i64(0, static_cast<int64_t>(employee_id)).str(1, today);
      Result r = st.query();
      for (const auto& row : r.rows) {
        const std::string dir = row[0].value_or("");
        const std::string t = row[1].value_or("");
        if (dir == "IN") {
          has_in = true;
          in_time = t;
        } else if (dir == "OUT") {
          has_out = true;
          out_time = t;
        }
      }
    }

    if (direction == "IN") {
      if (has_in) {
        throw ApiError(409, "DUPLICATE_PUNCH",
                       "今日已有上班卡（" + in_time + "），不能重复打卡", "direction");
      }
      if (has_out) {
        throw request_conflict("已有下班卡，不能再打上班卡", "direction");
      }
    } else {
      if (has_out) {
        throw ApiError(409, "DUPLICATE_PUNCH",
                       "今日已有下班卡（" + out_time + "），不能重复打卡", "direction");
      }
      if (has_in && now_seconds <= time_to_seconds(in_time)) {
        throw invalid_time_order("下班卡时间必须晚于上班卡时间", "direction");
      }
    }

    uint64_t punch_id = 0;
    try {
      Statement ins(db,
                    "INSERT INTO punch (employee_id, work_date, direction, punched_at) "
                    "VALUES (?, ?, ?, ?)");
      ins.i64(0, static_cast<int64_t>(employee_id)).str(1, today).str(2, direction).str(3, db_now);
      ins.exec();
      punch_id = ins.insert_id();
    } catch (const DbError& e) {
      if (is_duplicate_key(e)) {
        throw ApiError(409, "DUPLICATE_PUNCH", "该方向已有打卡记录，不能重复打卡", "direction");
      }
      throw;
    }
    tx.commit();

    Json day = build_day_detail(db, emp, today, as_of);
    send_json(res, 201,
              Json{{"id", std::to_string(punch_id)},
                   {"work_date", today},
                   {"direction", direction},
                   {"punched_at", format_timestamp(as_of)},
                   {"day", day}},
              format_timestamp(as_of));
  });
}

}  // namespace att
