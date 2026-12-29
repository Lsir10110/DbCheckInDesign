#include "config.hpp"

#include <cstdlib>
#include <iostream>
#include <stdexcept>

#include "util.hpp"

namespace att {
namespace {

std::string env_or(const char* name, const std::string& fallback) {
  const char* v = std::getenv(name);
  if (v == nullptr) return fallback;
  return std::string(v);
}

int env_int_or(const char* name, int fallback) {
  const char* v = std::getenv(name);
  if (v == nullptr || *v == '\0') return fallback;
  try {
    std::size_t pos = 0;
    std::string s(v);
    int n = std::stoi(s, &pos);
    if (pos != s.size()) throw std::invalid_argument("trailing");
    return n;
  } catch (const std::exception&) {
    throw std::runtime_error(std::string("环境变量 ") + name + " 必须是整数");
  }
}

}  // namespace

Config load_config_from_env() {
  Config c;
  c.bind_addr = env_or("ATTENDANCE_BIND", "127.0.0.1");
  c.port = env_int_or("ATTENDANCE_PORT", 8080);
  c.db_host = env_or("ATTENDANCE_DB_HOST", "127.0.0.1");
  c.db_port = env_int_or("ATTENDANCE_DB_PORT", 3306);
  c.db_name = env_or("ATTENDANCE_DB_NAME", "attendance");
  c.db_user = env_or("ATTENDANCE_DB_USER", "att_app");
  c.db_password = env_or("ATTENDANCE_DB_PASSWORD", "");
  c.web_root = env_or("ATTENDANCE_WEB_ROOT", "web/dist");
  c.holiday_dir = env_or("ATTENDANCE_HOLIDAY_DIR", "data/holidays");
  c.env = env_or("ATTENDANCE_ENV", "prod");
  c.cookie_secure = env_or("ATTENDANCE_COOKIE_SECURE", "0") == "1";
  c.session_idle_minutes = env_int_or("ATTENDANCE_SESSION_IDLE_MINUTES", 30);
  c.test_now = env_or("ATTENDANCE_TEST_NOW", "");
  c.test_now_file = env_or("ATTENDANCE_TEST_NOW_FILE", "");

  if (c.port <= 0 || c.port > 65535) throw std::runtime_error("ATTENDANCE_PORT 超出范围");
  if (c.db_port <= 0 || c.db_port > 65535) throw std::runtime_error("ATTENDANCE_DB_PORT 超出范围");
  if (c.session_idle_minutes < 1) throw std::runtime_error("ATTENDANCE_SESSION_IDLE_MINUTES 必须 >= 1");
  if (c.env != "prod" && c.env != "test") {
    throw std::runtime_error("ATTENDANCE_ENV 只能是 prod 或 test");
  }
  if (c.cookie_secure && c.env != "test") {
    // HTTPS 部署时设置，仅作记录提示。
  }
  if (c.env == "test") {
    if (!c.test_now.empty() && !is_valid_timestamp(c.test_now)) {
      throw std::runtime_error("ATTENDANCE_TEST_NOW 必须形如 2026-06-13T10:00:00+08:00");
    }
    if (!c.test_now_file.empty() && !c.test_now.empty()) {
      std::cerr << "[warn] ATTENDANCE_TEST_NOW_FILE 已设置，将优先于 ATTENDANCE_TEST_NOW 生效\n";
    }
  } else if (!c.test_now.empty() || !c.test_now_file.empty()) {
    std::cerr << "[warn] 非 test 环境忽略 ATTENDANCE_TEST_NOW(_FILE)，使用系统时钟\n";
    c.test_now.clear();
    c.test_now_file.clear();
  }
  return c;
}

}  // namespace att
