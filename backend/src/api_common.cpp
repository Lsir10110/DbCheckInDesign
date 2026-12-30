#include "api.hpp"

#include <algorithm>
#include <cctype>
#include <iostream>
#include <vector>

#include "errors.hpp"
#include "password.hpp"
#include "util.hpp"

namespace att {
namespace {

bool same_origin_authority(const std::string& origin, const std::string& host_header) {
  // origin / referer: scheme://host[:port][/...]
  const std::size_t scheme_end = origin.find("://");
  if (scheme_end == std::string::npos) return false;
  std::string scheme = lower_ascii(origin.substr(0, scheme_end));
  if (scheme != "http" && scheme != "https") return false;
  std::string rest = origin.substr(scheme_end + 3);
  const std::size_t slash = rest.find('/');
  if (slash != std::string::npos) rest = rest.substr(0, slash);
  if (rest.empty() || rest == "null") return false;

  std::string origin_host = rest;
  std::string origin_port;
  const std::size_t colon = rest.rfind(':');
  if (colon != std::string::npos && rest.find(']') == std::string::npos) {
    origin_host = rest.substr(0, colon);
    origin_port = rest.substr(colon + 1);
  }
  if (origin_port.empty()) origin_port = (scheme == "https" ? "443" : "80");

  std::string host = trim(host_header);
  std::string host_host = host;
  std::string host_port;
  const std::size_t hcolon = host.rfind(':');
  if (hcolon != std::string::npos && host.find(']') == std::string::npos) {
    host_host = host.substr(0, hcolon);
    host_port = host.substr(hcolon + 1);
  }
  if (host_port.empty()) host_port = (scheme == "https" ? "443" : "80");

  return lower_ascii(origin_host) == lower_ascii(host_host) && origin_port == host_port;
}

std::string cookie_value(const httplib::Request& req, const std::string& name) {
  const std::string header = req.get_header_value("Cookie");
  if (header.empty()) return "";
  std::size_t pos = 0;
  while (pos <= header.size()) {
    std::size_t end = header.find(';', pos);
    if (end == std::string::npos) end = header.size();
    std::string part = trim(header.substr(pos, end - pos));
    const std::size_t eq = part.find('=');
    if (eq != std::string::npos) {
      if (trim(part.substr(0, eq)) == name) {
        return part.substr(eq + 1);
      }
    }
    if (end == header.size()) break;
    pos = end + 1;
  }
  return "";
}

uint64_t require_u64_value(const std::optional<std::string>& v, const std::string& field) {
  if (!v.has_value()) throw data_inconsistent("数据库字段 " + field + " 为空");
  uint64_t out = 0;
  if (!parse_u64(*v, out)) throw data_inconsistent("数据库字段 " + field + " 非数字");
  return out;
}

std::optional<uint64_t> opt_u64_value(const std::optional<std::string>& v,
                                      const std::string& field) {
  if (!v.has_value()) return std::nullopt;
  uint64_t out = 0;
  if (!parse_u64(*v, out)) throw data_inconsistent("数据库字段 " + field + " 非数字");
  return out;
}

std::string required_col(const std::optional<std::string>& v, const std::string& field) {
  if (!v.has_value()) throw data_inconsistent("数据库字段 " + field + " 为空");
  return *v;
}

}  // namespace

// ---------- 请求解析 ----------

Json parse_json_object_raw(const httplib::Request& req) {
  if (req.body.empty()) {
    throw ApiError(400, "INVALID_FIELD", "请求体不能为空");
  }
  Json body;
  try {
    body = Json::parse(req.body);
  } catch (const std::exception&) {
    throw ApiError(400, "INVALID_FIELD", "请求体不是合法 JSON");
  }
  if (!body.is_object()) {
    throw ApiError(400, "INVALID_FIELD", "请求体必须为 JSON 对象");
  }
  return body;
}

Json parse_json_object(const httplib::Request& req, const std::vector<std::string>& allowed_keys) {
  Json body = parse_json_object_raw(req);
  ensure_allowed_fields(body, allowed_keys);
  return body;
}

void ensure_allowed_fields(const Json& body, const std::vector<std::string>& allowed_keys) {
  for (auto it = body.begin(); it != body.end(); ++it) {
    if (std::find(allowed_keys.begin(), allowed_keys.end(), it.key()) == allowed_keys.end()) {
      throw invalid_field(it.key(), "不支持的字段：" + it.key());
    }
  }
}

Json parse_optional_empty_body(const httplib::Request& req) {
  if (req.body.empty() || trim(req.body).empty()) return Json::object();
  Json body;
  try {
    body = Json::parse(req.body);
  } catch (const std::exception&) {
    throw ApiError(400, "INVALID_FIELD", "请求体不是合法 JSON");
  }
  if (!body.is_object()) {
    throw ApiError(400, "INVALID_FIELD", "请求体必须为 JSON 对象");
  }
  ensure_allowed_fields(body, {});
  return body;
}

std::string require_string(const Json& body, const std::string& key) {
  auto it = body.find(key);
  if (it == body.end() || it->is_null()) {
    throw invalid_field(key, "缺少必填字段：" + key);
  }
  if (!it->is_string()) {
    throw invalid_field(key, "字段 " + key + " 必须为字符串");
  }
  return it->get<std::string>();
}

std::optional<std::string> optional_string(const Json& body, const std::string& key) {
  auto it = body.find(key);
  if (it == body.end() || it->is_null()) return std::nullopt;
  if (!it->is_string()) {
    throw invalid_field(key, "字段 " + key + " 必须为字符串");
  }
  return it->get<std::string>();
}

bool require_bool(const Json& body, const std::string& key) {
  auto it = body.find(key);
  if (it == body.end() || it->is_null()) {
    throw invalid_field(key, "缺少必填字段：" + key);
  }
  if (!it->is_boolean()) {
    throw invalid_field(key, "字段 " + key + " 必须为布尔值");
  }
  return it->get<bool>();
}

std::map<std::string, std::string> parse_query_params(const httplib::Request& req,
                                                      const std::vector<std::string>& allowed_keys) {
  std::map<std::string, std::string> out;
  for (const auto& kv : req.params) {
    const std::string& key = kv.first;
    if (std::find(allowed_keys.begin(), allowed_keys.end(), key) == allowed_keys.end()) {
      throw invalid_field(key, "不支持的查询参数：" + key);
    }
    if (out.find(key) != out.end()) {
      throw invalid_field(key, "查询参数重复：" + key);
    }
    out[key] = kv.second;
  }
  return out;
}

std::optional<std::string> query_optional(const std::map<std::string, std::string>& q,
                                          const std::string& key) {
  auto it = q.find(key);
  if (it == q.end() || it->second.empty()) return std::nullopt;
  return it->second;
}

std::string query_required(const std::map<std::string, std::string>& q, const std::string& key) {
  auto it = q.find(key);
  if (it == q.end() || it->second.empty()) {
    throw invalid_field(key, "缺少必填查询参数：" + key);
  }
  return it->second;
}

uint64_t parse_id_value(const std::string& raw, const std::string& field) {
  uint64_t id = 0;
  if (!parse_u64(raw, id)) {
    throw invalid_field(field, "字段 " + field + " 必须为十进制数字字符串");
  }
  return id;
}

uint64_t require_id_field(const Json& body, const std::string& key) {
  auto it = body.find(key);
  if (it == body.end() || it->is_null()) {
    throw invalid_field(key, "缺少必填字段：" + key);
  }
  if (it->is_string()) {
    return parse_id_value(trim(it->get<std::string>()), key);
  }
  if (it->is_number_unsigned()) return it->get<uint64_t>();
  if (it->is_number_integer()) {
    const int64_t v = it->get<int64_t>();
    if (v >= 0) return static_cast<uint64_t>(v);
  }
  throw invalid_field(key, "字段 " + key + " 必须为十进制数字字符串");
}

bool is_duplicate_key(const DbError& e) {
  return e.code == 1062;
}

Pagination parse_pagination(const std::map<std::string, std::string>& q) {
  Pagination p;
  if (auto v = query_optional(q, "page")) {
    uint64_t n = 0;
    if (!parse_u64(*v, n) || n < 1 || n > 1000000) {
      throw invalid_field("page", "page 必须为从 1 开始的整数");
    }
    p.page = static_cast<int>(n);
  }
  if (auto v = query_optional(q, "size")) {
    uint64_t n = 0;
    if (!parse_u64(*v, n) || n < 1 || n > 100) {
      throw invalid_field("size", "size 必须为 1 到 100 的整数");
    }
    p.size = static_cast<int>(n);
  }
  return p;
}

std::string normalize_required(const std::string& value, const std::string& field,
                               std::size_t max_chars, bool ascii_only) {
  const std::string trimmed = trim(value);
  if (trimmed.empty()) throw invalid_field(field, "字段 " + field + " 不能为空白");
  if (ascii_only && !is_ascii_text(trimmed)) {
    throw invalid_field(field, "字段 " + field + " 只能包含 ASCII 可见字符，且不能含空白");
  }
  if (utf8_char_count(trimmed) > max_chars) {
    throw invalid_field(field, "字段 " + field + " 长度不能超过 " +
                                   std::to_string(max_chars) + " 个字符");
  }
  return trimmed;
}

std::string require_text(const Json& body, const std::string& key, std::size_t max_chars,
                         const std::string& label) {
  const std::string raw = require_string(body, key);
  const std::string trimmed = trim(raw);
  if (trimmed.empty()) throw invalid_field(key, label + "不能为空白");
  if (utf8_char_count(trimmed) > max_chars) {
    throw invalid_field(key, label + "长度不能超过 " + std::to_string(max_chars) + " 个字符");
  }
  return trimmed;
}

std::string validate_password(const std::string& value) {
  const std::size_t chars = utf8_char_count(value);
  if (chars < 10 || chars > 64) {
    throw invalid_field("password", "密码长度必须为 10 到 64 个字符");
  }
  if (trim(value).empty()) {
    throw invalid_field("password", "密码不能全部为空白");
  }
  return value;
}

// ---------- Api 基础 ----------

Api::Api(const Config& cfg) : cfg_(cfg) {
  // 用于“账号不存在”分支的等价耗时校验，避免通过响应时间枚举账号。
  dummy_hash_ =
      "$argon2id$v=19$m=65536,t=2,p=1$bZAvy5wzMRP80I6LYfOhTw$nCzQEvce84ywRtUDnyod/I/rhbJPp0uduBprxc6y1Zc";
}

void Api::send_json(httplib::Response& res, int status, const Json& data,
                    const std::string& as_of) const {
  Json body;
  body["data"] = data;
  body["as_of"] = as_of;
  res.status = status;
  res.set_content(body.dump(), "application/json; charset=utf-8");
}

void Api::send_error(httplib::Response& res, const ApiError& e,
                     const std::string& request_id) const {
  Json body;
  body["code"] = e.code;
  body["message"] = e.what();
  if (e.field) body["field"] = *e.field;
  if (e.missing_dates) body["missing_dates"] = *e.missing_dates;
  if (e.conflict_dates) body["conflict_dates"] = *e.conflict_dates;
  body["request_id"] = request_id;
  res.status = e.status;
  res.set_header("X-Request-Id", request_id);
  res.set_content(body.dump(), "application/json; charset=utf-8");
  if (e.status >= 500) {
    std::cerr << "[req " << request_id << "] api error " << e.code << ": " << e.what() << "\n";
  }
}

void Api::handle_db_error(httplib::Response& res, const DbError& e,
                          const std::string& request_id) const {
  std::cerr << "[req " << request_id << "] db error code=" << e.code
            << " state=" << e.sqlstate << " msg=" << e.what() << "\n";
  ApiError out(500, "DATA_INCONSISTENT", "数据状态异常，请联系管理员并提供请求编号");
  if (e.code == 1213 || e.code == 1205 || e.code == 2002 || e.code == 2003 || e.code == 2005 ||
      e.code == 2006 || e.code == 2013 || e.code == 1040 || e.code == 1045 || e.code == 1044 ||
      e.code == 1049 || e.code == 1129) {
    out = ApiError(503, "DB_UNAVAILABLE", "数据库暂时不可用，请稍后重试");
  }
  send_error(res, out, request_id);
}

void Api::handle_unexpected(httplib::Response& res, const std::exception& e,
                            const std::string& request_id) const {
  std::cerr << "[req " << request_id << "] unexpected error: " << e.what() << "\n";
  ApiError out(500, "DATA_INCONSISTENT", "服务器内部错误，请联系管理员并提供请求编号");
  send_error(res, out, request_id);
}

// ---------- 鉴权 ----------

void Api::require_same_origin(const httplib::Request& req) const {
  const std::string host = req.get_header_value("Host");
  std::string origin = req.get_header_value("Origin");
  if (origin.empty()) origin = req.get_header_value("Referer");
  if (host.empty() || origin.empty() || !same_origin_authority(origin, host)) {
    throw forbidden("请求来源校验失败");
  }
}

SessionUser Api::load_session_user(DbConn& db, uint64_t account_id) {
  Statement st(db,
               "SELECT a.id, a.username, a.role, a.employee_id, a.enabled, "
               "       a.must_change_password, "
               "       e.employee_no, e.name, e.department_id, d.name "
               "FROM account a "
               "LEFT JOIN employee e ON e.id = a.employee_id "
               "LEFT JOIN department d ON d.id = e.department_id "
               "WHERE a.id = ?");
  st.i64(0, static_cast<int64_t>(account_id));
  Result r = st.query();
  if (r.empty()) throw session_expired();
  const auto& row = r.rows[0];
  SessionUser u;
  u.account_id = require_u64_value(row[0], "account.id");
  u.username = required_col(row[1], "account.username");
  u.role = required_col(row[2], "account.role");
  u.enabled = required_col(row[4], "account.enabled") == "1";
  u.must_change_password = required_col(row[5], "account.must_change_password") == "1";
  u.employee_id = opt_u64_value(row[3], "account.employee_id");
  if (row[6].has_value()) u.employee_no = *row[6];
  if (row[7].has_value()) u.name = *row[7];
  u.department_id = opt_u64_value(row[8], "employee.department_id");
  if (row[9].has_value()) u.department_name = *row[9];
  return u;
}

void Api::enforce_restricted_session(const httplib::Request& req) {
  const std::string token = cookie_value(req, "attendance_session");
  if (token.empty()) return;
  auto session = sessions_.find(token, cfg_.session_idle_minutes);
  if (!session || !session->restricted) return;
  const std::string path = req.path;
  const bool allowed =
      (req.method == "GET" && path == "/api/v1/session") ||
      (req.method == "DELETE" && path == "/api/v1/session") ||
      (req.method == "POST" && path == "/api/v1/session/password");
  if (!allowed) throw password_change_required();
}

AuthContext Api::authenticate(DbConn& db, const httplib::Request& req, bool require_csrf,
                              bool allow_restricted) {
  const std::string token = cookie_value(req, "attendance_session");
  if (token.empty()) throw session_expired();
  auto session = sessions_.find(token, cfg_.session_idle_minutes);
  if (!session) throw session_expired();
  SessionUser user = load_session_user(db, session->account_id);
  if (!user.enabled) {
    sessions_.erase(session->token);
    throw session_expired();
  }
  if (user.must_change_password && !allow_restricted) throw password_change_required();
  if (require_csrf) {
    const std::string csrf = req.get_header_value("X-CSRF-Token");
    if (!constant_time_equal(csrf, session->csrf)) {
      throw forbidden("CSRF 校验失败");
    }
  }
  AuthContext ctx;
  ctx.session = *session;
  ctx.user = std::move(user);
  return ctx;
}

void Api::require_admin(const AuthContext& auth) const {
  if (auth.user.role != "ADMIN") throw forbidden("仅管理员可执行该操作");
}

void Api::require_employee(const AuthContext& auth) const {
  if (auth.user.role != "EMPLOYEE" || !auth.user.employee_id) {
    throw forbidden("仅职工账号可执行该操作");
  }
}

uint64_t Api::lock_account(DbConn& db, uint64_t account_id) {
  Statement st(db, "SELECT enabled FROM account WHERE id = ? FOR UPDATE");
  st.i64(0, static_cast<int64_t>(account_id));
  Result r = st.query();
  if (r.empty()) throw session_expired();
  const uint64_t enabled = required_col(r.rows[0][0], "account.enabled") == "1" ? 1 : 0;
  return enabled;
}

void Api::lock_actor(DbConn& db, const AuthContext& auth) {
  if (lock_account(db, auth.user.account_id) != 1) throw session_expired();
}

void Api::lock_employee(DbConn& db, uint64_t employee_id) {
  Statement st(db, "SELECT id FROM employee WHERE id = ? FOR UPDATE");
  st.i64(0, static_cast<int64_t>(employee_id));
  Result r = st.query();
  if (r.empty()) throw not_found("职工不存在");
}

// ---------- 数据读取 ----------

std::optional<EmployeeInfo> Api::find_employee(DbConn& db, uint64_t id) {
  Statement st(db,
               "SELECT e.id, e.employee_no, e.name, e.department_id, d.name, "
               "       e.hire_date, e.last_work_date "
               "FROM employee e JOIN department d ON d.id = e.department_id "
               "WHERE e.id = ?");
  st.i64(0, static_cast<int64_t>(id));
  Result r = st.query();
  if (r.empty()) return std::nullopt;
  const auto& row = r.rows[0];
  EmployeeInfo e;
  e.id = require_u64_value(row[0], "employee.id");
  e.employee_no = required_col(row[1], "employee.employee_no");
  e.name = required_col(row[2], "employee.name");
  e.department_id = require_u64_value(row[3], "employee.department_id");
  e.department_name = required_col(row[4], "department.name");
  e.hire_date = required_col(row[5], "employee.hire_date");
  if (row[6].has_value()) e.last_work_date = *row[6];
  return e;
}

EmployeeInfo Api::require_employee_exists(DbConn& db, uint64_t id) {
  auto e = find_employee(db, id);
  if (!e) throw not_found("职工不存在");
  return *e;
}

std::optional<RosterRow> Api::find_roster_row(DbConn& db, uint64_t employee_id) {
  Statement st(db,
               "SELECT e.id, e.employee_no, e.name, e.department_id, d.name, e.hire_date, "
               "       e.last_work_date, a.username, a.enabled "
               "FROM employee e "
               "JOIN department d ON d.id = e.department_id "
               "LEFT JOIN account a ON a.employee_id = e.id AND a.role = 'EMPLOYEE' "
               "WHERE e.id = ?");
  st.i64(0, static_cast<int64_t>(employee_id));
  Result r = st.query();
  if (r.empty()) return std::nullopt;
  const auto& row = r.rows[0];
  RosterRow out;
  out.id = require_u64_value(row[0], "employee.id");
  out.employee_no = required_col(row[1], "employee.employee_no");
  out.name = required_col(row[2], "employee.name");
  out.department_id = require_u64_value(row[3], "employee.department_id");
  out.department_name = required_col(row[4], "department.name");
  out.hire_date = required_col(row[5], "employee.hire_date");
  if (row[6].has_value()) out.last_work_date = *row[6];
  out.username = row[7].value_or("");
  out.enabled = row[8].has_value() && *row[8] == "1";
  return out;
}

std::string request_record_rows_sql() {
  return "SELECT COALESCE(r.group_id, r.id) AS logical_id, "
         "       r.id, r.group_id, r.employee_id, e.employee_no, e.name, "
         "       e.department_id, d.name, r.work_date, r.kind, r.leave_type, "
         "       r.proposed_time, r.reason, r.status, r.submitted_at, r.handled_by, "
         "       CASE WHEN ha.id IS NULL THEN NULL "
         "            WHEN ha.role = 'ADMIN' THEN ha.username "
         "            ELSE e.name END AS handler_name, "
         "       r.handled_at, r.comment "
         "FROM attendance_request r "
         "JOIN employee e ON e.id = r.employee_id "
         "JOIN department d ON d.id = e.department_id "
         "LEFT JOIN account ha ON ha.id = r.handled_by";
}

RequestRecord aggregate_request_rows(const Result& rows) {
  if (rows.empty()) throw data_inconsistent("申请聚合结果为空");
  const uint64_t logical_id = require_u64_value(rows.rows[0][0], "request.logical_id");
  RequestRecord rec;
  for (const auto& row : rows.rows) {
    if (require_u64_value(row[0], "request.logical_id") != logical_id) {
      throw data_inconsistent("申请聚合跨越多个逻辑申请");
    }
    const std::string work_date = required_col(row[8], "attendance_request.work_date");
    rec.work_dates.push_back(work_date);
    if (rec.days == 0) {
      rec.id = logical_id;
      rec.group_id = logical_id;
      rec.employee_id = require_u64_value(row[3], "attendance_request.employee_id");
      rec.employee_no = required_col(row[4], "employee.employee_no");
      rec.employee_name = required_col(row[5], "employee.name");
      rec.department_id = require_u64_value(row[6], "employee.department_id");
      rec.department_name = required_col(row[7], "department.name");
      rec.work_date = work_date;
      rec.kind = required_col(row[9], "attendance_request.kind");
      if (row[10].has_value()) rec.leave_type = *row[10];
      if (row[11].has_value()) rec.proposed_time = *row[11];
      rec.reason = required_col(row[12], "attendance_request.reason");
      rec.status = required_col(row[13], "attendance_request.status");
      rec.submitted_at = db_time_to_api(required_col(row[14], "attendance_request.submitted_at"));
      rec.handled_by = opt_u64_value(row[15], "attendance_request.handled_by");
      if (row[16].has_value()) rec.handler_name = *row[16];
      if (row[17].has_value()) rec.handled_at = db_time_to_api(*row[17]);
      if (row[18].has_value()) rec.review_comment = *row[18];
    }
    rec.end_date = work_date;
    ++rec.days;
  }
  if (rec.kind == "LEAVE") {
    std::sort(rec.work_dates.begin(), rec.work_dates.end());
    rec.work_dates.erase(std::unique(rec.work_dates.begin(), rec.work_dates.end()),
                         rec.work_dates.end());
    rec.days = static_cast<int>(rec.work_dates.size());
    rec.work_date = rec.work_dates.front();
    rec.end_date = rec.work_dates.back();
  }
  return rec;
}

std::optional<RequestRecord> Api::find_request_record(DbConn& db, uint64_t id) {
  Statement st(db, request_record_rows_sql() +
                       " WHERE COALESCE(r.group_id, r.id) = ? "
                       " ORDER BY r.work_date ASC, r.id ASC");
  st.i64(0, static_cast<int64_t>(id));
  Result r = st.query();
  if (r.empty()) return std::nullopt;
  return aggregate_request_rows(r);
}

RequestRecord Api::require_request_record(DbConn& db, uint64_t id) {
  auto rec = find_request_record(db, id);
  if (!rec) throw not_found("申请不存在或不可用");
  return *rec;
}

MonthSnapshot Api::load_snapshot(DbConn& db, const std::string& start,
                                 const std::string& end_exclusive,
                                 std::optional<uint64_t> employee_id, bool include_pending) {
  MonthSnapshot snap;
  {
    Statement st(db,
                 "SELECT work_date, is_workday, note FROM work_calendar "
                 "WHERE work_date >= ? AND work_date < ? ORDER BY work_date");
    st.str(0, start).str(1, end_exclusive);
    Result r = st.query();
    for (const auto& row : r.rows) {
      CalendarInfo c;
      c.is_workday = required_col(row[1], "work_calendar.is_workday") == "1";
      if (row[2].has_value()) c.note = *row[2];
      snap.calendar[required_col(row[0], "work_calendar.work_date")] = c;
    }
  }
  {
    std::string sql =
        "SELECT employee_id, work_date, raw_in, raw_out FROM v_raw_day "
        "WHERE work_date >= ? AND work_date < ?";
    if (employee_id) sql += " AND employee_id = ?";
    sql += " ORDER BY employee_id, work_date";
    Statement st(db, sql);
    st.str(0, start).str(1, end_exclusive);
    if (employee_id) st.i64(2, static_cast<int64_t>(*employee_id));
    Result r = st.query();
    for (const auto& row : r.rows) {
      const uint64_t emp = require_u64_value(row[0], "v_raw_day.employee_id");
      RawCards raw;
      if (row[2].has_value()) raw.raw_in = *row[2];
      if (row[3].has_value()) raw.raw_out = *row[3];
      snap.raw[emp][required_col(row[1], "v_raw_day.work_date")] = raw;
    }
  }
  {
    std::string sql =
        "SELECT employee_id, work_date, is_leave, fix_in, fix_out, "
        "       leave_request_id, in_request_id, out_request_id, leave_type "
        "FROM v_approved_day WHERE work_date >= ? AND work_date < ?";
    if (employee_id) sql += " AND employee_id = ?";
    sql += " ORDER BY employee_id, work_date";
    Statement st(db, sql);
    st.str(0, start).str(1, end_exclusive);
    if (employee_id) st.i64(2, static_cast<int64_t>(*employee_id));
    Result r = st.query();
    for (const auto& row : r.rows) {
      const uint64_t emp = require_u64_value(row[0], "v_approved_day.employee_id");
      ApprovedCards a;
      a.is_leave = required_col(row[2], "v_approved_day.is_leave") == "1";
      if (row[8].has_value()) a.leave_type = *row[8];
      if (row[3].has_value()) a.fix_in = *row[3];
      if (row[4].has_value()) a.fix_out = *row[4];
      a.leave_request_id = opt_u64_value(row[5], "v_approved_day.leave_request_id");
      a.in_request_id = opt_u64_value(row[6], "v_approved_day.in_request_id");
      a.out_request_id = opt_u64_value(row[7], "v_approved_day.out_request_id");
      snap.approved[emp][required_col(row[1], "v_approved_day.work_date")] = a;
    }
  }
  if (include_pending) {
    std::string sql =
        "SELECT id, employee_id, work_date, kind FROM attendance_request "
        "WHERE status = 'PENDING' AND work_date >= ? AND work_date < ?";
    if (employee_id) sql += " AND employee_id = ?";
    sql += " ORDER BY id";
    Statement st(db, sql);
    st.str(0, start).str(1, end_exclusive);
    if (employee_id) st.i64(2, static_cast<int64_t>(*employee_id));
    Result r = st.query();
    for (const auto& row : r.rows) {
      PendingRequestInfo p;
      p.id = require_u64_value(row[0], "attendance_request.id");
      const uint64_t emp = require_u64_value(row[1], "attendance_request.employee_id");
      p.kind = required_col(row[3], "attendance_request.kind");
      snap.pending[emp][required_col(row[2], "attendance_request.work_date")].push_back(p);
    }
  }
  return snap;
}

DayResult Api::compute_for_day(const MonthSnapshot& snap, const EmployeeInfo& emp,
                               const std::string& date, const std::string& today,
                               int now_seconds) const {
  const CalendarInfo* cal = nullptr;
  auto cit = snap.calendar.find(date);
  if (cit != snap.calendar.end()) cal = &cit->second;

  RawCards raw;
  auto rit = snap.raw.find(emp.id);
  if (rit != snap.raw.end()) {
    auto dit = rit->second.find(date);
    if (dit != rit->second.end()) raw = dit->second;
  }

  ApprovedCards approved;
  auto ait = snap.approved.find(emp.id);
  if (ait != snap.approved.end()) {
    auto dit = ait->second.find(date);
    if (dit != ait->second.end()) approved = dit->second;
  }

  static const std::vector<PendingRequestInfo> kEmptyPending;
  const std::vector<PendingRequestInfo>* pending = &kEmptyPending;
  auto pit = snap.pending.find(emp.id);
  if (pit != snap.pending.end()) {
    auto dit = pit->second.find(date);
    if (dit != pit->second.end()) pending = &dit->second;
  }

  return compute_day(emp, date, cal, raw, approved, *pending, today, now_seconds);
}

}  // namespace att
