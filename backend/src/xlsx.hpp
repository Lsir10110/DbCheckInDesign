#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace att {

// 月报导出的一行（数值与 GET /reports/monthly 同一来源）。
struct XlsxReportRow {
  std::string employee_no;
  std::string name;
  std::string department_name;
  uint64_t expected_days = 0;
  uint64_t late_days = 0;
  uint64_t early_days = 0;
  uint64_t leave_days = 0;
  double overtime_hours = 0.0;
};

struct XlsxReportInput {
  std::string month;
  std::string department_display;  // 已带前缀：部门：全体 / 部门：<name>；不存在时 部门#<id>
  std::string cutoff_display;      // 统计截止：YYYY-MM-DD 或 统计截止：—（尚无已结束日期）
  std::string generated_display;   // 生成时间：YYYY-MM-DD HH:mm:ss
  std::vector<XlsxReportRow> rows;
  uint64_t total_expected_days = 0;
  uint64_t total_late_days = 0;
  uint64_t total_early_days = 0;
  uint64_t total_leave_days = 0;
  double total_overtime_hours = 0.0;
};

// 生成真正的最小 OOXML .xlsx（单工作表“月报”，ZIP stored，不压缩，不引入运行时第三方库）。
std::string build_monthly_xlsx(const XlsxReportInput& input);

}  // namespace att
