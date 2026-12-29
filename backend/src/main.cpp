#include <exception>
#include <filesystem>
#include <iostream>
#include <string>

#include "api.hpp"
#include "config.hpp"
#include "db.hpp"
#include "util.hpp"

int main() {
  try {
    att::Config cfg = att::load_config_from_env();
    if (cfg.test_mode()) {
      att::configure_test_clock(cfg.test_now, cfg.test_now_file);
      std::cerr << "[startup] 测试环境：已启用测试时钟"
                << (cfg.test_now_file.empty() ? "（ATTENDANCE_TEST_NOW）" : "（ATTENDANCE_TEST_NOW_FILE）")
                << "\n";
    }

    // 启动时探测一次数据库；不可用也继续启动，让 API 返回 503 而不是进程直接退出。
    try {
      att::DbConn probe(cfg);
    } catch (const std::exception& e) {
      std::cerr << "[startup] 警告：数据库连接失败：" << e.what() << "\n";
    }

    {
      std::error_code ec;
      if (!std::filesystem::is_directory(cfg.holiday_dir, ec)) {
        std::cerr << "[startup] 警告：节假日数据目录不存在：" << cfg.holiday_dir
                  << "（日历初始化将按周末规则回退）\n";
      }
    }

    att::Api api(cfg);
    httplib::Server svr;
    api.register_routes(svr);

    std::cerr << "[startup] 职工考勤后端 " << cfg.bind_addr << ":" << cfg.port
              << " env=" << cfg.env << " db=" << cfg.db_host << ":" << cfg.db_port << "/"
              << cfg.db_name << " web_root=" << cfg.web_root
              << " holiday_dir=" << cfg.holiday_dir << "\n";

    if (!svr.bind_to_port(cfg.bind_addr, cfg.port)) {
      std::cerr << "[startup] 无法监听 " << cfg.bind_addr << ":" << cfg.port << "\n";
      return 1;
    }
    svr.listen_after_bind();
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "[fatal] " << e.what() << "\n";
    return 1;
  }
}
