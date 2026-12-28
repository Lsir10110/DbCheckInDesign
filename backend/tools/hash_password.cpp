// hash_password — 生成 account.password_hash 可用的 Argon2id 编码串。
// 用法：build/hash_password '<password>' 或从标准输入读取一行（避免口令进入 shell 历史）。
#include <exception>
#include <iostream>
#include <string>

#include "password.hpp"

int main(int argc, char** argv) {
  try {
    std::string password;
    if (argc == 2) {
      password = argv[1];
    } else if (argc == 1) {
      if (!std::getline(std::cin, password)) {
        std::cerr << "无法从标准输入读取口令\n";
        return 2;
      }
      if (!password.empty() && password.back() == '\r') password.pop_back();
    } else {
      std::cerr << "用法: hash_password [password]  （不传参数时从标准输入读取一行）\n";
      return 2;
    }
    if (password.empty()) {
      std::cerr << "口令不能为空\n";
      return 2;
    }
    std::cout << att::password_hash(password) << "\n";
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "hash_password 失败: " << e.what() << "\n";
    return 1;
  }
}
