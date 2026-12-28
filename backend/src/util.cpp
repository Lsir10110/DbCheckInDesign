#include "util.hpp"

#include <openssl/rand.h>

#include <atomic>
#include <cmath>
#include <cstring>
#include <fstream>
#include <mutex>
#include <stdexcept>

namespace att {
namespace {

// Howard Hinnant 的 days_from_civil / civil_from_days（公历，1970-01-01 为第 0 天）。
int days_from_civil(int y, unsigned m, unsigned d) {
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + static_cast<int>(doe) - 719468;
}

struct Ymd {
  int y;
  int m;
  int d;
};

Ymd civil_from_days(int z) {
  z += 719468;
  const int era = (z >= 0 ? z : z - 146096) / 146097;
  const unsigned doe = static_cast<unsigned>(z - era * 146097);
  const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const int y = static_cast<int>(yoe) + era * 400;
  const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const unsigned mp = (5 * doy + 2) / 153;
  const unsigned d = doy - (153 * mp + 2) / 5 + 1;
  const unsigned m = mp + (mp < 10 ? 3 : -9);
  return {y + (m <= 2 ? 1 : 0), static_cast<int>(m), static_cast<int>(d)};
}

bool parse_ymd(const std::string& s, Ymd& out) {
  if (s.size() != 10 || s[4] != '-' || s[7] != '-') return false;
  for (int i : {0, 1, 2, 3, 5, 6, 8, 9}) {
    if (s[static_cast<std::size_t>(i)] < '0' || s[static_cast<std::size_t>(i)] > '9')
      return false;
  }
  int y = (s[0] - '0') * 1000 + (s[1] - '0') * 100 + (s[2] - '0') * 10 + (s[3] - '0');
  int m = (s[5] - '0') * 10 + (s[6] - '0');
  int d = (s[8] - '0') * 10 + (s[9] - '0');
  if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  // 往返校验，排除 2 月 30 日等。
  Ymd check = civil_from_days(days_from_civil(y, static_cast<unsigned>(m), static_cast<unsigned>(d)));
  if (check.y != y || check.m != m || check.d != d) return false;
  out = {y, m, d};
  return true;
}

std::string format_date(const Ymd& v) {
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%04d-%02d-%02d", v.y, v.m, v.d);
  return std::string(buf);
}

// 测试时钟配置：仅当 APP 环境为 test 时 configure_test_clock 才会传入非空值。
std::mutex g_clock_mutex;
std::string g_test_now_fixed;
std::string g_test_now_file;

int64_t read_now_override() {
  std::string fixed, file;
  {
    std::lock_guard<std::mutex> lock(g_clock_mutex);
    fixed = g_test_now_fixed;
    file = g_test_now_file;
  }
  if (!file.empty()) {
    std::ifstream in(file);
    if (!in) throw std::runtime_error("测试时钟文件不可读: " + file);
    std::string line;
    if (!std::getline(in, line)) throw std::runtime_error("测试时钟文件为空: " + file);
    line = trim(line);
    if (!line.empty()) {
      if (line == "REAL" || line == "SYSTEM") return -1;  // 测试环境也允许切回系统时钟
      return parse_beijing_timestamp(line);
    }
  }
  if (!fixed.empty()) return parse_beijing_timestamp(fixed);
  return -1;
}

}  // namespace

std::string trim(const std::string& s) {
  std::size_t b = 0;
  std::size_t e = s.size();
  auto space = [](unsigned char c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v';
  };
  while (b < e && space(static_cast<unsigned char>(s[b]))) ++b;
  while (e > b && space(static_cast<unsigned char>(s[e - 1]))) --e;
  return s.substr(b, e - b);
}

std::string lower_ascii(const std::string& s) {
  std::string out = s;
  for (char& c : out) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
  }
  return out;
}

std::string upper_ascii(const std::string& s) {
  std::string out = s;
  for (char& c : out) {
    if (c >= 'a' && c <= 'z') c = static_cast<char>(c - 'a' + 'A');
  }
  return out;
}

bool is_blank(const std::string& s) {
  return trim(s).empty();
}

std::size_t utf8_char_count(const std::string& s) {
  std::size_t n = 0;
  for (unsigned char c : s) {
    if ((c & 0xC0) != 0x80) ++n;
  }
  return n;
}

bool is_ascii_text(const std::string& s) {
  for (unsigned char c : s) {
    if (c < 0x21 || c > 0x7E) return false;  // 可见 ASCII，无空白
  }
  return true;
}

std::string escape_like(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for (char c : s) {
    if (c == '\\' || c == '%' || c == '_') out.push_back('\\');
    out.push_back(c);
  }
  return out;
}

std::string db_time_to_api(const std::string& db) {
  if (db.size() != 19 || db[10] != ' ') {
    // 非预期格式时仍尽量给出合法输出，避免把异常数据写进响应后崩溃。
    return db;
  }
  std::string out = db;
  out[10] = 'T';
  out += "+08:00";
  return out;
}

bool is_valid_date(const std::string& s) {
  Ymd ymd;
  return parse_ymd(s, ymd);
}

bool is_valid_month(const std::string& s) {
  if (s.size() != 7 || s[4] != '-') return false;
  for (int i : {0, 1, 2, 3, 5, 6}) {
    if (s[static_cast<std::size_t>(i)] < '0' || s[static_cast<std::size_t>(i)] > '9') return false;
  }
  int y = (s[0] - '0') * 1000 + (s[1] - '0') * 100 + (s[2] - '0') * 10 + (s[3] - '0');
  int m = (s[5] - '0') * 10 + (s[6] - '0');
  return y >= 1900 && y <= 9999 && m >= 1 && m <= 12;
}

bool is_valid_time(const std::string& s) {
  if (s.size() != 8 || s[2] != ':' || s[5] != ':') return false;
  for (int i : {0, 1, 3, 4, 6, 7}) {
    if (s[static_cast<std::size_t>(i)] < '0' || s[static_cast<std::size_t>(i)] > '9') return false;
  }
  int h = (s[0] - '0') * 10 + (s[1] - '0');
  int mi = (s[3] - '0') * 10 + (s[4] - '0');
  int sec = (s[6] - '0') * 10 + (s[7] - '0');
  return h <= 23 && mi <= 59 && sec <= 59;
}

bool is_valid_timestamp(const std::string& s) {
  if (s.size() != 25) return false;
  if (!is_valid_date(s.substr(0, 10))) return false;
  if (s[10] != 'T') return false;
  if (!is_valid_time(s.substr(11, 8))) return false;
  return s.substr(19) == "+08:00";
}

std::optional<std::string> add_days(const std::string& date, int delta) {
  Ymd ymd;
  if (!parse_ymd(date, ymd)) return std::nullopt;
  int z = days_from_civil(ymd.y, static_cast<unsigned>(ymd.m), static_cast<unsigned>(ymd.d));
  return format_date(civil_from_days(z + delta));
}

int weekday_of(const std::string& date) {
  Ymd ymd;
  if (!parse_ymd(date, ymd)) throw std::invalid_argument("invalid date: " + date);
  int z = days_from_civil(ymd.y, static_cast<unsigned>(ymd.m), static_cast<unsigned>(ymd.d));
  int w = (z + 3) % 7;  // 1970-01-01 是周四（周一=0 时即 3）
  return w < 0 ? w + 7 : w;
}

std::string month_start(const std::string& month) {
  return month + "-01";
}

std::string month_end_exclusive(const std::string& month) {
  int y = std::stoi(month.substr(0, 4));
  int m = std::stoi(month.substr(5, 2));
  ++m;
  if (m == 13) {
    m = 1;
    ++y;
  }
  char buf[32];
  std::snprintf(buf, sizeof(buf), "%04d-%02d-01", y, m);
  return std::string(buf);
}

std::vector<std::string> month_dates(const std::string& month) {
  std::vector<std::string> out;
  std::string cur = month_start(month);
  const std::string end = month_end_exclusive(month);
  while (cur < end) {
    out.push_back(cur);
    cur = *add_days(cur, 1);
  }
  return out;
}

int time_to_seconds(const std::string& hhmmss) {
  if (!is_valid_time(hhmmss)) throw std::invalid_argument("invalid time: " + hhmmss);
  int h = (hhmmss[0] - '0') * 10 + (hhmmss[1] - '0');
  int m = (hhmmss[3] - '0') * 10 + (hhmmss[4] - '0');
  int s = (hhmmss[6] - '0') * 10 + (hhmmss[7] - '0');
  return h * 3600 + m * 60 + s;
}

std::string seconds_to_time(int seconds) {
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%02d:%02d:%02d", seconds / 3600, (seconds % 3600) / 60,
                seconds % 60);
  return std::string(buf);
}

int64_t parse_beijing_timestamp(const std::string& s) {
  if (!is_valid_timestamp(s)) throw std::invalid_argument("invalid timestamp: " + s);
  Ymd ymd;
  parse_ymd(s.substr(0, 10), ymd);
  const int64_t days = days_from_civil(ymd.y, static_cast<unsigned>(ymd.m), static_cast<unsigned>(ymd.d));
  const int sod = time_to_seconds(s.substr(11, 8));
  return days * 86400LL + sod - 8LL * 3600LL;
}

std::string format_timestamp(int64_t epoch) {
  const int64_t local = epoch + 8LL * 3600LL;
  int64_t days = local / 86400;
  int64_t rem = local % 86400;
  if (rem < 0) {
    rem += 86400;
    --days;
  }
  Ymd ymd = civil_from_days(static_cast<int>(days));
  char buf[40];
  std::snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d+08:00", ymd.y, ymd.m, ymd.d,
                static_cast<int>(rem / 3600), static_cast<int>((rem % 3600) / 60),
                static_cast<int>(rem % 60));
  return std::string(buf);
}

std::string format_db_datetime(int64_t epoch) {
  const std::string ts = format_timestamp(epoch);
  return ts.substr(0, 10) + " " + ts.substr(11, 8);
}

std::string beijing_date(int64_t epoch) {
  return format_timestamp(epoch).substr(0, 10);
}

int beijing_time_of_day(int64_t epoch) {
  const int64_t local = epoch + 8LL * 3600LL;
  int64_t rem = local % 86400;
  if (rem < 0) rem += 86400;
  return static_cast<int>(rem);
}

void configure_test_clock(const std::string& fixed_now, const std::string& now_file) {
  std::lock_guard<std::mutex> lock(g_clock_mutex);
  g_test_now_fixed = fixed_now;
  g_test_now_file = now_file;
}

int64_t now_epoch() {
  const int64_t over = read_now_override();
  if (over >= 0) return over;
  return std::chrono::duration_cast<std::chrono::seconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

std::vector<unsigned char> random_bytes(std::size_t n) {
  std::vector<unsigned char> out(n);
  if (n == 0) return out;
  if (RAND_bytes(out.data(), static_cast<int>(n)) != 1) {
    throw std::runtime_error("RAND_bytes failed");
  }
  return out;
}

std::string random_hex(std::size_t nbytes) {
  static const char* digits = "0123456789abcdef";
  auto bytes = random_bytes(nbytes);
  std::string out;
  out.reserve(nbytes * 2);
  for (unsigned char b : bytes) {
    out.push_back(digits[b >> 4]);
    out.push_back(digits[b & 0x0F]);
  }
  return out;
}

std::string make_request_id() {
  static std::atomic<uint64_t> counter{0};
  uint64_t n = counter.fetch_add(1) + 1;
  return "req-" + random_hex(6) + "-" + std::to_string(n);
}

bool constant_time_equal(const std::string& a, const std::string& b) {
  if (a.size() != b.size()) return false;
  unsigned char diff = 0;
  for (std::size_t i = 0; i < a.size(); ++i) {
    diff |= static_cast<unsigned char>(a[i] ^ b[i]);
  }
  return diff == 0;
}

bool parse_u64(const std::string& s, uint64_t& out) {
  if (s.empty()) return false;
  uint64_t v = 0;
  for (char c : s) {
    if (c < '0' || c > '9') return false;
    const uint64_t digit = static_cast<uint64_t>(c - '0');
    if (v > (UINT64_MAX - digit) / 10) return false;
    v = v * 10 + digit;
  }
  out = v;
  return true;
}

std::optional<double> percent_rate(uint64_t part, uint64_t base) {
  if (base == 0) return std::nullopt;
  const double raw = static_cast<double>(part) * 100.0 / static_cast<double>(base);
  return std::round(raw * 100.0) / 100.0;
}

}  // namespace att
