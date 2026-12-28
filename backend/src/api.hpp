#pragma once

#include <httplib.h>
#include <nlohmann/json.hpp>

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "config.hpp"
#include "db.hpp"
#include "errors.hpp"
#include "model.hpp"
#include "rules.hpp"
#include "session.hpp"
#include "util.hpp"

namespace att {

struct AuthContext {
  Session session;
  SessionUser user;
};

struct MonthSnapshot {
  std::map<std::string, CalendarInfo> calendar;
  std::map<uint64_t, std::map<std::string, RawCards>> raw;
  std::map<uint64_t, std::map<std::string, ApprovedCards>> approved;
  std::map<uint64_t, std::map<std::string, std::vector<PendingRequestInfo>>> pending;
};

struct Pagination {
  int page = 1;
  int size = 20;
  int offset() const { return (page - 1) * size; }
};

// ---------- 请求解析与校验（api_common.cpp） ----------
Json parse_json_object(const httplib::Request& req, const std::vector<std::string>& allowed_keys);
void ensure_allowed_fields(const Json& body, const std::vector<std::string>& allowed_keys);
Json parse_optional_empty_body(const httplib::Request& req);

std::string require_string(const Json& body, const std::string& key);
std::optional<std::string> optional_string(const Json& body, const std::string& key);
bool require_bool(const Json& body, const std::string& key);

std::map<std::string, std::string> parse_query_params(const httplib::Request& req,
                                                      const std::vector<std::string>& allowed_keys);
std::optional<std::string> query_optional(const std::map<std::string, std::string>& q,
                                          const std::string& key);
std::string query_required(const std::map<std::string, std::string>& q, const std::string& key);
uint64_t parse_id_value(const std::string& raw, const std::string& field);
uint64_t require_id_field(const Json& body, const std::string& key);
Pagination parse_pagination(const std::map<std::string, std::string>& q);
bool is_duplicate_key(const DbError& e);
std::string request_record_select_sql();
RequestRecord request_record_from_row(const std::vector<Result::Cell>& row);

std::string require_text(const Json& body, const std::string& key, std::size_t max_chars,
                         const std::string& label);
std::string normalize_required(const std::string& value, const std::string& field,
                               std::size_t max_chars, bool ascii_only);
std::string validate_password(const std::string& value);

class Api {
 public:
  explicit Api(const Config& cfg);

  void register_routes(httplib::Server& svr);

 private:
  const Config& cfg_;
  SessionStore sessions_;
  std::string dummy_hash_;

  // ---------- 通用守卫 ----------
  template <typename Fn>
  void run(const httplib::Request& req, httplib::Response& res, Fn&& fn) {
    const std::string request_id = make_request_id();
    try {
      if (req.method != "GET" && req.method != "HEAD") require_same_origin(req);
      fn(request_id);
    } catch (const ApiError& e) {
      send_error(res, e, request_id);
    } catch (const DbError& e) {
      handle_db_error(res, e, request_id);
    } catch (const std::exception& e) {
      handle_unexpected(res, e, request_id);
    }
  }

  void send_json(httplib::Response& res, int status, const Json& data,
                 const std::string& as_of) const;
  void send_error(httplib::Response& res, const ApiError& e, const std::string& request_id) const;
  void handle_db_error(httplib::Response& res, const DbError& e, const std::string& request_id) const;
  void handle_unexpected(httplib::Response& res, const std::exception& e,
                         const std::string& request_id) const;

  // ---------- 鉴权与同源 ----------
  void require_same_origin(const httplib::Request& req) const;
  AuthContext authenticate(DbConn& db, const httplib::Request& req, bool require_csrf);
  SessionUser load_session_user(DbConn& db, uint64_t account_id);
  void require_admin(const AuthContext& auth) const;
  void require_employee(const AuthContext& auth) const;
  void lock_actor(DbConn& db, const AuthContext& auth);
  void lock_employee(DbConn& db, uint64_t employee_id);
  uint64_t lock_account(DbConn& db, uint64_t account_id);

  // ---------- 数据读取 ----------
  std::optional<EmployeeInfo> find_employee(DbConn& db, uint64_t id);
  EmployeeInfo require_employee_exists(DbConn& db, uint64_t id);
  std::optional<RosterRow> find_roster_row(DbConn& db, uint64_t employee_id);
  std::optional<RequestRecord> find_request_record(DbConn& db, uint64_t id);
  RequestRecord require_request_record(DbConn& db, uint64_t id);
  MonthSnapshot load_snapshot(DbConn& db, const std::string& start,
                              const std::string& end_exclusive,
                              std::optional<uint64_t> employee_id, bool include_pending);
  DayResult compute_for_day(const MonthSnapshot& snap, const EmployeeInfo& emp,
                            const std::string& date, const std::string& today,
                            int now_seconds) const;
  Json build_day_detail(DbConn& db, const EmployeeInfo& emp, const std::string& date,
                        int64_t as_of);

  // ---------- 会话 ----------
  void handle_session_post(const httplib::Request& req, httplib::Response& res);
  void handle_session_get(const httplib::Request& req, httplib::Response& res);
  void handle_session_delete(const httplib::Request& req, httplib::Response& res);

  // ---------- 部门与职工 ----------
  void handle_departments_get(const httplib::Request& req, httplib::Response& res);
  void handle_departments_post(const httplib::Request& req, httplib::Response& res);
  void handle_employees_get(const httplib::Request& req, httplib::Response& res);
  void handle_employees_post(const httplib::Request& req, httplib::Response& res);
  void handle_employee_patch(const httplib::Request& req, httplib::Response& res);

  // ---------- 日历与打卡 ----------
  void handle_calendar_get(const httplib::Request& req, httplib::Response& res);
  void handle_calendar_init(const httplib::Request& req, httplib::Response& res);
  void handle_calendar_patch(const httplib::Request& req, httplib::Response& res);
  void handle_punch_post(const httplib::Request& req, httplib::Response& res);

  // ---------- 考勤查询与月报 ----------
  void handle_attendance_month(const httplib::Request& req, httplib::Response& res);
  void handle_attendance_day(const httplib::Request& req, httplib::Response& res);
  void handle_report_monthly(const httplib::Request& req, httplib::Response& res);

  // ---------- 申请 ----------
  void handle_requests_post(const httplib::Request& req, httplib::Response& res);
  void handle_requests_get(const httplib::Request& req, httplib::Response& res);
  void handle_request_cancel(const httplib::Request& req, httplib::Response& res);
  void handle_request_review(const httplib::Request& req, httplib::Response& res);
};

}  // namespace att
