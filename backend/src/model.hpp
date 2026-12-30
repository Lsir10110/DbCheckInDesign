#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include <nlohmann/json.hpp>

namespace att {

using Json = nlohmann::json;

struct SessionUser {
  uint64_t account_id = 0;
  std::string username;
  std::string role;  // ADMIN / EMPLOYEE
  bool enabled = false;
  bool must_change_password = false;
  std::optional<uint64_t> employee_id;
  std::optional<std::string> employee_no;
  std::optional<std::string> name;
  std::optional<uint64_t> department_id;
  std::optional<std::string> department_name;
};

struct EmployeeInfo {
  uint64_t id = 0;
  std::string employee_no;
  std::string name;
  uint64_t department_id = 0;
  std::string department_name;
  std::string hire_date;  // YYYY-MM-DD
  std::optional<std::string> last_work_date;
};

struct RosterRow {
  uint64_t id = 0;
  std::string employee_no;
  std::string name;
  uint64_t department_id = 0;
  std::string department_name;
  std::string hire_date;
  std::optional<std::string> last_work_date;
  std::string username;
  bool enabled = false;
};

struct RequestRecord {
  uint64_t id = 0;
  uint64_t group_id = 0;
  uint64_t employee_id = 0;
  std::string employee_no;
  std::string employee_name;
  uint64_t department_id = 0;
  std::string department_name;
  std::string work_date;
  std::string end_date;
  std::vector<std::string> work_dates;
  int days = 0;
  std::string kind;
  std::optional<std::string> leave_type;
  std::optional<std::string> proposed_time;
  std::string reason;
  std::string status;
  std::string submitted_at;  // API 时间戳
  std::optional<uint64_t> handled_by;
  std::optional<std::string> handler_name;
  std::optional<std::string> handled_at;  // API 时间戳
  std::optional<std::string> review_comment;
};

struct OvertimeRecord {
  uint64_t id = 0;
  uint64_t employee_id = 0;
  std::string employee_no;
  std::string employee_name;
  uint64_t department_id = 0;
  std::string department_name;
  std::string work_date;
  std::string start_time;
  std::string end_time;
  std::string reason;
  std::string status;
  std::string submitted_at;  // API 时间戳
  std::optional<uint64_t> handled_by;
  std::optional<std::string> handler_name;
  std::optional<std::string> handled_at;  // API 时间戳
  std::optional<std::string> review_comment;
  // 读时派生字段（R7）；非 APPROVED 时 verification_status/overtime_* 为 null。
  std::optional<std::string> verification_status;  // WAIT_VERIFY / VERIFIED
  std::optional<std::string> effective_in;
  std::optional<std::string> effective_out;
  std::optional<uint64_t> overtime_minutes;
  std::optional<double> overtime_hours;
};

Json session_user_json(const SessionUser& user, const std::string& csrf_token);
void to_json(Json& j, const RosterRow& row);
void to_json(Json& j, const RequestRecord& record);
void to_json(Json& j, const OvertimeRecord& record);

}  // namespace att
