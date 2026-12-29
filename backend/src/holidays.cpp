#include "holidays.hpp"

#include <nlohmann/json.hpp>

#include <fstream>
#include <iostream>
#include <sstream>

#include "util.hpp"

namespace att {

namespace {

std::string year_file_path(const std::string& dir, int year) {
  std::string base = dir;
  while (!base.empty() && base.back() == '/') base.pop_back();
  return base + "/" + std::to_string(year) + ".json";
}

// 解析成功返回 true；任何结构/字段问题都视为“无法解析”（docs/02 R1 整年回退）。
bool parse_year(const nlohmann::json& doc, int year, HolidayYear& out, std::string& why) {
  if (!doc.is_object()) {
    why = "根节点不是对象";
    return false;
  }
  auto it_year = doc.find("year");
  if (it_year != doc.end()) {
    if (!it_year->is_number_integer() || it_year->get<int>() != year) {
      why = "year 字段与文件名年份不一致";
      return false;
    }
  }
  auto it_days = doc.find("days");
  if (it_days == doc.end() || !it_days->is_array()) {
    why = "缺少 days 数组";
    return false;
  }
  std::map<std::string, bool> parsed;
  for (const auto& item : *it_days) {
    if (!item.is_object()) {
      why = "days 元素不是对象";
      return false;
    }
    auto it_date = item.find("date");
    auto it_off = item.find("isOffDay");
    if (it_date == item.end() || !it_date->is_string() || it_off == item.end() ||
        !it_off->is_boolean()) {
      why = "days 元素缺少 date 字符串或 isOffDay 布尔值";
      return false;
    }
    const std::string date = it_date->get<std::string>();
    if (!is_valid_date(date) || date.size() != 10 ||
        date.compare(0, 4, std::to_string(year)) != 0) {
      why = "days 中存在非法日期或非本年日期：" + date;
      return false;
    }
    parsed[date] = it_off->get<bool>();
  }
  out.is_off_day = std::move(parsed);
  return true;
}

}  // namespace

HolidayYear load_holiday_year(const std::string& holiday_dir, int year) {
  HolidayYear result;
  const std::string path = year_file_path(holiday_dir, year);

  std::ifstream in(path, std::ios::in | std::ios::binary);
  if (!in) {
    std::cerr << "[warn] 节假日数据文件缺失或不可读：" << path << "；" << year
              << " 年整年回退周末规则\n";
    return result;
  }
  std::ostringstream ss;
  ss << in.rdbuf();
  nlohmann::json doc = nlohmann::json::parse(ss.str(), nullptr, false, true);
  if (doc.is_discarded()) {
    std::cerr << "[warn] 节假日数据文件无法解析：" << path << "；" << year
              << " 年整年回退周末规则\n";
    return result;
  }
  std::string why;
  if (!parse_year(doc, year, result, why)) {
    std::cerr << "[warn] 节假日数据文件格式非法（" << why << "）：" << path << "；" << year
              << " 年整年回退周末规则\n";
    result = HolidayYear{};
    return result;
  }
  result.available = true;
  return result;
}

bool default_is_workday(const std::string& date, const HolidayYear& year) {
  if (year.available) {
    auto it = year.is_off_day.find(date);
    if (it != year.is_off_day.end()) return !it->second;
  }
  return weekday_of(date) < 5;
}

}  // namespace att
