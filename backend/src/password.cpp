#include "password.hpp"

#include <argon2.h>

#include <stdexcept>
#include <vector>

#include "util.hpp"

namespace att {

std::string password_hash(const std::string& password) {
  const std::vector<unsigned char> salt = random_bytes(16);
  char encoded[256];
  // m=65536 KiB (64 MiB), t=3, p=1, 32 字节输出。
  const int rc = argon2id_hash_encoded(3, 65536, 1,
                                       password.data(), password.size(),
                                       salt.data(), salt.size(),
                                       32, encoded, sizeof(encoded));
  if (rc != ARGON2_OK) {
    throw std::runtime_error(std::string("argon2id_hash_encoded 失败: ") +
                             argon2_error_message(rc));
  }
  return std::string(encoded);
}

bool password_verify(const std::string& encoded_hash, const std::string& password) {
  if (encoded_hash.empty()) return false;
  try {
    const int rc = argon2id_verify(encoded_hash.c_str(), password.data(), password.size());
    return rc == ARGON2_OK;
  } catch (...) {
    return false;
  }
}

}  // namespace att
