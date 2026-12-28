#pragma once

#include <mysql/mysql.h>

#include <cstdint>
#include <deque>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "config.hpp"

namespace att {

struct DbError : public std::runtime_error {
  unsigned int code = 0;
  std::string sqlstate;

  DbError(unsigned int code_, std::string state, const std::string& message)
      : std::runtime_error(message), code(code_), sqlstate(std::move(state)) {}
};

// 查询结果：所有列按字符串读取（内部再做类型转换），NULL 为 std::nullopt。
class Result {
 public:
  using Cell = std::optional<std::string>;
  std::vector<std::vector<Cell>> rows;

  std::size_t size() const { return rows.size(); }
  bool empty() const { return rows.empty(); }
};

// 每个请求独立连接；析构时关闭连接（sql/连接不跨线程共享）。
class DbConn {
 public:
  explicit DbConn(const Config& cfg);
  ~DbConn();
  DbConn(const DbConn&) = delete;
  DbConn& operator=(const DbConn&) = delete;

  void connect(const Config& cfg);
  void close();
  void exec(const std::string& sql);
  MYSQL* raw() const { return mysql_; }

 private:
  MYSQL* mysql_ = nullptr;
};

class Statement {
 public:
  Statement(DbConn& db, const std::string& sql);
  ~Statement();
  Statement(const Statement&) = delete;
  Statement& operator=(const Statement&) = delete;

  // 参数下标从 0 开始。
  Statement& str(int idx, const std::string& v);
  Statement& opt_str(int idx, const std::optional<std::string>& v);
  Statement& i64(int idx, int64_t v);
  Statement& opt_i64(int idx, const std::optional<int64_t>& v);
  Statement& integer(int idx, int v);
  Statement& opt_int(int idx, const std::optional<int>& v);
  Statement& null_param(int idx);

  // 用于 INSERT/UPDATE/DELETE；返回影响行数。
  uint64_t exec();
  uint64_t insert_id() const { return last_insert_id_; }
  // 用于 SELECT；返回全部结果行。
  Result query();

 private:
  DbConn& db_;
  MYSQL_STMT* stmt_ = nullptr;
  std::vector<MYSQL_BIND> binds_;
  std::vector<bool> bound_;
  std::deque<std::string> strings_;
  std::deque<unsigned long> lengths_;
  std::deque<int64_t> ints_;
  std::deque<int> int32s_;
  uint64_t last_insert_id_ = 0;

  void ensure_bound(int idx);
  void bind_all();
  [[noreturn]] void throw_stmt_error();
};

class Transaction {
 public:
  // snapshot_read_only=true：REPEATABLE READ 一致性快照只读事务（用于月报/月历/日详情）。
  explicit Transaction(DbConn& db, bool snapshot_read_only = false);
  ~Transaction();
  Transaction(const Transaction&) = delete;
  Transaction& operator=(const Transaction&) = delete;

  void commit();
  void rollback();

 private:
  DbConn& db_;
  bool active_ = false;
};

}  // namespace att
