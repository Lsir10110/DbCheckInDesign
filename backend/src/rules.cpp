#include "rules.hpp"

#include <algorithm>
#include <cmath>
#include <string>
#include <vector>

#include "errors.hpp"
#include "util.hpp"

namespace att {
namespace {

bool has_pending(const std::vector<PendingRequestInfo>& pending, const std::string& kind) {
  return std::any_of(pending.begin(), pending.end(),
                     [&](const PendingRequestInfo& p) { return p.kind == kind; });
}

std::string pending_reason(const std::string& kind) {
  if (kind == "LEAVE") return "整日假待审核";
  if (kind == "FIX_IN") return "补上班卡待审核";
  if (kind == "FIX_OUT") return "补下班卡待审核";
  return "申请待审核";
}

void append_pending_reasons(DayResult& r, const std::vector<PendingRequestInfo>& pending) {
  for (const auto& p : pending) r.reasons.push_back(pending_reason(p.kind));
}

std::string minutes_reason(int late, int early) {
  std::vector<std::string> parts;
  if (late > 0) parts.push_back("迟到 " + std::to_string(late) + " 分钟");
  if (early > 0) parts.push_back("早退 " + std::to_string(early) + " 分钟");
  std::string out;
  for (std::size_t i = 0; i < parts.size(); ++i) {
    if (i > 0) out += "、";
    out += parts[i];
  }
  return out;
}

}  // namespace

int ceil_minutes(int seconds) {
  if (seconds <= 0) return 0;
  return (seconds + 59) / 60;
}

double overtime_hours_from_minutes(uint64_t minutes) {
  return std::round(static_cast<double>(minutes) * 100.0 / 60.0) / 100.0;
}

OvertimeDerived compute_overtime(const std::string& employee_no, const std::string& work_date,
                                 const std::string& start_time, const std::string& end_time,
                                 const std::string& status, const RawCards& raw,
                                 const ApprovedCards& approved) {
  // R4 有效卡口径：原始卡优先，缺失则取已批准补卡；同向并存为数据异常。
  if (raw.raw_in && approved.fix_in) {
    throw data_inconsistent("职工 " + employee_no + " 在 " + work_date +
                            " 同时存在原始上班卡与已批准补上班卡");
  }
  if (raw.raw_out && approved.fix_out) {
    throw data_inconsistent("职工 " + employee_no + " 在 " + work_date +
                            " 同时存在原始下班卡与已批准补下班卡");
  }
  OvertimeDerived out;
  if (raw.raw_in) {
    out.effective_in = raw.raw_in;
  } else if (approved.fix_in) {
    out.effective_in = approved.fix_in;
  }
  if (raw.raw_out) {
    out.effective_out = raw.raw_out;
  } else if (approved.fix_out) {
    out.effective_out = approved.fix_out;
  }
  if (status != "APPROVED") return out;

  if (!out.effective_in || !out.effective_out) {
    out.verification_status = "WAIT_VERIFY";
    return out;
  }
  const int eff_in = time_to_seconds(*out.effective_in);
  const int eff_out = time_to_seconds(*out.effective_out);
  if (eff_in >= eff_out) {
    out.verification_status = "WAIT_VERIFY";
    return out;
  }
  out.verification_status = "VERIFIED";
  const int start = time_to_seconds(start_time);
  const int end = time_to_seconds(end_time);
  const int overlap = std::max(0, std::min(end, eff_out) - std::max(start, eff_in));
  const uint64_t minutes = static_cast<uint64_t>(ceil_minutes(overlap));
  out.overtime_minutes = minutes;
  out.overtime_hours = overtime_hours_from_minutes(minutes);
  return out;
}

bool is_employed_on(const EmployeeInfo& employee, const std::string& date) {
  if (date < employee.hire_date) return false;
  if (employee.last_work_date && date > *employee.last_work_date) return false;
  return true;
}

DayResult compute_day(const EmployeeInfo& employee, const std::string& date,
                      const CalendarInfo* calendar, const RawCards& raw,
                      const ApprovedCards& approved,
                      const std::vector<PendingRequestInfo>& pending,
                      const std::string& today, int now_seconds) {
  DayResult r;
  r.work_date = date;

  const bool has_raw_in = raw.raw_in.has_value();
  const bool has_raw_out = raw.raw_out.has_value();
  const bool has_fix_in = approved.fix_in.has_value();
  const bool has_fix_out = approved.fix_out.has_value();

  // R4：同向原始卡与已批准补卡同时存在属于“多条有效依据”的数据异常，不自行选择。
  if (has_raw_in && has_fix_in) {
    throw data_inconsistent("职工 " + employee.employee_no + " 在 " + date +
                            " 同时存在原始上班卡与已批准补上班卡");
  }
  if (has_raw_out && has_fix_out) {
    throw data_inconsistent("职工 " + employee.employee_no + " 在 " + date +
                            " 同时存在原始下班卡与已批准补下班卡");
  }

  r.raw_in = raw.raw_in;
  r.raw_out = raw.raw_out;
  r.leave_approved = approved.is_leave;
  if (approved.is_leave && approved.leave_request_id) {
    r.leave_request_id = std::to_string(*approved.leave_request_id);
  }

  if (has_raw_in) {
    r.effective_in = raw.raw_in;
    r.in_source = "RAW";
  } else if (has_fix_in) {
    r.effective_in = approved.fix_in;
    r.in_source = "FIX";
    if (approved.in_request_id) r.in_request_id = std::to_string(*approved.in_request_id);
  }
  if (has_raw_out) {
    r.effective_out = raw.raw_out;
    r.out_source = "RAW";
  } else if (has_fix_out) {
    r.effective_out = approved.fix_out;
    r.out_source = "FIX";
    if (approved.out_request_id) r.out_request_id = std::to_string(*approved.out_request_id);
  }

  for (const auto& p : pending) r.pending_kinds.push_back(p.kind);

  const bool employed = is_employed_on(employee, date);
  if (!employed) {
    r.day_status = "OUTSIDE";
    if (date < employee.hire_date) {
      r.reasons.push_back("不在职（尚未入职）");
    } else {
      r.reasons.push_back("不在职（已离职）");
    }
    return r;
  }

  if (calendar == nullptr) {
    throw data_inconsistent("职工 " + employee.employee_no + " 在 " + date + " 缺少工作日历");
  }
  if (!calendar->is_workday) {
    r.day_status = "REST";
    r.reasons.push_back("休息日");
    return r;
  }

  const bool pending_leave = has_pending(pending, "LEAVE");
  const bool pending_fix_in = has_pending(pending, "FIX_IN");
  const bool pending_fix_out = has_pending(pending, "FIX_OUT");

  auto append_effective_fix_reasons = [&]() {
    if (r.in_source && *r.in_source == "FIX" && r.in_request_id) {
      r.reasons.push_back("上班卡为已批准补卡（申请 #" + *r.in_request_id + "）");
    }
    if (r.out_source && *r.out_source == "FIX" && r.out_request_id) {
      r.reasons.push_back("下班卡为已批准补卡（申请 #" + *r.out_request_id + "）");
    }
  };

  // R4 顺序 2：今天（工作日）。
  if (date == today) {
    r.day_status = "TODAY";
    r.reasons.push_back("今日工作日");
    if (r.leave_approved) r.reasons.push_back("已批准整日假");
    if (pending_leave && !r.leave_approved) r.reasons.push_back("整日假待审核");

    const bool both_cards = r.effective_in.has_value() && r.effective_out.has_value();
    if (both_cards) {
      const int in_sec = time_to_seconds(*r.effective_in);
      const int out_sec = time_to_seconds(*r.effective_out);
      if (in_sec >= out_sec) {
        throw data_inconsistent("职工 " + employee.employee_no + " 在 " + date +
                                " 上班卡时间不早于下班卡时间");
      }
      const int late = in_sec > kShiftStartSeconds ? ceil_minutes(in_sec - kShiftStartSeconds) : 0;
      const int early = out_sec < kShiftEndSeconds ? ceil_minutes(kShiftEndSeconds - out_sec) : 0;
      r.late_minutes = late;
      r.early_minutes = early;
      if (late == 0 && early == 0) {
        r.reasons.push_back("当前无迟到早退");
      } else {
        r.reasons.push_back(minutes_reason(late, early));
      }
    } else if (!r.leave_approved && !pending_leave) {
      if (r.effective_in) {
        r.reasons.push_back("已打上班卡 " + *r.effective_in);
        const int in_sec = time_to_seconds(*r.effective_in);
        if (in_sec > kShiftStartSeconds) {
          r.reasons.push_back("预计迟到 " +
                              std::to_string(ceil_minutes(in_sec - kShiftStartSeconds)) + " 分钟");
        }
      } else if (r.effective_out) {
        r.reasons.push_back("已打下班卡 " + *r.effective_out);
        const int out_sec = time_to_seconds(*r.effective_out);
        if (out_sec < kShiftEndSeconds) {
          r.reasons.push_back("预计早退 " +
                              std::to_string(ceil_minutes(kShiftEndSeconds - out_sec)) + " 分钟");
        }
      } else {
        r.reasons.push_back("尚未打卡");
      }
    }

    for (const auto& p : pending) {
      if (p.kind != "LEAVE") r.reasons.push_back(pending_reason(p.kind));
    }
    append_effective_fix_reasons();

    if (!r.leave_approved && !pending_leave) {
      // R2：无有效请假时，按已存在卡决定可操作项。
      if (!r.effective_in && !r.effective_out) {
        r.allowed_actions.push_back("PUNCH_IN");
        r.allowed_actions.push_back("PUNCH_OUT");
      } else if (!r.effective_in && r.effective_out) {
        // 已打下班卡后不得再补打上班卡。
      } else if (r.effective_in && !r.effective_out) {
        const int in_sec = time_to_seconds(*r.effective_in);
        if (now_seconds > in_sec) r.allowed_actions.push_back("PUNCH_OUT");
      }
      if (!r.effective_in && !r.effective_out && pending.empty()) {
        r.allowed_actions.push_back("APPLY_LEAVE");
      }
    }
    return r;
  }

  // R4 顺序 2（未来工作日）。
  if (date > today) {
    r.day_status = "FUTURE";
    r.reasons.push_back("未到日期");
    if (r.leave_approved) r.reasons.push_back("已批准整日假");
    append_pending_reasons(r, pending);
    const bool no_active = !r.leave_approved && pending.empty();
    if (no_active) r.allowed_actions.push_back("APPLY_LEAVE");
    return r;
  }

  // 已结束的工作日。
  if (r.leave_approved) {
    r.day_status = "LEAVE";
    r.leave_type = approved.leave_type;
    r.reasons.push_back("已批准整日假");
    append_pending_reasons(r, pending);
    return r;
  }

  const bool has_eff_in = r.effective_in.has_value();
  const bool has_eff_out = r.effective_out.has_value();

  if (!has_eff_in && !has_eff_out) {
    r.day_status = "ABSENT";
    r.reasons.push_back("缺勤（无有效卡）");
  } else if (has_eff_in != has_eff_out) {
    r.day_status = "MISSING";
    if (has_eff_in) {
      r.missing_direction = "OUT";
      r.reasons.push_back("缺少下班卡");
    } else {
      r.missing_direction = "IN";
      r.reasons.push_back("缺少上班卡");
    }
  } else {
    const int in_sec = time_to_seconds(*r.effective_in);
    const int out_sec = time_to_seconds(*r.effective_out);
    if (in_sec >= out_sec) {
      throw data_inconsistent("职工 " + employee.employee_no + " 在 " + date +
                              " 上班卡时间不早于下班卡时间");
    }
    const int late = in_sec > kShiftStartSeconds ? ceil_minutes(in_sec - kShiftStartSeconds) : 0;
    const int early = out_sec < kShiftEndSeconds ? ceil_minutes(kShiftEndSeconds - out_sec) : 0;
    r.late_minutes = late;
    r.early_minutes = early;
    if (late > 0 || early > 0) {
      r.day_status = "ABNORMAL";
      r.reasons.push_back(minutes_reason(late, early));
    } else {
      r.day_status = "NORMAL";
      r.reasons.push_back("正常出勤");
    }
  }

  append_pending_reasons(r, pending);
  append_effective_fix_reasons();

  if (!pending_leave) {
    // 已结束日：缺有效卡的方向可申请补卡；已有待审同向补卡/有效卡则不可。
    if (!has_eff_in && !pending_fix_in) {
      const bool times_available = !has_eff_out || time_to_seconds(*r.effective_out) > 0;
      if (times_available) r.allowed_actions.push_back("APPLY_FIX_IN");
    }
    if (!has_eff_out && !pending_fix_out) {
      const bool times_available = !has_eff_in || time_to_seconds(*r.effective_in) < 86399;
      if (times_available) r.allowed_actions.push_back("APPLY_FIX_OUT");
    }
  }
  return r;
}

void to_json(Json& j, const DayResult& r) {
  auto opt = [](const std::optional<std::string>& v) { return v ? Json(*v) : Json(nullptr); };
  auto opt_int = [](const std::optional<int>& v) { return v ? Json(*v) : Json(nullptr); };
  j = Json{
      {"work_date", r.work_date},
      {"day_status", r.day_status},
      {"raw_in", opt(r.raw_in)},
      {"raw_out", opt(r.raw_out)},
      {"effective_in", opt(r.effective_in)},
      {"effective_out", opt(r.effective_out)},
      {"in_source", opt(r.in_source)},
      {"out_source", opt(r.out_source)},
      {"in_request_id", opt(r.in_request_id)},
      {"out_request_id", opt(r.out_request_id)},
      {"leave_request_id", opt(r.leave_request_id)},
      {"leave_type", opt(r.leave_type)},
      {"late_minutes", opt_int(r.late_minutes)},
      {"early_minutes", opt_int(r.early_minutes)},
      {"missing_direction", opt(r.missing_direction)},
      {"leave_approved", r.leave_approved},
      {"pending_kinds", r.pending_kinds},
      {"allowed_actions", r.allowed_actions},
      {"reasons", r.reasons},
  };
}

}  // namespace att
