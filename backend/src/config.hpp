#pragma once

#include <string>

namespace att {

struct Config {
  std::string bind_addr = "127.0.0.1";
  int port = 8080;

  std::string db_host = "127.0.0.1";
  int db_port = 3306;
  std::string db_name = "attendance";
  std::string db_user = "att_app";
  std::string db_password;

  std::string web_root = "web/dist";
  std::string holiday_dir = "data/holidays";
  std::string env = "prod";
  bool cookie_secure = false;
  int session_idle_minutes = 30;

  // 仅 env == "test" 时生效：固定测试时钟（+08:00）或每次请求读取的时间文件。
  std::string test_now;
  std::string test_now_file;

  bool test_mode() const { return env == "test"; }
};

Config load_config_from_env();

}  // namespace att
