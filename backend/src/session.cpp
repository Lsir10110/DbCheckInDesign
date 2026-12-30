#include "session.hpp"

#include <vector>

#include "util.hpp"

namespace att {
namespace {
constexpr auto kIdleUnit = std::chrono::minutes(1);
}

Session SessionStore::create(uint64_t account_id, bool restricted) {
  Session s;
  s.token = random_hex(32);
  s.csrf = random_hex(32);
  s.account_id = account_id;
  s.restricted = restricted;
  s.last_seen = std::chrono::steady_clock::now();
  {
    std::lock_guard<std::mutex> lock(mutex_);
    sessions_[s.token] = s;
  }
  return s;
}

std::optional<Session> SessionStore::find(const std::string& token, int idle_minutes) {
  if (token.empty()) return std::nullopt;
  std::lock_guard<std::mutex> lock(mutex_);
  auto it = sessions_.find(token);
  if (it == sessions_.end()) return std::nullopt;
  const auto now = std::chrono::steady_clock::now();
  if (now - it->second.last_seen > kIdleUnit * idle_minutes) {
    sessions_.erase(it);
    return std::nullopt;
  }
  it->second.last_seen = now;
  return it->second;
}

void SessionStore::erase(const std::string& token) {
  std::lock_guard<std::mutex> lock(mutex_);
  sessions_.erase(token);
}

void SessionStore::erase_by_account(uint64_t account_id) {
  std::lock_guard<std::mutex> lock(mutex_);
  for (auto it = sessions_.begin(); it != sessions_.end();) {
    if (it->second.account_id == account_id) {
      it = sessions_.erase(it);
    } else {
      ++it;
    }
  }
}

void SessionStore::purge_expired(int idle_minutes) {
  std::lock_guard<std::mutex> lock(mutex_);
  const auto now = std::chrono::steady_clock::now();
  for (auto it = sessions_.begin(); it != sessions_.end();) {
    if (now - it->second.last_seen > kIdleUnit * idle_minutes) {
      it = sessions_.erase(it);
    } else {
      ++it;
    }
  }
}

}  // namespace att
