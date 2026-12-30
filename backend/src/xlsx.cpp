#include "xlsx.hpp"

#include <cstdint>
#include <iomanip>
#include <sstream>
#include <string>
#include <vector>

namespace att {
namespace {

std::string xml_escape(const std::string& in) {
  std::string out;
  out.reserve(in.size() + 16);
  for (const char ch : in) {
    switch (ch) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      case '\'': out += "&apos;"; break;
      default: out.push_back(ch); break;
    }
  }
  return out;
}

std::string fmt2(double value) {
  std::ostringstream os;
  os << std::fixed << std::setprecision(2) << value;
  return os.str();
}

std::string inline_cell(const std::string& ref, const std::string& text) {
  return "<c r=\"" + ref + "\" t=\"inlineStr\"><is><t xml:space=\"preserve\">" +
         xml_escape(text) + "</t></is></c>";
}

std::string num_cell(const std::string& ref, const std::string& value, int style = 0) {
  std::string s = "<c r=\"" + ref + "\"";
  if (style != 0) s += " s=\"" + std::to_string(style) + "\"";
  s += "><v>" + value + "</v></c>";
  return s;
}

std::string sheet_xml(const XlsxReportInput& in) {
  const std::size_t total_row = 4 + in.rows.size();
  std::ostringstream os;
  os << "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
     << "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
     << "<dimension ref=\"A1:H" << total_row << "\"/>"
     << "<sheetData>";

  os << "<row r=\"1\">" << inline_cell("A1", "职工考勤月报") << "</row>";
  os << "<row r=\"2\">"
     << inline_cell("A2", "统计月份：" + in.month)
     << inline_cell("C2", in.department_display)
     << inline_cell("E2", in.cutoff_display)
     << inline_cell("G2", in.generated_display)
     << inline_cell("H2", "加班小时数仅含已批准且打卡可核定的时长；缺卡待核实、待审批不计入。")
     << "</row>";
  os << "<row r=\"3\">"
     << inline_cell("A3", "工号")
     << inline_cell("B3", "姓名")
     << inline_cell("C3", "部门")
     << inline_cell("D3", "应到天数")
     << inline_cell("E3", "迟到次数")
     << inline_cell("F3", "早退次数")
     << inline_cell("G3", "请假天数")
     << inline_cell("H3", "加班小时数")
     << "</row>";

  std::size_t row_no = 4;
  for (const auto& row : in.rows) {
    const std::string p = "r=\"" + std::to_string(row_no) + "\"";
    os << "<row " << p << ">"
       << inline_cell("A" + std::to_string(row_no), row.employee_no)
       << inline_cell("B" + std::to_string(row_no), row.name)
       << inline_cell("C" + std::to_string(row_no), row.department_name)
       << num_cell("D" + std::to_string(row_no), std::to_string(row.expected_days))
       << num_cell("E" + std::to_string(row_no), std::to_string(row.late_days))
       << num_cell("F" + std::to_string(row_no), std::to_string(row.early_days))
       << num_cell("G" + std::to_string(row_no), std::to_string(row.leave_days))
       << num_cell("H" + std::to_string(row_no), fmt2(row.overtime_hours), 1)
       << "</row>";
    ++row_no;
  }
  os << "<row r=\"" << row_no << "\">"
     << inline_cell("A" + std::to_string(row_no), "合计")
     << num_cell("D" + std::to_string(row_no), std::to_string(in.total_expected_days))
     << num_cell("E" + std::to_string(row_no), std::to_string(in.total_late_days))
     << num_cell("F" + std::to_string(row_no), std::to_string(in.total_early_days))
     << num_cell("G" + std::to_string(row_no), std::to_string(in.total_leave_days))
     << num_cell("H" + std::to_string(row_no), fmt2(in.total_overtime_hours), 1)
     << "</row>";
  os << "</sheetData></worksheet>";
  return os.str();
}

const std::string kContentTypes =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
    "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
    "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
    "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
    "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>"
    "<Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"
    "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>"
    "</Types>";

const std::string kRootRels =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
    "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
    "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/>"
    "</Relationships>";

const std::string kWorkbook =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
    "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" "
    "xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">"
    "<sheets><sheet name=\"月报\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>";

const std::string kWorkbookRels =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
    "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
    "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/>"
    "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>"
    "</Relationships>";

const std::string kStyles =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
    "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
    "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts>"
    "<fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill>"
    "<fill><patternFill patternType=\"gray125\"/></fill></fills>"
    "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>"
    "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>"
    "<cellXfs count=\"2\">"
    "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>"
    "<xf numFmtId=\"2\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/>"
    "</cellXfs>"
    "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>"
    "</styleSheet>";

uint32_t crc32_of(const std::string& data) {
  static uint32_t table[256];
  static bool ready = false;
  if (!ready) {
    for (uint32_t i = 0; i < 256; ++i) {
      uint32_t c = i;
      for (int k = 0; k < 8; ++k) c = (c & 1U) ? (0xEDB88320U ^ (c >> 1)) : (c >> 1);
      table[i] = c;
    }
    ready = true;
  }
  uint32_t crc = 0xFFFFFFFFU;
  for (const unsigned char ch : data) crc = table[(crc ^ ch) & 0xFFU] ^ (crc >> 8);
  return crc ^ 0xFFFFFFFFU;
}

void put16(std::string& out, uint16_t v) {
  out.push_back(static_cast<char>(v & 0xFFU));
  out.push_back(static_cast<char>((v >> 8) & 0xFFU));
}

void put32(std::string& out, uint32_t v) {
  out.push_back(static_cast<char>(v & 0xFFU));
  out.push_back(static_cast<char>((v >> 8) & 0xFFU));
  out.push_back(static_cast<char>((v >> 16) & 0xFFU));
  out.push_back(static_cast<char>((v >> 24) & 0xFFU));
}

struct ZipEntry {
  std::string name;
  std::string data;
  uint32_t crc = 0;
  uint32_t offset = 0;
};

}  // namespace

std::string build_monthly_xlsx(const XlsxReportInput& input) {
  std::vector<ZipEntry> entries;
  entries.push_back({"[Content_Types].xml", kContentTypes, 0, 0});
  entries.push_back({"_rels/.rels", kRootRels, 0, 0});
  entries.push_back({"xl/workbook.xml", kWorkbook, 0, 0});
  entries.push_back({"xl/_rels/workbook.xml.rels", kWorkbookRels, 0, 0});
  entries.push_back({"xl/styles.xml", kStyles, 0, 0});
  entries.push_back({"xl/worksheets/sheet1.xml", sheet_xml(input), 0, 0});

  std::string out;
  out.reserve(8192);
  const uint16_t dos_time = 0;
  const uint16_t dos_date = static_cast<uint16_t>(((2026 - 1980) << 9) | (1 << 5) | 1);
  for (auto& e : entries) {
    e.crc = crc32_of(e.data);
    e.offset = static_cast<uint32_t>(out.size());
    put32(out, 0x04034b50U);
    put16(out, 20);  // version needed
    put16(out, 0);   // flags
    put16(out, 0);   // method: stored
    put16(out, dos_time);
    put16(out, dos_date);
    put32(out, e.crc);
    put32(out, static_cast<uint32_t>(e.data.size()));
    put32(out, static_cast<uint32_t>(e.data.size()));
    put16(out, static_cast<uint16_t>(e.name.size()));
    put16(out, 0);
    out += e.name;
    out += e.data;
  }
  const uint32_t cd_offset = static_cast<uint32_t>(out.size());
  for (const auto& e : entries) {
    put32(out, 0x02014b50U);
    put16(out, 20);  // version made by
    put16(out, 20);  // version needed
    put16(out, 0);   // flags
    put16(out, 0);   // method
    put16(out, dos_time);
    put16(out, dos_date);
    put32(out, e.crc);
    put32(out, static_cast<uint32_t>(e.data.size()));
    put32(out, static_cast<uint32_t>(e.data.size()));
    put16(out, static_cast<uint16_t>(e.name.size()));
    put16(out, 0);  // extra
    put16(out, 0);  // comment
    put16(out, 0);  // disk start
    put16(out, 0);  // internal attrs
    put32(out, 0);  // external attrs
    put32(out, e.offset);
    out += e.name;
  }
  const uint32_t cd_size = static_cast<uint32_t>(out.size()) - cd_offset;
  put32(out, 0x06054b50U);
  put16(out, 0);
  put16(out, 0);
  put16(out, static_cast<uint16_t>(entries.size()));
  put16(out, static_cast<uint16_t>(entries.size()));
  put32(out, cd_size);
  put32(out, cd_offset);
  put16(out, 0);
  return out;
}

}  // namespace att
