#include "api.hpp"

#include <algorithm>
#include <iostream>
#include <set>
#include <vector>

#include "errors.hpp"
#include "password.hpp"
#include "util.hpp"

namespace att {
namespace {

std::string join_strings(const std::vector<std::string>& items, const std::string& sep) {
  std::string out;
  for (std::size_t i = 0; i < items.size(); ++i) {
    if (i > 0) out += sep;
    out += items[i];
  }
  return out;
}

std::string build_session_cookie(const std::string& token, bool secure, bool clear,
                                 int max_age_seconds) {
  std::string cookie = "attendance_session=" + (clear ? "" : token);
  cookie += "; Path=/; HttpOnly; SameSite=Lax";
  if (clear) cookie += "; Max-Age=0";
  if (!clear && max_age_seconds > 0) cookie += "; Max-Age=" + std::to_string(max_age_seconds);
  if (secure) cookie += "; Secure";
  return cookie;
}

void validate_new_password(const std::string& value, const std::string& old_password) {
  const std::size_t chars = utf8_char_count(value);
  if (chars < 10 || chars > 64) {
    throw invalid_field("new_password", "新密码长度必须为 10 到 64 个字符");
  }
  if (trim(value).empty()) {
    throw invalid_field("new_password", "新密码不能全部为空白");
  }
  if (value == old_password) {
    throw invalid_field("new_password", "新密码不得与原密码相同");
  }
}

std::size_t unbiased_index(std::size_t n) {
  // 用 unsigned int 保存上界：256 能被 n 整除时 limit=256，不能压成 unsigned char（会变 0）。
  const unsigned int limit = 256u - (256u % static_cast<unsigned int>(n));
  while (true) {
    const unsigned int b = random_bytes(1)[0];
    if (b < limit) return static_cast<std::size_t>(b) % n;
  }
}

std::string generate_temporary_password() {
  static const std::string kUpper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  static const std::string kLower = "abcdefghijklmnopqrstuvwxyz";
  static const std::string kDigit = "0123456789";
  const std::string all = kUpper + kLower + kDigit;
  auto pick = [](const std::string& set) {
    return set[unbiased_index(set.size())];
  };
  std::string out;
  out.reserve(12);
  out.push_back(pick(kUpper));
  out.push_back(pick(kLower));
  out.push_back(pick(kDigit));
  for (int i = 0; i < 9; ++i) out.push_back(pick(all));
  for (std::size_t i = out.size() - 1; i > 0; --i) {
    const std::size_t j = unbiased_index(i + 1);
    std::swap(out[i], out[j]);
  }
  return out;
}

}  // namespace

// ---------- 会话 ----------

void Api::handle_session_post(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body = parse_json_object(req, {"username", "password"});
    const std::string username_raw = require_string(body, "username");
    const std::string password = require_string(body, "password");
    const std::string username = lower_ascii(trim(username_raw));
    const int64_t as_of = now_epoch();

    DbConn db(cfg_);
    bool found = false;
    bool ok = false;
    uint64_t account_id = 0;
    bool enabled = false;
    bool must_change = false;
    {
      Transaction tx(db);
      if (!username.empty() && username.size() <= 48 && !password.empty() &&
          password.size() <= 1024) {
        Statement st(db,
                     "SELECT id, password_hash, enabled, must_change_password, "
                     "       temp_password_used "
                     "FROM account WHERE username = ? FOR UPDATE");
        st.str(0, username);
        Result r = st.query();
        if (!r.empty()) {
          found = true;
          const std::string id_str = r.rows[0][0].value_or("");
          const std::string hash = r.rows[0][1].value_or("");
          enabled = r.rows[0][2].value_or("0") == "1";
          must_change = r.rows[0][3].value_or("0") == "1";
          const bool temp_used = r.rows[0][4].value_or("0") == "1";
          ok = parse_u64(id_str, account_id) && password_verify(hash, password);
          if (ok) {
            // 方案 A：临时密码只能成功登录一次；已消耗后再登录一律按凭证错误处理。
            if (must_change && temp_used) ok = false;
          }
        }
      }
      if (!found) {
        // 对未知账号做一次等价耗时校验，避免通过响应时间区分账号是否存在。
        const std::string dummy_input = password.size() <= 1024 ? password : std::string();
        (void)password_verify(dummy_hash_, dummy_input);
      }
      if (!found || !ok || !enabled) {
        throw ApiError(401, "INVALID_CREDENTIALS", "用户名或密码错误");
      }
      if (must_change) {
        Statement up(db, "UPDATE account SET temp_password_used = 1 WHERE id = ?");
        up.i64(0, static_cast<int64_t>(account_id)).exec();
      }
      tx.commit();
    }
    Session session = sessions_.create(account_id, must_change);
    SessionUser user = load_session_user(db, account_id);
    const Json data = session_user_json(user, session.csrf);
    res.set_header("Set-Cookie",
                   build_session_cookie(session.token, cfg_.cookie_secure, false, 0));
    send_json(res, 200, data, format_timestamp(as_of));
  });
}

void Api::handle_session_get(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false, true);
    send_json(res, 200, session_user_json(auth.user, auth.session.csrf), format_timestamp(as_of));
  });
}

void Api::handle_session_delete(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    parse_optional_empty_body(req);
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true, true);
    sessions_.erase(auth.session.token);
    res.set_header("Set-Cookie",
                   build_session_cookie("", cfg_.cookie_secure, true, 0));
    send_json(res, 200, Json(nullptr), format_timestamp(as_of));
  });
}

void Api::handle_session_password(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true, true);
    const Json body = parse_json_object(req, {"old_password", "new_password"});
    const std::string old_password = require_string(body, "old_password");
    const std::string new_password = require_string(body, "new_password");
    const int64_t as_of = now_epoch();

    {
      Transaction tx(db);
      {
        Statement st(db, "SELECT password_hash FROM account WHERE id = ? FOR UPDATE");
        st.i64(0, static_cast<int64_t>(auth.user.account_id));
        Result r = st.query();
        if (r.empty()) throw session_expired();
        const std::string current_hash = r.rows[0][0].value_or("");
        if (!password_verify(current_hash, old_password)) {
          throw invalid_old_password();
        }
        validate_new_password(new_password, old_password);
        const std::string new_hash = password_hash(new_password);
        Statement up(db,
                     "UPDATE account SET password_hash = ?, must_change_password = 0, "
                     "       temp_password_used = 0 WHERE id = ?");
        up.str(0, new_hash).i64(1, static_cast<int64_t>(auth.user.account_id)).exec();
      }
      tx.commit();
    }
    sessions_.erase_by_account(auth.user.account_id);
    res.set_header("Set-Cookie", build_session_cookie("", cfg_.cookie_secure, true, 0));
    send_json(res, 200, Json(nullptr), format_timestamp(as_of));
  });
}

// ---------- 部门 ----------

void Api::handle_departments_get(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);
    require_admin(auth);
    Statement st(db, "SELECT id, name FROM department ORDER BY id");
    Result r = st.query();
    Json items = Json::array();
    for (const auto& row : r.rows) {
      items.push_back(Json{{"id", row[0].value_or("")}, {"name", row[1].value_or("")}});
    }
    send_json(res, 200, items, format_timestamp(as_of));
  });
}

void Api::handle_departments_post(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body = parse_json_object(req, {"name"});
    const std::string name = require_text(body, "name", 64, "部门名称");
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_admin(auth);

    Transaction tx(db);
    lock_actor(db, auth);
    const int64_t as_of = now_epoch();
    try {
      {
        Statement check(db, "SELECT id FROM department WHERE name = ?");
        check.str(0, name);
        if (!check.query().empty()) {
          throw ApiError(409, "DUPLICATE_DEPARTMENT", "部门名称已存在", "name");
        }
      }
      Statement ins(db, "INSERT INTO department (name) VALUES (?)");
      ins.str(0, name).exec();
      const uint64_t id = ins.insert_id();
      tx.commit();
      send_json(res, 201, Json{{"id", std::to_string(id)}, {"name", name}},
                format_timestamp(as_of));
    } catch (const DbError& e) {
      if (is_duplicate_key(e)) {
        throw ApiError(409, "DUPLICATE_DEPARTMENT", "部门名称已存在", "name");
      }
      throw;
    }
  });
}

// ---------- 职工 ----------

void Api::handle_employees_get(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const int64_t as_of = now_epoch();
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, false);
    require_admin(auth);

    const auto q = parse_query_params(req, {"department_id", "keyword", "page", "size"});
    std::optional<uint64_t> dept;
    if (auto v = query_optional(q, "department_id")) dept = parse_id_value(*v, "department_id");
    std::string kw;
    if (auto v = query_optional(q, "keyword")) {
      kw = trim(*v);
      if (utf8_char_count(kw) > 64) {
        throw invalid_field("keyword", "keyword 长度不能超过 64 个字符");
      }
    }
    const Pagination pg = parse_pagination(q);

    std::string where = " WHERE 1=1";
    if (dept) where += " AND e.department_id = ?";
    const std::string pattern = "%" + escape_like(kw) + "%";
    const std::string lower_pattern = "%" + lower_ascii(escape_like(kw)) + "%";
    if (!kw.empty()) {
      where += " AND (LOWER(e.employee_no) LIKE ? OR e.name LIKE ? OR LOWER(a.username) LIKE ?)";
    }
    const std::string from =
        " FROM employee e "
        " JOIN department d ON d.id = e.department_id "
        " LEFT JOIN account a ON a.employee_id = e.id AND a.role = 'EMPLOYEE'" +
        where;

    auto bind_filters = [&](Statement& s) -> int {
      int idx = 0;
      if (dept) s.i64(idx++, static_cast<int64_t>(*dept));
      if (!kw.empty()) {
        s.str(idx++, lower_pattern);
        s.str(idx++, pattern);
        s.str(idx++, lower_pattern);
      }
      return idx;
    };

    uint64_t total = 0;
    {
      Statement cs(db, "SELECT COUNT(*)" + from);
      bind_filters(cs);
      Result r = cs.query();
      if (r.empty() || !parse_u64(r.rows[0][0].value_or(""), total)) {
        throw data_inconsistent("无法读取职工总数");
      }
    }

    Json items = Json::array();
    {
      Statement st(db,
                   "SELECT e.id, e.employee_no, e.name, e.department_id, d.name, e.hire_date, "
                   "       e.last_work_date, a.username, a.enabled" +
                       from + " ORDER BY e.id ASC LIMIT ? OFFSET ?");
      int idx = bind_filters(st);
      st.integer(idx++, pg.size);
      st.integer(idx++, pg.offset());
      Result r = st.query();
      for (const auto& row : r.rows) {
        RosterRow rr;
        rr.id = parse_id_value(row[0].value_or(""), "id");
        rr.employee_no = row[1].value_or("");
        rr.name = row[2].value_or("");
        rr.department_id = parse_id_value(row[3].value_or(""), "department_id");
        rr.department_name = row[4].value_or("");
        rr.hire_date = row[5].value_or("");
        if (row[6].has_value()) rr.last_work_date = *row[6];
        rr.username = row[7].value_or("");
        rr.enabled = row[8].has_value() && *row[8] == "1";
        items.push_back(Json(rr));
      }
    }
    send_json(res, 200,
              Json{{"items", items},
                   {"total", total},
                   {"page", pg.page},
                   {"size", pg.size}},
              format_timestamp(as_of));
  });
}

void Api::handle_employees_post(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const Json body = parse_json_object(
        req, {"employee_no", "name", "department_id", "hire_date", "username", "password"});

    std::string employee_no =
        upper_ascii(normalize_required(require_string(body, "employee_no"), "employee_no", 20,
                                       true));
    const std::string name = require_text(body, "name", 64, "姓名");
    const uint64_t department_id = require_id_field(body, "department_id");
    const std::string hire_date = trim(require_string(body, "hire_date"));
    if (!is_valid_date(hire_date)) {
      throw invalid_field("hire_date", "hire_date 必须为 YYYY-MM-DD");
    }
    std::string username =
        lower_ascii(normalize_required(require_string(body, "username"), "username", 48, true));
    const std::string password = validate_password(require_string(body, "password"));

    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_admin(auth);

    // 口令哈希在事务外计算，避免持锁等待 Argon2id；先鉴权再计算，避免未登录请求消耗哈希算力。
    const std::string hash = password_hash(password);

    Transaction tx(db);
    lock_actor(db, auth);
    const int64_t as_of = now_epoch();
    try {
      {
        Statement dq(db, "SELECT id FROM department WHERE id = ?");
        dq.i64(0, static_cast<int64_t>(department_id));
        if (dq.query().empty()) {
          throw invalid_field("department_id", "部门不存在");
        }
      }
      {
        Statement eq(db, "SELECT id FROM employee WHERE employee_no = ?");
        eq.str(0, employee_no);
        if (!eq.query().empty()) {
          throw ApiError(409, "DUPLICATE_EMPLOYEE_NO", "工号已存在", "employee_no");
        }
      }
      {
        Statement uq(db, "SELECT id FROM account WHERE username = ?");
        uq.str(0, username);
        if (!uq.query().empty()) {
          throw ApiError(409, "DUPLICATE_USERNAME", "用户名已存在", "username");
        }
      }

      uint64_t employee_id = 0;
      {
        Statement ins(db,
                      "INSERT INTO employee (employee_no, name, department_id, hire_date, "
                      "last_work_date) VALUES (?, ?, ?, ?, NULL)");
        ins.str(0, employee_no).str(1, name).i64(2, static_cast<int64_t>(department_id)).str(3, hire_date);
        ins.exec();
        employee_id = ins.insert_id();
      }
      {
        Statement ins(db,
                      "INSERT INTO account (username, password_hash, role, employee_id, enabled) "
                      "VALUES (?, ?, 'EMPLOYEE', ?, 1)");
        ins.str(0, username).str(1, hash).i64(2, static_cast<int64_t>(employee_id));
        ins.exec();
      }
      tx.commit();
      send_json(res, 201, Json{{"id", std::to_string(employee_id)}}, format_timestamp(as_of));
    } catch (const DbError& e) {
      if (is_duplicate_key(e)) {
        const std::string msg = e.what();
        if (msg.find("employee_no") != std::string::npos) {
          throw ApiError(409, "DUPLICATE_EMPLOYEE_NO", "工号已存在", "employee_no");
        }
        if (msg.find("username") != std::string::npos) {
          throw ApiError(409, "DUPLICATE_USERNAME", "用户名已存在", "username");
        }
        throw ApiError(409, "REQUEST_CONFLICT", "数据已存在");
      }
      throw;
    }
  });
}

void Api::handle_employee_patch(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    const uint64_t employee_id = parse_id_value(req.matches[1].str(), "id");
    const Json body = parse_json_object(req, {"last_work_date", "enabled"});
    const bool has_last = body.contains("last_work_date");
    const bool has_enabled = body.contains("enabled");
    if (has_last == has_enabled) {
      throw ApiError(422, "INVALID_FIELD",
                     "每次必须且只能提交 last_work_date 或 enabled 之一");
    }

    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_admin(auth);

    if (has_last) {
      const std::string raw = trim(require_string(body, "last_work_date"));
      if (!is_valid_date(raw)) {
        throw invalid_field("last_work_date", "last_work_date 必须为 YYYY-MM-DD");
      }
      Transaction tx(db);
      lock_actor(db, auth);
      const int64_t as_of = now_epoch();

      Statement st(db,
                   "SELECT hire_date, last_work_date FROM employee WHERE id = ? FOR UPDATE");
      st.i64(0, static_cast<int64_t>(employee_id));
      Result r = st.query();
      if (r.empty()) throw not_found("职工不存在");
      const std::string hire_date = r.rows[0][0].value_or("");
      if (r.rows[0][1].has_value()) {
        throw invalid_field("last_work_date", "该职工已登记最后在职日，首版不能修改");
      }
      const std::string today = beijing_date(as_of);
      if (raw < today) {
        throw invalid_field("last_work_date", "只能登记今天或未来的最后在职日");
      }
      if (raw < hire_date) {
        throw invalid_field("last_work_date", "最后在职日不得早于入职日");
      }
      {
        std::set<std::string> conflicts;
        {
          Statement qs(db,
                       "SELECT DISTINCT work_date FROM attendance_request "
                       "WHERE employee_id = ? AND work_date > ? "
                       "  AND status IN ('PENDING', 'APPROVED')");
          qs.i64(0, static_cast<int64_t>(employee_id)).str(1, raw);
          Result qr = qs.query();
          for (const auto& row : qr.rows) conflicts.insert(row[0].value_or(""));
        }
        {
          Statement qo(db,
                       "SELECT DISTINCT work_date FROM overtime_request "
                       "WHERE employee_id = ? AND work_date > ? "
                       "  AND status IN ('PENDING', 'APPROVED')");
          qo.i64(0, static_cast<int64_t>(employee_id)).str(1, raw);
          Result qr = qo.query();
          for (const auto& row : qr.rows) conflicts.insert(row[0].value_or(""));
        }
        if (!conflicts.empty()) {
          std::vector<std::string> dates(conflicts.begin(), conflicts.end());
          ApiError err = request_conflict(
              "该日期之后存在待审或已批准申请（含加班），冲突日期：" + join_strings(dates, "、"),
              "last_work_date");
          err.conflict_dates = dates;
          throw err;
        }
      }
      Statement up(db, "UPDATE employee SET last_work_date = ? WHERE id = ?");
      up.str(0, raw).i64(1, static_cast<int64_t>(employee_id)).exec();
      tx.commit();
      auto row = find_roster_row(db, employee_id);
      if (!row) throw data_inconsistent("职工不存在或读取失败");
      send_json(res, 200, Json(*row), format_timestamp(as_of));
      return;
    }

    // enabled
    const bool enabled = require_bool(body, "enabled");
    uint64_t target_account_id = 0;
    {
      Statement q(db,
                  "SELECT a.id FROM employee e "
                  "JOIN account a ON a.employee_id = e.id AND a.role = 'EMPLOYEE' "
                  "WHERE e.id = ?");
      q.i64(0, static_cast<int64_t>(employee_id));
      Result r = q.query();
      if (r.empty()) {
        if (!find_employee(db, employee_id)) throw not_found("职工不存在");
        throw data_inconsistent("职工缺少绑定账号");
      }
      target_account_id = parse_id_value(r.rows[0][0].value_or(""), "account.id");
    }

    Transaction tx(db);
    std::vector<uint64_t> account_ids = {auth.user.account_id, target_account_id};
    std::sort(account_ids.begin(), account_ids.end());
    account_ids.erase(std::unique(account_ids.begin(), account_ids.end()), account_ids.end());
    for (uint64_t aid : account_ids) {
      const uint64_t was_enabled = lock_account(db, aid);
      if (aid == auth.user.account_id && was_enabled != 1) throw session_expired();
    }
    lock_employee(db, employee_id);
    const int64_t as_of = now_epoch();
    {
      Statement up(db, "UPDATE account SET enabled = ? WHERE id = ?");
      up.integer(0, enabled ? 1 : 0).i64(1, static_cast<int64_t>(target_account_id)).exec();
    }
    tx.commit();
    if (!enabled) {
      // 禁用后既有会话立即失效；重新启用不恢复旧会话。
      sessions_.erase_by_account(target_account_id);
    }
    auto row = find_roster_row(db, employee_id);
    if (!row) throw data_inconsistent("职工不存在或读取失败");
    send_json(res, 200, Json(*row), format_timestamp(as_of));
  });
}

void Api::handle_employee_password_reset(const httplib::Request& req, httplib::Response& res) {
  run(req, res, [&](const std::string& /*request_id*/) {
    DbConn db(cfg_);
    AuthContext auth = authenticate(db, req, true);
    require_admin(auth);
    const int64_t as_of = now_epoch();

    const uint64_t employee_id = parse_id_value(req.matches[1].str(), "employee_id");
    if (!trim(req.body).empty()) {
      throw ApiError(422, "INVALID_FIELD", "该接口不接受请求体");
    }

    uint64_t account_id = 0;
    std::string username;
    {
      Statement st(db,
                   "SELECT a.id, a.username, a.role FROM employee e "
                   "LEFT JOIN account a ON a.employee_id = e.id WHERE e.id = ?");
      st.i64(0, static_cast<int64_t>(employee_id));
      Result r = st.query();
      if (r.empty()) throw not_found("职工不存在");
      if (!r.rows[0][0].has_value()) throw not_found("职工未绑定账号");
      const std::string role = r.rows[0][2].value_or("");
      if (role != "EMPLOYEE") {
        throw request_conflict("该职工绑定的账号不是职工账号");
      }
      if (!parse_u64(r.rows[0][0].value_or(""), account_id)) {
        throw data_inconsistent("account.id 非数字");
      }
      if (!r.rows[0][1].has_value()) throw data_inconsistent("account.username 为空");
      username = *r.rows[0][1];
    }

    const std::string temporary_password = generate_temporary_password();
    const std::string temp_hash = password_hash(temporary_password);
    {
      Transaction tx(db);
      Statement st(db, "SELECT role FROM account WHERE id = ? FOR UPDATE");
      st.i64(0, static_cast<int64_t>(account_id));
      Result r = st.query();
      if (r.empty()) throw not_found("职工未绑定账号");
      if (r.rows[0][0].value_or("") != "EMPLOYEE") {
        throw request_conflict("该职工绑定的账号不是职工账号");
      }
      Statement up(db,
                   "UPDATE account SET password_hash = ?, must_change_password = 1, "
                   "       temp_password_used = 0 WHERE id = ?");
      up.str(0, temp_hash).i64(1, static_cast<int64_t>(account_id)).exec();
      tx.commit();
    }
    sessions_.erase_by_account(account_id);
    res.set_header("Cache-Control", "no-store");
    send_json(res, 200,
              Json{{"employee_id", std::to_string(employee_id)},
                   {"username", username},
                   {"temporary_password", temporary_password}},
              format_timestamp(as_of));
  });
}

}  // namespace att
