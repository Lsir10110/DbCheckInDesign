#include "db.hpp"

#include <cstring>
#include <memory>

namespace att {

DbConn::DbConn(const Config& cfg) { connect(cfg); }

DbConn::~DbConn() { close(); }

void DbConn::close() {
  if (mysql_ != nullptr) {
    mysql_close(mysql_);
    mysql_ = nullptr;
  }
}

void DbConn::connect(const Config& cfg) {
  close();
  mysql_ = mysql_init(nullptr);
  if (mysql_ == nullptr) {
    throw DbError(2002, "HY000", "mysql_init failed");
  }
  unsigned int connect_timeout = 5;
  unsigned int read_timeout = 30;
  unsigned int write_timeout = 30;
  mysql_options(mysql_, MYSQL_OPT_CONNECT_TIMEOUT, &connect_timeout);
  mysql_options(mysql_, MYSQL_OPT_READ_TIMEOUT, &read_timeout);
  mysql_options(mysql_, MYSQL_OPT_WRITE_TIMEOUT, &write_timeout);
  mysql_options(mysql_, MYSQL_SET_CHARSET_NAME, "utf8mb4");

  if (mysql_real_connect(mysql_, cfg.db_host.c_str(), cfg.db_user.c_str(),
                         cfg.db_password.c_str(), cfg.db_name.c_str(),
                         static_cast<unsigned int>(cfg.db_port), nullptr, 0) == nullptr) {
    const unsigned int code = mysql_errno(mysql_);
    const std::string state = mysql_sqlstate(mysql_) ? mysql_sqlstate(mysql_) : "";
    const std::string message = mysql_error(mysql_) ? mysql_error(mysql_) : "connect failed";
    close();
    throw DbError(code, state, message);
  }
  if (mysql_set_character_set(mysql_, "utf8mb4") != 0) {
    const unsigned int code = mysql_errno(mysql_);
    const std::string state = mysql_sqlstate(mysql_) ? mysql_sqlstate(mysql_) : "";
    const std::string message = mysql_error(mysql_) ? mysql_error(mysql_) : "set charset failed";
    close();
    throw DbError(code, state, message);
  }
  // 所有业务时间按北京时间字面值读写；写事务统一 READ COMMITTED（只读快照另行设置）。
  exec("SET time_zone = '+08:00'");
  exec("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
}

void DbConn::exec(const std::string& sql) {
  if (mysql_ == nullptr) throw DbError(2006, "HY000", "MySQL server has gone away");
  if (mysql_real_query(mysql_, sql.c_str(), static_cast<unsigned long>(sql.size())) != 0) {
    const unsigned int code = mysql_errno(mysql_);
    const char* state = mysql_sqlstate(mysql_);
    const char* msg = mysql_error(mysql_);
    throw DbError(code, state ? state : "", msg ? msg : "query failed");
  }
  // 清理可能的结果集（SET/START TRANSACTION 等没有结果集）。
  if (mysql_field_count(mysql_) > 0) {
    MYSQL_RES* res = mysql_store_result(mysql_);
    if (res != nullptr) mysql_free_result(res);
  }
}

Statement::Statement(DbConn& db, const std::string& sql) : db_(db) {
  stmt_ = mysql_stmt_init(db_.raw());
  if (stmt_ == nullptr) throw DbError(2008, "HY000", "mysql_stmt_init failed");
  if (mysql_stmt_prepare(stmt_, sql.c_str(), static_cast<unsigned long>(sql.size())) != 0) {
    const unsigned int code = mysql_stmt_errno(stmt_);
    const char* state = mysql_stmt_sqlstate(stmt_);
    const char* msg = mysql_stmt_error(stmt_);
    const std::string err = msg ? msg : "prepare failed";
    mysql_stmt_close(stmt_);
    stmt_ = nullptr;
    throw DbError(code, state ? state : "", err);
  }
  const unsigned long n = mysql_stmt_param_count(stmt_);
  binds_.resize(n);
  bound_.assign(n, false);
  for (auto& b : binds_) std::memset(&b, 0, sizeof(MYSQL_BIND));
}

Statement::~Statement() {
  if (stmt_ != nullptr) mysql_stmt_close(stmt_);
}

void Statement::ensure_bound(int idx) {
  if (idx < 0 || static_cast<std::size_t>(idx) >= binds_.size()) {
    throw std::logic_error("SQL 参数下标越界");
  }
  if (bound_[static_cast<std::size_t>(idx)]) {
    throw std::logic_error("SQL 参数重复绑定");
  }
}

Statement& Statement::str(int idx, const std::string& v) {
  ensure_bound(idx);
  strings_.push_back(v);
  lengths_.push_back(static_cast<unsigned long>(v.size()));
  MYSQL_BIND& b = binds_[static_cast<std::size_t>(idx)];
  b.buffer_type = MYSQL_TYPE_STRING;
  b.buffer = const_cast<char*>(strings_.back().data());
  b.buffer_length = static_cast<unsigned long>(v.size());
  b.length = &lengths_.back();
  bound_[static_cast<std::size_t>(idx)] = true;
  return *this;
}

Statement& Statement::opt_str(int idx, const std::optional<std::string>& v) {
  if (!v.has_value()) return null_param(idx);
  return str(idx, *v);
}

Statement& Statement::i64(int idx, int64_t v) {
  ensure_bound(idx);
  ints_.push_back(v);
  MYSQL_BIND& b = binds_[static_cast<std::size_t>(idx)];
  b.buffer_type = MYSQL_TYPE_LONGLONG;
  b.buffer = &ints_.back();
  b.is_unsigned = 0;
  bound_[static_cast<std::size_t>(idx)] = true;
  return *this;
}

Statement& Statement::opt_i64(int idx, const std::optional<int64_t>& v) {
  if (!v.has_value()) return null_param(idx);
  return i64(idx, *v);
}

Statement& Statement::integer(int idx, int v) {
  ensure_bound(idx);
  int32s_.push_back(v);
  MYSQL_BIND& b = binds_[static_cast<std::size_t>(idx)];
  b.buffer_type = MYSQL_TYPE_LONG;
  b.buffer = &int32s_.back();
  b.is_unsigned = 0;
  bound_[static_cast<std::size_t>(idx)] = true;
  return *this;
}

Statement& Statement::opt_int(int idx, const std::optional<int>& v) {
  if (!v.has_value()) return null_param(idx);
  return integer(idx, *v);
}

Statement& Statement::null_param(int idx) {
  ensure_bound(idx);
  MYSQL_BIND& b = binds_[static_cast<std::size_t>(idx)];
  b.buffer_type = MYSQL_TYPE_NULL;
  bound_[static_cast<std::size_t>(idx)] = true;
  return *this;
}

void Statement::bind_all() {
  for (std::size_t i = 0; i < binds_.size(); ++i) {
    if (!bound_[i]) throw std::logic_error("SQL 参数未全部绑定");
  }
  if (!binds_.empty() &&
      mysql_stmt_bind_param(stmt_, binds_.data()) != 0) {
    throw_stmt_error();
  }
}

void Statement::throw_stmt_error() {
  const unsigned int code = mysql_stmt_errno(stmt_);
  const char* state = mysql_stmt_sqlstate(stmt_);
  const char* msg = mysql_stmt_error(stmt_);
  throw DbError(code, state ? state : "", msg ? msg : "statement error");
}

uint64_t Statement::exec() {
  bind_all();
  if (mysql_stmt_execute(stmt_) != 0) throw_stmt_error();
  last_insert_id_ = static_cast<uint64_t>(mysql_stmt_insert_id(stmt_));
  return static_cast<uint64_t>(mysql_stmt_affected_rows(stmt_));
}

Result Statement::query() {
  bind_all();
  if (mysql_stmt_execute(stmt_) != 0) throw_stmt_error();
  MYSQL_RES* metadata = mysql_stmt_result_metadata(stmt_);
  if (metadata == nullptr) {
    // 没有结果集（例如误用 query 执行写语句）。
    return Result{};
  }
  const unsigned int n = mysql_num_fields(metadata);
  mysql_free_result(metadata);
  if (n == 0) return Result{};

  if (mysql_stmt_store_result(stmt_) != 0) throw_stmt_error();

  constexpr unsigned long kBufSize = 8192;
  std::vector<std::vector<char>> buffers(n, std::vector<char>(kBufSize));
  std::vector<unsigned long> lengths(n, 0);
  std::unique_ptr<bool[]> nulls(new bool[n]());
  std::unique_ptr<bool[]> errors(new bool[n]());
  std::vector<MYSQL_BIND> result_binds(n);
  for (unsigned int i = 0; i < n; ++i) {
    MYSQL_BIND& b = result_binds[i];
    std::memset(&b, 0, sizeof(MYSQL_BIND));
    b.buffer_type = MYSQL_TYPE_STRING;
    b.buffer = buffers[i].data();
    b.buffer_length = kBufSize;
    b.length = &lengths[i];
    b.is_null = &nulls[i];
    b.error = &errors[i];
  }
  if (mysql_stmt_bind_result(stmt_, result_binds.data()) != 0) throw_stmt_error();

  Result out;
  while (true) {
    const int rc = mysql_stmt_fetch(stmt_);
    if (rc == MYSQL_NO_DATA) break;
    if (rc != 0 && rc != MYSQL_DATA_TRUNCATED) throw_stmt_error();
    std::vector<Result::Cell> row(n);
    for (unsigned int i = 0; i < n; ++i) {
      if (errors[i] || lengths[i] > kBufSize) {
        throw DbError(0, "HY000", "查询结果列超过缓冲区长度");
      }
      if (nulls[i]) {
        row[i] = std::nullopt;
      } else {
        row[i] = std::string(buffers[i].data(), lengths[i]);
      }
    }
    out.rows.push_back(std::move(row));
  }
  mysql_stmt_free_result(stmt_);
  return out;
}

Transaction::Transaction(DbConn& db, bool snapshot_read_only) : db_(db) {
  if (snapshot_read_only) {
    db_.exec("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    db_.exec("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
  } else {
    db_.exec("START TRANSACTION");
  }
  active_ = true;
}

Transaction::~Transaction() {
  if (active_) {
    try {
      db_.exec("ROLLBACK");
    } catch (...) {
    }
  }
}

void Transaction::commit() {
  if (!active_) return;
  db_.exec("COMMIT");
  active_ = false;
}

void Transaction::rollback() {
  if (!active_) return;
  db_.exec("ROLLBACK");
  active_ = false;
}

}  // namespace att
