#pragma once

#include <string>

namespace att {

// Argon2id（libargon2），返回 PHC 编码串（$argon2id$v=19$m=65536,t=3,p=1$...）。
std::string password_hash(const std::string& password);

// 校验 PHC 编码串；无效编码或口令不匹配均返回 false。
bool password_verify(const std::string& encoded_hash, const std::string& password);

}  // namespace att
