#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace att {

// ---------- 字符串 ----------
std::string trim(const std::string& s);
std::string lower_ascii(const std::string& s);
std::string upper_ascii(const std::string& s);
bool is_blank(const std::string& s);
std::size_t utf8_char_count(const std::string& s);
bool is_ascii_text(const std::string& s);
std::string escape_like(const std::string& s);
std::string db_time_to_api(const std::string& db);  // "YYYY-MM-DD HH:MM:SS" -> ISO8601(+08:00)

// ---------- 日期与时间（统一北京时间） ----------
bool is_valid_date(const std::string& s);   // YYYY-MM-DD
bool is_valid_month(const std::string& s);  // YYYY-MM
bool is_valid_time(const std::string& s);   // HH:MM:SS
bool is_valid_timestamp(const std::string& s);  // YYYY-MM-DDTHH:MM:SS+08:00
std::optional<std::string> add_days(const std::string& date, int delta);
int weekday_of(const std::string& date);  // 0=周一 .. 6=周日
std::string month_start(const std::string& month);
std::string month_end_exclusive(const std::string& month);
std::vector<std::string> month_dates(const std::string& month);
int time_to_seconds(const std::string& hhmmss);
std::string seconds_to_time(int seconds);
int64_t parse_beijing_timestamp(const std::string& s);  // 抛 std::invalid_argument
std::string format_timestamp(int64_t epoch);            // YYYY-MM-DDTHH:MM:SS+08:00
std::string format_db_datetime(int64_t epoch);          // YYYY-MM-DD HH:MM:SS（北京时间字面值）
std::string beijing_date(int64_t epoch);                // YYYY-MM-DD
int beijing_time_of_day(int64_t epoch);                 // 0..86399

// ---------- 时钟（测试环境可通过文件/变量固定时间） ----------
void configure_test_clock(const std::string& fixed_now, const std::string& now_file);
int64_t now_epoch();

// ---------- 随机与安全 ----------
std::vector<unsigned char> random_bytes(std::size_t n);
std::string random_hex(std::size_t nbytes);
std::string make_request_id();
bool constant_time_equal(const std::string& a, const std::string& b);

// ---------- 数字 ----------
bool parse_u64(const std::string& s, uint64_t& out);
std::optional<double> percent_rate(uint64_t part, uint64_t base);  // 四舍五入两位；base=0 -> nullopt

}  // namespace att
