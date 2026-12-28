#pragma once

#include <chrono>
#include <cstdint>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>

namespace att {

struct Session {
  std::string token;
  std::string csrf;
  uint64_t account_id = 0;
  std::chrono::steady_clock::time_point last_seen;
};

// 进程内会话存储：服务重启后需要重新登录（docs/03）。
class SessionStore {
 public:
  Session create(uint64_t account_id);
  std::optional<Session> find(const std::string& token, int idle_minutes);
  void erase(const std::string& token);
  void erase_by_account(uint64_t account_id);
  void purge_expired(int idle_minutes);

 private:
  std::mutex mutex_;
  std::unordered_map<std::string, Session> sessions_;
};

}  // namespace att
