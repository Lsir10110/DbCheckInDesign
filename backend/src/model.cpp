#include "model.hpp"

#include <string>

namespace att {

Json session_user_json(const SessionUser& u, const std::string& csrf_token) {
  Json j;
  j["role"] = u.role;
  j["username"] = u.username;
  j["employee_id"] = u.employee_id ? Json(std::to_string(*u.employee_id)) : Json(nullptr);
  j["csrf_token"] = csrf_token;
  j["name"] = u.name ? Json(*u.name) : Json(nullptr);
  j["employee_no"] = u.employee_no ? Json(*u.employee_no) : Json(nullptr);
  j["department_id"] = u.department_id ? Json(std::to_string(*u.department_id)) : Json(nullptr);
  j["department_name"] = u.department_name ? Json(*u.department_name) : Json(nullptr);
  return j;
}

void to_json(Json& j, const RosterRow& r) {
  j = Json{
      {"id", std::to_string(r.id)},
      {"employee_no", r.employee_no},
      {"name", r.name},
      {"department_id", std::to_string(r.department_id)},
      {"department_name", r.department_name},
      {"hire_date", r.hire_date},
      {"last_work_date", r.last_work_date ? Json(*r.last_work_date) : Json(nullptr)},
      {"username", r.username},
      {"enabled", r.enabled},
  };
}

void to_json(Json& j, const RequestRecord& r) {
  j = Json{
      {"id", std::to_string(r.id)},
      {"employee_id", std::to_string(r.employee_id)},
      {"employee_no", r.employee_no},
      {"employee_name", r.employee_name},
      {"department_id", std::to_string(r.department_id)},
      {"department_name", r.department_name},
      {"work_date", r.work_date},
      {"kind", r.kind},
      {"proposed_time", r.proposed_time ? Json(*r.proposed_time) : Json(nullptr)},
      {"reason", r.reason},
      {"status", r.status},
      {"submitted_at", r.submitted_at},
      {"handled_by", r.handled_by ? Json(std::to_string(*r.handled_by)) : Json(nullptr)},
      {"handler_name", r.handler_name ? Json(*r.handler_name) : Json(nullptr)},
      {"handled_at", r.handled_at ? Json(*r.handled_at) : Json(nullptr)},
      {"review_comment", r.review_comment ? Json(*r.review_comment) : Json(nullptr)},
  };
}

}  // namespace att
