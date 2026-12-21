package com.gzadmission.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gzadmission.engine.RunResult;
import com.gzadmission.repo.DatasetRepository;
import com.gzadmission.web.ApiException;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** 统计输出 Excel 导出：分计划统计与录取明细。 */
@Service
public class RunExportService {

    private static final String[] PLAN_HEADERS = {
            "计划编号", "高中", "批次", "类别", "生源初中", "初始名额", "转入", "转出",
            "有效名额", "录取人数", "余额", "最低录取分", "末位考生", "末位分数", "末位志愿序号", "末位同分序号"
    };
    private static final int[] PLAN_WIDTHS = {12, 26, 6, 10, 16, 10, 8, 8, 10, 10, 8, 10, 14, 10, 12, 12};

    private static final String[] ADMISSION_HEADERS = {
            "投档顺序", "考生编号", "姓名", "初中", "总分", "同分序号", "批次", "计划", "高中", "志愿序号"
    };
    private static final int[] ADMISSION_WIDTHS = {10, 12, 10, 22, 8, 10, 6, 12, 24, 10};

    private final DatasetRepository repository;
    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public RunExportService(DatasetRepository repository, JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.repository = repository;
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    /** 分计划统计：每所高中各批次计划的初始/转入/转出/有效/录取/余额与末位考生。 */
    public byte[] planStats(String runId) {
        RunResult result = loadResult(runId);
        List<Object[]> rows = new ArrayList<>(result.planStats().size());
        for (RunResult.PlanStat stat : result.planStats()) {
            RunResult.LastAdmitted last = stat.lastAdmitted();
            rows.add(new Object[]{
                    stat.planId(), stat.schoolName(), stat.batch(), categoryLabel(stat.category()),
                    stat.quotaJuniorName() == null ? "—" : stat.quotaJuniorName(),
                    stat.initial(), stat.transferredIn(), stat.transferredOut(), stat.effective(),
                    stat.admitted(), stat.remaining(),
                    stat.minScore() == null ? "无" : stat.minScore(),
                    last == null ? "无" : last.studentId() + "（" + last.studentName() + "）",
                    last == null ? "无" : last.score(),
                    last == null ? "无" : last.prefOrder(),
                    last == null ? "无" : last.tieNo()
            });
        }
        return write("分计划统计", PLAN_HEADERS, PLAN_WIDTHS, rows);
    }

    /** 录取明细：按投档顺序列出全部录取记录。 */
    public byte[] admissions(String runId) {
        RunResult result = loadResult(runId);
        Map<String, String> schoolNames = schoolNames();
        List<Object[]> rows = new ArrayList<>(result.admissions().size());
        for (RunResult.Admission admission : result.admissions()) {
            rows.add(new Object[]{
                    admission.order(), admission.studentId(), admission.studentName(),
                    schoolNames.getOrDefault(admission.juniorId(), admission.juniorId()),
                    admission.score(), admission.tieNo(), admission.batch(), admission.planId(),
                    admission.schoolName(), admission.prefOrder()
            });
        }
        return write("录取明细", ADMISSION_HEADERS, ADMISSION_WIDTHS, rows);
    }

    private RunResult loadResult(String runId) {
        String json = repository.findResultJson(runId);
        if (json == null) {
            Map<String, Object> status = repository.findRunStatus(runId);
            if (status == null) {
                throw ApiException.notFound("运行记录不存在：" + runId);
            }
            throw ApiException.badRequest("运行尚未完成，当前状态：" + status.get("status"));
        }
        try {
            return objectMapper.readValue(json, RunResult.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("运行结果解析失败：" + e.getMessage(), e);
        }
    }

    private Map<String, String> schoolNames() {
        Map<String, String> names = new HashMap<>();
        jdbc.query("SELECT school_id, school_name FROM school", rs -> {
            names.put(rs.getString("school_id"), rs.getString("school_name"));
        });
        return names;
    }

    private static String categoryLabel(String category) {
        if ("self_admission".equals(category)) {
            return "自主招生";
        }
        if ("quota_allocation".equals(category)) {
            return "名额分配";
        }
        return "统招";
    }

    private static byte[] write(String sheetName, String[] headers, int[] widths, List<Object[]> rows) {
        try (SXSSFWorkbook workbook = new SXSSFWorkbook(200)) {
            workbook.setCompressTempFiles(true);
            Sheet sheet = workbook.createSheet(sheetName);
            CellStyle headerStyle = headerStyle(workbook);
            Row header = sheet.createRow(0);
            for (int i = 0; i < headers.length; i++) {
                Cell cell = header.createCell(i);
                cell.setCellValue(headers[i]);
                cell.setCellStyle(headerStyle);
                sheet.setColumnWidth(i, widths[i] * 256);
            }
            sheet.createFreezePane(0, 1);
            int rowIndex = 1;
            for (Object[] values : rows) {
                Row row = sheet.createRow(rowIndex++);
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
            sheet.setAutoFilter(new CellRangeAddress(0, Math.max(0, rowIndex - 1), 0, headers.length - 1));
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("导出 Excel 失败", e);
        }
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
}
