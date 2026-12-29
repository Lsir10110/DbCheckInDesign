#pragma once

#include <map>
#include <string>

namespace att {

// 某一年度的离线节假日数据（data/holidays/YYYY.json）。
// available=false 表示文件缺失或无法解析，该年整年按周末规则回退。
struct HolidayYear {
  bool available = false;
  std::map<std::string, bool> is_off_day;  // 日期 YYYY-MM-DD -> isOffDay（true=休息，false=调休上班）
};

// 读取 holiday_dir/YYYY.json 并校验结构；每次调用直接读文件，不做进程内缓存，
// 因此替换数据文件后无需重启即可生效。失败时向 stderr 打印一条 [warn] 并返回空数据。
HolidayYear load_holiday_year(const std::string& holiday_dir, int year);

// docs/02 R1 默认判定：该日期在年度数据中有记录时按 isOffDay（true=休息，false=工作）；
// 无记录时周一至周五工作、周末休息。
bool default_is_workday(const std::string& date, const HolidayYear& year);

}  // namespace att
