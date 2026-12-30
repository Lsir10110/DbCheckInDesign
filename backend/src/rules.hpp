#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "model.hpp"

namespace att {

// 原始卡聚合（对应 v_raw_day）。
struct RawCards {
  std::optional<std::string> raw_in;
  std::optional<std::string> raw_out;
};

// 已批准申请聚合（对应 v_approved_day）。
struct ApprovedCards {
  bool is_leave = false;
  std::optional<std::string> leave_type;
  std::optional<std::string> fix_in;
  std::optional<std::string> fix_out;
  std::optional<uint64_t> leave_request_id;
  std::optional<uint64_t> in_request_id;
  std::optional<uint64_t> out_request_id;
};

struct CalendarInfo {
  bool is_workday = false;
  std::optional<std::string> note;
};

struct PendingRequestInfo {
  uint64_t id = 0;
  std::string kind;
};

// 日结果（docs/04 共用响应字段）。
struct DayResult {
  std::string work_date;
  std::string day_status;

  std::optional<std::string> raw_in;
  std::optional<std::string> raw_out;
  std::optional<std::string> effective_in;
  std::optional<std::string> effective_out;
  std::optional<std::string> in_source;  // RAW / FIX / null
  std::optional<std::string> out_source;
  std::optional<std::string> in_request_id;
  std::optional<std::string> out_request_id;
  std::optional<std::string> leave_request_id;
  std::optional<std::string> leave_type;  // 仅 day_status=LEAVE 时非空

  std::optional<int> late_minutes;
  std::optional<int> early_minutes;
  std::optional<std::string> missing_direction;

  bool leave_approved = false;
  std::vector<std::string> pending_kinds;
  std::vector<std::string> allowed_actions;
  std::vector<std::string> reasons;
};

// 固定班次：09:00:00-18:00:00，无宽限（R2/R4）。
constexpr int kShiftStartSeconds = 9 * 3600;
constexpr int kShiftEndSeconds = 18 * 3600;

// R1-R4 统一判定。calendar 在该日期处于在职区间时必须非空（调用方先做完整性检查）。
// pending 按 id 升序；这里只使用 kind。
DayResult compute_day(const EmployeeInfo& employee, const std::string& date,
                      const CalendarInfo* calendar, const RawCards& raw,
                      const ApprovedCards& approved,
                      const std::vector<PendingRequestInfo>& pending,
                      const std::string& today, int now_seconds);

bool is_employed_on(const EmployeeInfo& employee, const std::string& date);

void to_json(Json& j, const DayResult& r);

// 供月报/审批等复用的时间差（向上取整到分钟）。
int ceil_minutes(int seconds);

// 加班读时核定结果（docs/02 R7）；effective_* 始终按 R4 有效卡口径给出。
struct OvertimeDerived {
  std::optional<std::string> effective_in;
  std::optional<std::string> effective_out;
  std::optional<std::string> verification_status;  // WAIT_VERIFY / VERIFIED
  std::optional<uint64_t> overtime_minutes;
  std::optional<double> overtime_hours;
};

// 先累加分钟再换算小时，四舍五入保留两位。
double overtime_hours_from_minutes(uint64_t minutes);

// R7：仅 APPROVED 计算 verification_status；有效 IN/OUT 缺一或顺序不合法 => WAIT_VERIFY。
// 同向原始卡与已批准补卡同时存在视为数据异常（与 R4 一致）。
OvertimeDerived compute_overtime(const std::string& employee_no, const std::string& work_date,
                                 const std::string& start_time, const std::string& end_time,
                                 const std::string& status, const RawCards& raw,
                                 const ApprovedCards& approved);

}  // namespace att
