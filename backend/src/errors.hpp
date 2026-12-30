#pragma once

#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace att {

// ApiError 表示可以直接转换成 HTTP 错误响应的业务错误。
struct ApiError : public std::runtime_error {
  int status;
  std::string code;
  std::optional<std::string> field;
  std::optional<std::vector<std::string>> missing_dates;
  std::optional<std::vector<std::string>> conflict_dates;

  ApiError(int status_, std::string code_, const std::string& message,
           std::optional<std::string> field_ = std::nullopt)
      : std::runtime_error(message),
        status(status_),
        code(std::move(code_)),
        field(std::move(field_)) {}
};

inline ApiError invalid_field(const std::string& field, const std::string& message) {
  return ApiError(422, "INVALID_FIELD", message, field);
}

inline ApiError not_workday(const std::string& message,
                            const std::string& field = "work_date") {
  return ApiError(422, "NOT_WORKDAY", message, field);
}

inline ApiError not_employed(const std::string& message, const std::string& field) {
  return ApiError(422, "NOT_EMPLOYED", message, field);
}

inline ApiError invalid_old_password(const std::string& message = "原密码不正确") {
  return ApiError(422, "INVALID_OLD_PASSWORD", message, "old_password");
}

inline ApiError password_change_required() {
  return ApiError(403, "PASSWORD_CHANGE_REQUIRED",
                  "当前会话要求先修改密码，完成改密前不能访问其他功能");
}

inline ApiError invalid_time_order(const std::string& message,
                                   const std::string& field = "proposed_time") {
  return ApiError(422, "INVALID_TIME_ORDER", message, field);
}

inline ApiError date_out_of_range(const std::string& field, const std::string& message) {
  return ApiError(422, "DATE_OUT_OF_RANGE", message, field);
}

inline ApiError request_conflict(const std::string& message,
                                 std::optional<std::string> field = std::nullopt) {
  return ApiError(409, "REQUEST_CONFLICT", message, std::move(field));
}

inline ApiError not_found(const std::string& message = "资源不存在或不可用") {
  return ApiError(404, "NOT_FOUND", message);
}

inline ApiError forbidden(const std::string& message = "无权限执行该操作") {
  return ApiError(403, "FORBIDDEN", message);
}

inline ApiError session_expired(const std::string& message = "会话已失效，请重新登录") {
  return ApiError(401, "SESSION_EXPIRED", message);
}

inline ApiError calendar_incomplete(std::vector<std::string> missing_dates) {
  std::string message = "工作日历缺少日期，无法完成计算或操作";
  if (!missing_dates.empty()) {
    message += "：";
    for (std::size_t i = 0; i < missing_dates.size(); ++i) {
      if (i > 0) message += "、";
      message += missing_dates[i];
    }
  }
  ApiError err(409, "CALENDAR_INCOMPLETE", message);
  err.missing_dates = std::move(missing_dates);
  return err;
}

inline ApiError data_inconsistent(const std::string& message = "数据状态异常，请联系管理员") {
  return ApiError(500, "DATA_INCONSISTENT", message);
}

inline ApiError db_unavailable(const std::string& message = "数据库暂时不可用，请稍后重试") {
  return ApiError(503, "DB_UNAVAILABLE", message);
}

}  // namespace att
