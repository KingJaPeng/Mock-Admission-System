package com.gzadmission.service;

import com.gzadmission.model.Dataset;
import com.gzadmission.web.ApiException;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.FormulaEvaluator;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

/**
 * 基础数据 Excel 导入导出。
 * 一个工作簿包含说明、学校、考生、招生计划、自招资格、志愿六张表。
 */
@Service
public class ExcelDataService {

    private static final String SHEET_INFO = "说明";
    private static final String SHEET_SCHOOL = "学校";
    private static final String SHEET_STUDENT = "考生";
    private static final String SHEET_PLAN = "招生计划";
    private static final String SHEET_QUAL = "自招资格";
    private static final String SHEET_PREF = "志愿";
    private static final DateTimeFormatter TIME_FORMAT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final int MAX_ROWS_PER_SHEET = 300_000;

    private static final String[] SCHOOL_HEADERS = {
            "学校编号", "学校名称", "学校类别", "高中类型", "统招批次",
            "是否自招", "是否名额分配", "总计划"
    };
    private static final String[] STUDENT_HEADERS = {
            "考生编号", "姓名", "初中编号", "总分", "同分序号"
    };
    private static final String[] PLAN_HEADERS = {
            "计划编号", "年度", "高中编号", "批次", "类别",
            "初始计划", "控制线", "名额初中编号"
    };
    private static final String[] QUAL_HEADERS = {
            "资格编号", "年度", "考生编号", "高中编号", "是否合格", "考核排名"
    };
    private static final String[] PREF_HEADERS = {
            "志愿编号", "年度", "考生编号", "批次", "志愿序号", "目标计划编号"
    };

    public byte[] export(Dataset dataset) {
        try (SXSSFWorkbook workbook = new SXSSFWorkbook(200)) {
            workbook.setCompressTempFiles(true);
            CellStyle headerStyle = headerStyle(workbook);
            writeInfo(workbook.createSheet(SHEET_INFO), dataset);
            writeSchools(workbook.createSheet(SHEET_SCHOOL), dataset, headerStyle);
            writeStudents(workbook.createSheet(SHEET_STUDENT), dataset, headerStyle);
            writePlans(workbook.createSheet(SHEET_PLAN), dataset, headerStyle);
            writeQualifications(workbook.createSheet(SHEET_QUAL), dataset, headerStyle);
            writePreferences(workbook.createSheet(SHEET_PREF), dataset, headerStyle);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("导出 Excel 失败", e);
        }
    }

    public Dataset read(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw ApiException.badRequest("请选择 Excel 文件");
        }
        if (file.getSize() > 50L * 1024 * 1024) {
            throw ApiException.badRequest("Excel 文件不能超过 50MB");
        }
        String filename = file.getOriginalFilename();
        if (filename != null) {
            String lower = filename.toLowerCase(Locale.ROOT);
            if (!lower.endsWith(".xlsx") && !lower.endsWith(".xls")) {
                throw ApiException.badRequest("只支持 .xlsx 或 .xls 文件");
            }
        }
        try (InputStream in = file.getInputStream(); Workbook workbook = WorkbookFactory.create(in)) {
            DataFormatter formatter = new DataFormatter();
            FormulaEvaluator evaluator = workbook.getCreationHelper().createFormulaEvaluator();
            List<Dataset.School> juniors = new ArrayList<>();
            List<Dataset.School> seniors = new ArrayList<>();
            readSchools(requireSheet(workbook, SHEET_SCHOOL), formatter, evaluator, juniors, seniors);
            List<Dataset.Student> students = readStudents(requireSheet(workbook, SHEET_STUDENT), formatter, evaluator);
            List<Dataset.Plan> plans = readPlans(requireSheet(workbook, SHEET_PLAN), formatter, evaluator);
            List<Dataset.Qualification> qualifications =
                    readQualifications(requireSheet(workbook, SHEET_QUAL), formatter, evaluator);
            List<Dataset.Preference> preferences =
                    readPreferences(requireSheet(workbook, SHEET_PREF), formatter, evaluator);
            int year = readYear(workbook, formatter, evaluator, plans);
            return new Dataset(
                    new Dataset.Meta(year, null, "excel", LocalDateTime.now().format(TIME_FORMAT), null, null),
                    juniors, seniors, students, plans, qualifications, preferences);
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw ApiException.badRequest("Excel 解析失败：" + e.getMessage());
        }
    }

    public Map<String, Object> summary(Dataset dataset) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("year", dataset.meta().year());
        body.put("juniorCount", dataset.juniors().size());
        body.put("seniorCount", dataset.seniors().size());
        body.put("studentCount", dataset.students().size());
        body.put("planCount", dataset.plans().size());
        body.put("qualificationCount", dataset.qualifications().size());
        body.put("preferenceCount", dataset.preferences().size());
        return body;
    }

    private static CellStyle headerStyle(Workbook workbook) {
        CellStyle style = workbook.createCellStyle();
        Font font = workbook.createFont();
        font.setBold(true);
        style.setFont(font);
        style.setFillForegroundColor(IndexedColors.GREY_25_PERCENT.getIndex());
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        return style;
    }

    private static void writeInfo(Sheet sheet, Dataset dataset) {
        sheet.setColumnWidth(0, 22 * 256);
        sheet.setColumnWidth(1, 70 * 256);
        writeRow(sheet, 0, "简化广州中考公办高中录取模拟系统");
        writeRow(sheet, 1, "导出时间", LocalDateTime.now().format(TIME_FORMAT));
        writeRow(sheet, 2, "数据年度", dataset.meta().year());
        writeRow(sheet, 3, "数据版本", dataset.meta().version());
        writeRow(sheet, 4, "说明", "请勿修改表头；编号列建议保持文本格式；导入会整体替换当前基础数据。");
        writeRow(sheet, 5, "工作表", "学校、考生、招生计划、自招资格、志愿");
    }

    private static void writeSchools(Sheet sheet, Dataset dataset, CellStyle headerStyle) {
        writeHeader(sheet, headerStyle, new int[]{14, 30, 10, 14, 10, 10, 14, 10}, SCHOOL_HEADERS);
        int rowIndex = 1;
        for (Dataset.School school : dataset.juniors()) {
            writeRow(sheet, rowIndex++, school.id(), school.name(), "初中", "", "", "否", "否", 0);
        }
        for (Dataset.School school : dataset.seniors()) {
            writeRow(sheet, rowIndex++, school.id(), school.name(), "高中",
                    typeLabel(school.type()), school.batch(),
                    boolLabel(school.hasSelf()), boolLabel(school.hasQuota()),
                    school.totalPlan() == null ? 0 : school.totalPlan());
        }
    }

    private static void writeStudents(Sheet sheet, Dataset dataset, CellStyle headerStyle) {
        writeHeader(sheet, headerStyle, new int[]{14, 18, 14, 10, 10}, STUDENT_HEADERS);
        int rowIndex = 1;
        for (Dataset.Student student : dataset.students()) {
            writeRow(sheet, rowIndex++, student.id(), student.name(), student.juniorId(),
                    student.score(), student.tieNo());
        }
    }

    private static void writePlans(Sheet sheet, Dataset dataset, CellStyle headerStyle) {
        writeHeader(sheet, headerStyle, new int[]{16, 10, 14, 10, 14, 12, 10, 16}, PLAN_HEADERS);
        int rowIndex = 1;
        for (Dataset.Plan plan : dataset.plans()) {
            writeRow(sheet, rowIndex++, plan.id(), plan.year(), plan.schoolId(), plan.batch(),
                    categoryLabel(plan.category()), plan.initialQuota(), plan.controlLine(),
                    plan.quotaJuniorId());
        }
    }

    private static void writeQualifications(Sheet sheet, Dataset dataset, CellStyle headerStyle) {
        writeHeader(sheet, headerStyle, new int[]{18, 10, 14, 14, 10, 10}, QUAL_HEADERS);
        int rowIndex = 1;
        for (Dataset.Qualification qualification : dataset.qualifications()) {
            writeRow(sheet, rowIndex++, qualification.id(), qualification.year(),
                    qualification.studentId(), qualification.schoolId(),
                    boolLabel(Boolean.TRUE.equals(qualification.qualified())), qualification.rank());
        }
    }

    private static void writePreferences(Sheet sheet, Dataset dataset, CellStyle headerStyle) {
        writeHeader(sheet, headerStyle, new int[]{18, 10, 14, 10, 10, 18}, PREF_HEADERS);
        int rowIndex = 1;
        for (Dataset.Preference preference : dataset.preferences()) {
            writeRow(sheet, rowIndex++, preference.id(), preference.year(), preference.studentId(),
                    preference.batch(), preference.order(), preference.planId());
        }
    }

    private static void writeHeader(Sheet sheet, CellStyle headerStyle, int[] widths, String[] headers) {
        Row row = sheet.createRow(0);
        for (int i = 0; i < headers.length; i++) {
            Cell cell = row.createCell(i);
            cell.setCellValue(headers[i]);
            cell.setCellStyle(headerStyle);
            sheet.setColumnWidth(i, widths[i] * 256);
        }
        sheet.createFreezePane(0, 1);
        sheet.setAutoFilter(new CellRangeAddress(0, 0, 0, headers.length - 1));
    }

    private static void writeRow(Sheet sheet, int rowIndex, Object... values) {
        Row row = sheet.createRow(rowIndex);
        for (int i = 0; i < values.length; i++) {
            Cell cell = row.createCell(i);
            Object value = values[i];
            if (value instanceof Number number) {
                cell.setCellValue(number.doubleValue());
            } else {
                cell.setCellValue(value == null ? "" : String.valueOf(value));
            }
        }
    }

    private static void readSchools(Sheet sheet, DataFormatter formatter, FormulaEvaluator evaluator,
                                    List<Dataset.School> juniors, List<Dataset.School> seniors) {
        Header header = Header.of(sheet, formatter, evaluator);
        header.require("学校编号", "学校名称", "学校类别");
        for (int r = 1; r <= sheet.getLastRowNum(); r++) {
            Row row = sheet.getRow(r);
            if (row == null || header.blank(row, "学校编号", "学校名称", "学校类别")) {
                continue;
            }
            String id = header.text(row, "学校编号");
            String name = header.text(row, "学校名称");
            String kind = header.text(row, "学校类别");
            if (isJunior(kind)) {
                juniors.add(new Dataset.School(id, name, "junior", null, null, false, false, 0));
            } else if (isSenior(kind)) {
                seniors.add(new Dataset.School(id, name, "senior",
                        nullIfBlank(mapType(header.text(row, "高中类型"))),
                        header.intOpt(row, "统招批次"),
                        header.bool(row, "是否自招"),
                        header.bool(row, "是否名额分配"),
                        value(header.intOpt(row, "总计划"))));
            } else {
                throw header.error(row, "学校类别", "必须是初中/高中或 junior/senior：" + kind);
            }
        }
    }

    private static List<Dataset.Student> readStudents(Sheet sheet, DataFormatter formatter,
                                                      FormulaEvaluator evaluator) {
        Header header = Header.of(sheet, formatter, evaluator);
        header.require("考生编号", "姓名", "初中编号", "总分", "同分序号");
        List<Dataset.Student> students = new ArrayList<>();
        for (int r = 1; r <= sheet.getLastRowNum(); r++) {
            Row row = sheet.getRow(r);
            if (row == null || header.blank(row, "考生编号", "姓名", "初中编号")) {
                continue;
            }
            students.add(new Dataset.Student(
                    header.text(row, "考生编号"),
                    header.text(row, "姓名"),
                    header.text(row, "初中编号"),
                    header.intVal(row, "总分"),
                    header.intVal(row, "同分序号")));
        }
        return students;
    }

    private static List<Dataset.Plan> readPlans(Sheet sheet, DataFormatter formatter,
                                                FormulaEvaluator evaluator) {
        Header header = Header.of(sheet, formatter, evaluator);
        header.require("计划编号", "年度", "高中编号", "批次", "类别", "初始计划", "控制线");
        List<Dataset.Plan> plans = new ArrayList<>();
        for (int r = 1; r <= sheet.getLastRowNum(); r++) {
            Row row = sheet.getRow(r);
            if (row == null || header.blank(row, "计划编号", "高中编号")) {
                continue;
            }
            plans.add(new Dataset.Plan(
                    header.text(row, "计划编号"),
                    header.intVal(row, "年度"),
                    header.text(row, "高中编号"),
                    header.intVal(row, "批次"),
                    mapCategory(header.text(row, "类别")),
                    header.intVal(row, "初始计划"),
                    header.intVal(row, "控制线"),
                    nullIfBlank(header.text(row, "名额初中编号"))));
        }
        return plans;
    }

    private static List<Dataset.Qualification> readQualifications(Sheet sheet, DataFormatter formatter,
                                                                  FormulaEvaluator evaluator) {
        Header header = Header.of(sheet, formatter, evaluator);
        header.require("资格编号", "年度", "考生编号", "高中编号", "是否合格");
        List<Dataset.Qualification> qualifications = new ArrayList<>();
        for (int r = 1; r <= sheet.getLastRowNum(); r++) {
            Row row = sheet.getRow(r);
            if (row == null || header.blank(row, "资格编号", "考生编号", "高中编号")) {
                continue;
            }
            qualifications.add(new Dataset.Qualification(
                    header.text(row, "资格编号"),
                    header.intVal(row, "年度"),
                    header.text(row, "考生编号"),
                    header.text(row, "高中编号"),
                    header.bool(row, "是否合格"),
                    header.intOpt(row, "考核排名")));
        }
        return qualifications;
    }

    private static List<Dataset.Preference> readPreferences(Sheet sheet, DataFormatter formatter,
                                                            FormulaEvaluator evaluator) {
        Header header = Header.of(sheet, formatter, evaluator);
        header.require("志愿编号", "年度", "考生编号", "批次", "志愿序号", "目标计划编号");
        List<Dataset.Preference> preferences = new ArrayList<>();
        for (int r = 1; r <= sheet.getLastRowNum(); r++) {
            Row row = sheet.getRow(r);
            if (row == null || header.blank(row, "志愿编号", "考生编号", "目标计划编号")) {
                continue;
            }
            preferences.add(new Dataset.Preference(
                    header.text(row, "志愿编号"),
                    header.intVal(row, "年度"),
                    header.text(row, "考生编号"),
                    header.intVal(row, "批次"),
                    header.intVal(row, "志愿序号"),
                    header.text(row, "目标计划编号")));
        }
        return preferences;
    }

    private static int readYear(Workbook workbook, DataFormatter formatter, FormulaEvaluator evaluator,
                                List<Dataset.Plan> plans) {
        Sheet info = findSheet(workbook, SHEET_INFO);
        if (info != null) {
            for (int r = 0; r <= info.getLastRowNum(); r++) {
                Row row = info.getRow(r);
                if (row == null) {
                    continue;
                }
                Cell label = row.getCell(0);
                if (label != null && "数据年度".equals(formatter.formatCellValue(label, evaluator).trim())) {
                    Cell value = row.getCell(1);
                    String text = value == null ? "" : formatter.formatCellValue(value, evaluator).trim();
                    try {
                        return (int) Double.parseDouble(text);
                    } catch (NumberFormatException ignored) {
                        // 回退到计划年度
                    }
                }
            }
        }
        return plans.stream().map(Dataset.Plan::year).filter(Objects::nonNull)
                .max(Integer::compareTo).orElse(LocalDate.now().getYear());
    }

    private static Sheet requireSheet(Workbook workbook, String name) {
        Sheet sheet = findSheet(workbook, name);
        if (sheet == null) {
            throw ApiException.badRequest("Excel 缺少工作表：" + name);
        }
        if (sheet.getLastRowNum() > MAX_ROWS_PER_SHEET) {
            throw ApiException.badRequest("工作表【" + name + "】行数超过 " + MAX_ROWS_PER_SHEET
                    + "，请使用数据生成器或分批导入");
        }
        return sheet;
    }

    private static Sheet findSheet(Workbook workbook, String name) {
        for (int i = 0; i < workbook.getNumberOfSheets(); i++) {
            if (workbook.getSheetName(i).trim().equals(name)) {
                return workbook.getSheetAt(i);
            }
        }
        return null;
    }

    private static boolean isJunior(String kind) {
        String value = kind == null ? "" : kind.trim();
        return "初中".equals(value) || "junior".equalsIgnoreCase(value) || "J".equalsIgnoreCase(value);
    }

    private static boolean isSenior(String kind) {
        String value = kind == null ? "" : kind.trim();
        return "高中".equals(value) || "senior".equalsIgnoreCase(value) || "S".equalsIgnoreCase(value);
    }

    private static String mapType(String raw) {
        if (raw == null) {
            return null;
        }
        String value = raw.trim();
        if ("示范性".equals(value) || "demonstration".equalsIgnoreCase(value)) {
            return "demonstration";
        }
        if ("非示范性".equals(value) || "non_demonstration".equalsIgnoreCase(value)) {
            return "non_demonstration";
        }
        return value;
    }

    private static String mapCategory(String raw) {
        String value = raw == null ? "" : raw.trim();
        if ("自主招生".equals(value) || "self_admission".equalsIgnoreCase(value) || "self".equalsIgnoreCase(value)) {
            return "self_admission";
        }
        if ("名额分配".equals(value) || "quota_allocation".equalsIgnoreCase(value) || "quota".equalsIgnoreCase(value)) {
            return "quota_allocation";
        }
        if ("统招".equals(value) || "unified".equalsIgnoreCase(value) || "uniform".equalsIgnoreCase(value)) {
            return "unified";
        }
        return value;
    }

    private static String typeLabel(String type) {
        if ("demonstration".equals(type)) {
            return "示范性";
        }
        if ("non_demonstration".equals(type)) {
            return "非示范性";
        }
        return type == null ? "" : type;
    }

    private static String categoryLabel(String category) {
        if ("self_admission".equals(category)) {
            return "自主招生";
        }
        if ("quota_allocation".equals(category)) {
            return "名额分配";
        }
        if ("unified".equals(category)) {
            return "统招";
        }
        return category == null ? "" : category;
    }

    private static String boolLabel(boolean value) {
        return value ? "是" : "否";
    }

    private static String nullIfBlank(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static int value(Integer value) {
        return value == null ? 0 : value;
    }

    /** 表头与单元格读取辅助，统一处理格式化和行号错误。 */
    private static final class Header {

        private final Sheet sheet;
        private final Map<String, Integer> columns = new HashMap<>();
        private final DataFormatter formatter;
        private final FormulaEvaluator evaluator;

        private Header(Sheet sheet, DataFormatter formatter, FormulaEvaluator evaluator) {
            this.sheet = sheet;
            this.formatter = formatter;
            this.evaluator = evaluator;
        }

        static Header of(Sheet sheet, DataFormatter formatter, FormulaEvaluator evaluator) {
            Row row = sheet.getRow(0);
            if (row == null) {
                throw ApiException.badRequest("工作表【" + sheet.getSheetName() + "】缺少表头");
            }
            Header header = new Header(sheet, formatter, evaluator);
            for (int i = 0; i < row.getLastCellNum(); i++) {
                Cell cell = row.getCell(i);
                if (cell == null) {
                    continue;
                }
                String name = formatter.formatCellValue(cell, evaluator)
                        .replace("\uFEFF", "").trim();
                if (!name.isEmpty()) {
                    header.columns.put(name, i);
                }
            }
            return header;
        }

        void require(String... names) {
            List<String> missing = new ArrayList<>();
            for (String name : names) {
                if (!columns.containsKey(name)) {
                    missing.add(name);
                }
            }
            if (!missing.isEmpty()) {
                throw ApiException.badRequest("工作表【" + sheet.getSheetName() + "】缺少列："
                        + String.join("、", missing));
            }
        }

        String text(Row row, String name) {
            Integer index = columns.get(name);
            if (index == null) {
                return "";
            }
            Cell cell = row.getCell(index);
            return cell == null ? "" : formatter.formatCellValue(cell, evaluator).trim();
        }

        int intVal(Row row, String name) {
            String value = text(row, name).replace(",", "").replace("，", "");
            if (value.isEmpty()) {
                throw error(row, name, "不能为空");
            }
            try {
                double number = Double.parseDouble(value);
                if (number != Math.rint(number)) {
                    throw new NumberFormatException();
                }
                return (int) number;
            } catch (NumberFormatException e) {
                throw error(row, name, "必须为整数：" + value);
            }
        }

        Integer intOpt(Row row, String name) {
            return text(row, name).isEmpty() ? null : intVal(row, name);
        }

        boolean bool(Row row, String name) {
            String value = text(row, name);
            if (value.isEmpty()) {
                return false;
            }
            String lower = value.toLowerCase(Locale.ROOT);
            if ("是".equals(value) || "true".equals(lower) || "1".equals(lower)
                    || "y".equals(lower) || "yes".equals(lower)) {
                return true;
            }
            if ("否".equals(value) || "false".equals(lower) || "0".equals(lower)
                    || "n".equals(lower) || "no".equals(lower)) {
                return false;
            }
            throw error(row, name, "必须是 是/否 或 true/false：" + value);
        }

        boolean blank(Row row, String... names) {
            for (String name : names) {
                if (!text(row, name).isEmpty()) {
                    return false;
                }
            }
            return true;
        }

        ApiException error(Row row, String name, String reason) {
            return ApiException.badRequest("工作表【" + sheet.getSheetName() + "】第 "
                    + (row.getRowNum() + 1) + " 行“" + name + "”" + reason);
        }
    }
}
