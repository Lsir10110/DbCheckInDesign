#include "api.hpp"

#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>

#include "errors.hpp"
#include "util.hpp"

namespace att {
namespace {

namespace fs = std::filesystem;

std::string mime_for(const std::string& ext_raw) {
  std::string ext = lower_ascii(ext_raw);
  if (ext == ".html" || ext == ".htm") return "text/html; charset=utf-8";
  if (ext == ".js" || ext == ".mjs") return "text/javascript; charset=utf-8";
  if (ext == ".css") return "text/css; charset=utf-8";
  if (ext == ".json" || ext == ".map") return "application/json; charset=utf-8";
  if (ext == ".svg") return "image/svg+xml";
  if (ext == ".png") return "image/png";
  if (ext == ".jpg" || ext == ".jpeg") return "image/jpeg";
  if (ext == ".gif") return "image/gif";
  if (ext == ".webp") return "image/webp";
  if (ext == ".ico") return "image/x-icon";
  if (ext == ".woff") return "font/woff";
  if (ext == ".woff2") return "font/woff2";
  if (ext == ".ttf") return "font/ttf";
  if (ext == ".otf") return "font/otf";
  if (ext == ".eot") return "application/vnd.ms-fontobject";
  if (ext == ".txt") return "text/plain; charset=utf-8";
  if (ext == ".xml") return "application/xml";
  if (ext == ".wasm") return "application/wasm";
  return "application/octet-stream";
}

void set_security_headers(httplib::Response& res) {
  res.set_header("X-Content-Type-Options", "nosniff");
  res.set_header("Referrer-Policy", "same-origin");
  res.set_header("X-Frame-Options", "DENY");
}

void send_api_not_found(httplib::Response& res) {
  const std::string request_id = make_request_id();
  Json body;
  body["code"] = "NOT_FOUND";
  body["message"] = "接口不存在";
  body["request_id"] = request_id;
  res.status = 404;
  res.set_header("X-Request-Id", request_id);
  set_security_headers(res);
  res.set_content(body.dump(), "application/json; charset=utf-8");
}

void serve_static(const Config& cfg, const httplib::Request& req, httplib::Response& res) {
  const std::string path = req.path;
  if (path.rfind("/api/", 0) == 0) {
    send_api_not_found(res);
    return;
  }
  set_security_headers(res);
  if (path.find("..") != std::string::npos) {
    res.status = 404;
    res.set_content("Not Found", "text/plain; charset=utf-8");
    return;
  }

  std::error_code ec;
  const fs::path root = fs::absolute(cfg.web_root, ec).lexically_normal();
  fs::path rel = path;
  if (!rel.empty() && rel.string().front() == '/') rel = rel.relative_path();
  const fs::path candidate = (root / rel).lexically_normal();
  const std::string root_s = root.string();
  const std::string cand_s = candidate.string();
  const bool inside =
      cand_s == root_s || cand_s.rfind(root_s + fs::path::preferred_separator, 0) == 0;
  if (!inside) {
    res.status = 404;
    res.set_content("Not Found", "text/plain; charset=utf-8");
    return;
  }

  fs::path file = candidate;
  bool is_file = fs::is_regular_file(file, ec);
  if (!is_file) {
    // SPA 回退：无扩展名的前端路由交给 index.html；带扩展名的缺失资源仍 404。
    const bool route_like =
        path == "/" || candidate.filename().string().find('.') == std::string::npos;
    if (route_like) {
      file = root / "index.html";
      is_file = fs::is_regular_file(file, ec);
    }
  }
  if (!is_file) {
    res.status = 404;
    res.set_content("Not Found", "text/plain; charset=utf-8");
    return;
  }

  std::ifstream in(file, std::ios::binary);
  if (!in) {
    res.status = 500;
    res.set_content("Failed to read file", "text/plain; charset=utf-8");
    return;
  }
  std::string content((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  res.status = 200;
  res.set_header("Cache-Control",
                 file.filename() == "index.html" ? "no-store" : "no-cache");
  res.set_content(content, mime_for(file.extension().string()));
}

}  // namespace

void Api::register_routes(httplib::Server& svr) {
  // 只用 SO_REUSEADDR；关闭 cpp-httplib 默认的 SO_REUSEPORT，避免多个实例共用端口时
  // 请求被内核随机分发到不同进程（会话存于进程内，会造成随机 401）。
  svr.set_socket_options([](socket_t sock) {
    int yes = 1;
    setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const void*>(&yes), sizeof(yes));
  });
  svr.set_payload_max_length(256 * 1024);
  svr.set_read_timeout(15, 0);
  svr.set_write_timeout(15, 0);
  svr.set_logger([](const httplib::Request& req, const httplib::Response& res) {
    // 访问日志只记录方法、路径与状态码；不记录请求体、Cookie、令牌或查询串。
    std::cerr << "[access] " << req.method << " " << req.path << " -> " << res.status << "\n";
  });

  // ---- /api/v1 路由（具体路由必须先于兜底路由注册） ----
  svr.Post("/api/v1/session", [this](const auto& req, auto& res) { handle_session_post(req, res); });
  svr.Get("/api/v1/session", [this](const auto& req, auto& res) { handle_session_get(req, res); });
  svr.Delete("/api/v1/session", [this](const auto& req, auto& res) { handle_session_delete(req, res); });
  svr.Post("/api/v1/session/password",
           [this](const auto& req, auto& res) { handle_session_password(req, res); });

  svr.Get("/api/v1/departments", [this](const auto& req, auto& res) { handle_departments_get(req, res); });
  svr.Post("/api/v1/departments", [this](const auto& req, auto& res) { handle_departments_post(req, res); });

  svr.Get("/api/v1/employees", [this](const auto& req, auto& res) { handle_employees_get(req, res); });
  svr.Post("/api/v1/employees", [this](const auto& req, auto& res) { handle_employees_post(req, res); });
  svr.Patch(R"(/api/v1/employees/([0-9]+))",
            [this](const auto& req, auto& res) { handle_employee_patch(req, res); });
  svr.Post(R"(/api/v1/employees/([^/]+)/password-reset)",
           [this](const auto& req, auto& res) { handle_employee_password_reset(req, res); });

  svr.Get("/api/v1/calendar", [this](const auto& req, auto& res) { handle_calendar_get(req, res); });
  svr.Post("/api/v1/calendar/init",
           [this](const auto& req, auto& res) { handle_calendar_init(req, res); });
  svr.Patch(R"(/api/v1/calendar/(\d{4}-\d{2}-\d{2}))",
            [this](const auto& req, auto& res) { handle_calendar_patch(req, res); });

  svr.Post("/api/v1/punches", [this](const auto& req, auto& res) { handle_punch_post(req, res); });

  svr.Get("/api/v1/attendance/month",
          [this](const auto& req, auto& res) { handle_attendance_month(req, res); });
  svr.Get("/api/v1/attendance/day",
          [this](const auto& req, auto& res) { handle_attendance_day(req, res); });
  svr.Get("/api/v1/reports/monthly",
          [this](const auto& req, auto& res) { handle_report_monthly(req, res); });
  svr.Get("/api/v1/reports/monthly/export",
          [this](const auto& req, auto& res) { handle_report_export(req, res); });

  svr.Get("/api/v1/dashboard/summary",
          [this](const auto& req, auto& res) { handle_dashboard_summary(req, res); });
  svr.Get("/api/v1/dashboard/trend",
          [this](const auto& req, auto& res) { handle_dashboard_trend(req, res); });
  svr.Get("/api/v1/dashboard/abnormal",
          [this](const auto& req, auto& res) { handle_dashboard_abnormal(req, res); });

  svr.Get("/api/v1/overtime-requests",
          [this](const auto& req, auto& res) { handle_overtime_requests_get(req, res); });
  svr.Post("/api/v1/overtime-requests",
           [this](const auto& req, auto& res) { handle_overtime_requests_post(req, res); });
  svr.Post(R"(/api/v1/overtime-requests/([0-9]+)/cancel)",
           [this](const auto& req, auto& res) { handle_overtime_cancel(req, res); });
  svr.Post(R"(/api/v1/overtime-requests/([0-9]+)/review)",
           [this](const auto& req, auto& res) { handle_overtime_review(req, res); });

  svr.Post("/api/v1/requests", [this](const auto& req, auto& res) { handle_requests_post(req, res); });
  svr.Get("/api/v1/requests", [this](const auto& req, auto& res) { handle_requests_get(req, res); });
  svr.Post(R"(/api/v1/requests/([0-9]+)/cancel)",
           [this](const auto& req, auto& res) { handle_request_cancel(req, res); });
  svr.Post(R"(/api/v1/requests/([0-9]+)/review)",
           [this](const auto& req, auto& res) { handle_request_review(req, res); });

  // 未匹配的 API 路径统一返回 JSON 404（GET 由静态兜底处理）。
  auto not_found_api = [](const httplib::Request&, httplib::Response& res) {
    send_api_not_found(res);
  };
  svr.Post(R"(/api/.*)", not_found_api);
  svr.Patch(R"(/api/.*)", not_found_api);
  svr.Delete(R"(/api/.*)", not_found_api);
  svr.Put(R"(/api/.*)", not_found_api);

  // 静态资源与 SPA 回退（最后注册，避免吞掉 API 路由）。
  svr.Get(R"(/.*)", [this](const httplib::Request& req, httplib::Response& res) {
    try {
      serve_static(cfg_, req, res);
    } catch (const std::exception& e) {
      std::cerr << "[static] error: " << e.what() << "\n";
      res.status = 500;
      res.set_content("Internal Server Error", "text/plain; charset=utf-8");
    }
  });
}

}  // namespace att
