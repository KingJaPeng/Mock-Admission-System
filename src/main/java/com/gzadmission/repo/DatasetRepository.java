package com.gzadmission.repo;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gzadmission.engine.DatasetVersion;
import com.gzadmission.engine.RunResult;
import com.gzadmission.model.Dataset;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/** 数据集与运行记录的 JDBC 持久化。 */
@Repository
public class DatasetRepository {

    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public DatasetRepository(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    public Dataset load() {
        List<Dataset.School> juniors = jdbc.query(
                "SELECT school_id, school_name, school_kind, senior_type, zhaosheng_batch, "
                        + "has_self_admission, has_quota_allocation, total_plan FROM school "
                        + "WHERE school_kind = 'junior' ORDER BY school_id",
                (rs, i) -> mapSchool(rs));
        List<Dataset.School> seniors = jdbc.query(
                "SELECT school_id, school_name, school_kind, senior_type, zhaosheng_batch, "
                        + "has_self_admission, has_quota_allocation, total_plan FROM school "
                        + "WHERE school_kind = 'senior' ORDER BY school_id",
                (rs, i) -> mapSchool(rs));
        List<Dataset.Student> students = jdbc.query(
                "SELECT student_id, student_name, junior_school_id, total_score, tie_break_no "
                        + "FROM student ORDER BY student_id",
                (rs, i) -> new Dataset.Student(rs.getString("student_id"), rs.getString("student_name"),
                        rs.getString("junior_school_id"), rs.getInt("total_score"), rs.getInt("tie_break_no")));
        List<Dataset.Plan> plans = jdbc.query(
                "SELECT plan_id, year, school_id, batch, category, initial_quota, control_line, quota_junior_id "
                        + "FROM admission_plan ORDER BY batch, school_id, plan_id",
                (rs, i) -> new Dataset.Plan(rs.getString("plan_id"), rs.getInt("year"),
                        rs.getString("school_id"), rs.getInt("batch"), rs.getString("category"),
                        rs.getInt("initial_quota"), rs.getInt("control_line"), rs.getString("quota_junior_id")));
        List<Dataset.Qualification> quals = jdbc.query(
                "SELECT qual_id, year, student_id, school_id, qualified, assessment_rank "
                        + "FROM self_admission_qualification ORDER BY year, school_id, assessment_rank",
                (rs, i) -> new Dataset.Qualification(rs.getString("qual_id"), rs.getInt("year"),
                        rs.getString("student_id"), rs.getString("school_id"),
                        rs.getInt("qualified") == 1, getIntOrNull(rs, "assessment_rank")));
        List<Dataset.Preference> preferences = jdbc.query(
                "SELECT pref_id, year, student_id, batch, pref_order, target_plan_id "
                        + "FROM preference ORDER BY student_id, batch, pref_order",
                (rs, i) -> new Dataset.Preference(rs.getString("pref_id"), rs.getInt("year"),
                        rs.getString("student_id"), rs.getInt("batch"), rs.getInt("pref_order"),
                        rs.getString("target_plan_id")));

        Integer year = jdbc.queryForObject("SELECT MAX(year) FROM admission_plan", Integer.class);
        List<String> editors = jdbc.query("SELECT last_edited_by FROM dataset_meta WHERE id = 1",
                (rs, i) -> rs.getString(1));
        String editedBy = editors.isEmpty() ? null : editors.get(0);
        Dataset base = new Dataset(
                new Dataset.Meta(year == null ? LocalDate.now().getYear() : year, null, "mysql",
                        LocalDateTime.now().toString(), null, editedBy),
                juniors, seniors, students, plans, quals, preferences);
        return new Dataset(new Dataset.Meta(base.meta().year(), null, "mysql",
                base.meta().createdAt(), DatasetVersion.of(base), editedBy),
                juniors, seniors, students, plans, quals, preferences);
    }

    @Transactional
    public void replaceAll(Dataset dataset) {
        jdbc.update("DELETE FROM preference");
        jdbc.update("DELETE FROM self_admission_qualification");
        jdbc.update("UPDATE admission_plan SET transfer_to_plan = NULL");
        jdbc.update("DELETE FROM admission_plan");
        jdbc.update("DELETE FROM student");
        jdbc.update("DELETE FROM school");

        List<Object[]> schoolRows = new ArrayList<>();
        for (Dataset.School j : dataset.juniors()) {
            schoolRows.add(new Object[]{j.id(), j.name(), "junior", null, null, 0, 0, 0});
        }
        for (Dataset.School s : dataset.seniors()) {
            schoolRows.add(new Object[]{s.id(), s.name(), "senior", s.type(), s.batch(),
                    s.hasSelf() ? 1 : 0, s.hasQuota() ? 1 : 0, s.totalPlan() == null ? 0 : s.totalPlan()});
        }
        batchInsert("INSERT INTO school (school_id, school_name, school_kind, senior_type, "
                + "zhaosheng_batch, has_self_admission, has_quota_allocation, total_plan) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?)", schoolRows);

        List<Object[]> studentRows = new ArrayList<>();
        for (Dataset.Student s : dataset.students()) {
            studentRows.add(new Object[]{s.id(), s.name(), s.juniorId(), s.score(), s.tieNo()});
        }
        batchInsert("INSERT INTO student (student_id, student_name, junior_school_id, total_score, "
                + "tie_break_no) VALUES (?, ?, ?, ?, ?)", studentRows);

        List<Object[]> planRows = new ArrayList<>();
        for (Dataset.Plan p : dataset.plans()) {
            planRows.add(new Object[]{p.id(), p.year(), p.schoolId(), p.batch(), p.category(),
                    p.initialQuota(), p.controlLine(), p.quotaJuniorId(), null});
        }
        batchInsert("INSERT INTO admission_plan (plan_id, year, school_id, batch, category, "
                + "initial_quota, control_line, quota_junior_id, transfer_to_plan) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", planRows);

        List<Object[]> qualRows = new ArrayList<>();
        for (Dataset.Qualification q : dataset.qualifications()) {
            String id = q.id() == null || q.id().isBlank()
                    ? "Q-" + q.studentId() + "-" + q.schoolId() : q.id();
            qualRows.add(new Object[]{id, q.year(), q.studentId(), q.schoolId(),
                    Boolean.TRUE.equals(q.qualified()) ? 1 : 0, q.rank()});
        }
        batchInsert("INSERT INTO self_admission_qualification (qual_id, year, student_id, school_id, "
                + "qualified, assessment_rank) VALUES (?, ?, ?, ?, ?, ?)", qualRows);

        List<Object[]> prefRows = new ArrayList<>();
        for (Dataset.Preference p : dataset.preferences()) {
            String id = p.id() == null || p.id().isBlank()
                    ? "PF-" + p.studentId() + "-" + p.batch() + "-" + p.order() : p.id();
            prefRows.add(new Object[]{id, p.year(), p.studentId(), p.batch(), p.order(), p.planId()});
        }
        batchInsert("INSERT INTO preference (pref_id, year, student_id, batch, pref_order, "
                + "target_plan_id) VALUES (?, ?, ?, ?, ?, ?)", prefRows);

        String editedBy = dataset.meta() == null ? null : dataset.meta().editedBy();
        if (editedBy != null && !editedBy.isBlank()) {
            jdbc.update("INSERT INTO dataset_meta (id, last_edited_by, last_edited_at) VALUES (1, ?, ?) "
                            + "ON DUPLICATE KEY UPDATE last_edited_by = VALUES(last_edited_by), "
                            + "last_edited_at = VALUES(last_edited_at)",
                    editedBy, LocalDateTime.now().toString());
        }
    }

    /** 异步运行：先落 running 记录，再在后台执行投档。 */
    public void insertRunningRun(String runId, RunResult.Params params, int maxBatch, Dataset dataset) {
        jdbc.update("INSERT INTO simulation_run (run_id, created_at, year, control_line_L, first_tier_G1, "
                        + "tier_gap_delta, data_version, edited_by, rule_snapshot, dataset_snapshot, max_batch, status) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running')",
                runId, LocalDateTime.now().toString(), params.year(), params.L(), params.G1(),
                params.delta(), DatasetVersion.of(dataset),
                dataset.meta() == null ? null : dataset.meta().editedBy(),
                json(params), compressJson(dataset), maxBatch);
    }

    @Transactional
    public void completeRun(RunResult result) {
        jdbc.update("UPDATE simulation_run SET student_count = ?, admitted_count = ?, effective_total = ?, "
                        + "admitted_total = ?, violations = ?, status = 'finished', result_snapshot = ? "
                        + "WHERE run_id = ?",
                result.stats().studentCount(), result.stats().admittedCount(),
                result.stats().effectiveTotal(), result.stats().admittedTotal(),
                result.violations().size(), compressJson(result), result.runId());

        List<Object[]> resultRows = new ArrayList<>();
        for (RunResult.Admission a : result.admissions()) {
            resultRows.add(new Object[]{result.runId() + "-" + a.studentId(), result.runId(), a.studentId(),
                    a.studentName(), a.planId(), a.schoolId(), a.batch(), a.prefOrder(), a.order(),
                    a.score(), a.tieNo()});
        }
        batchInsert("INSERT INTO admission_result (result_id, run_id, student_id, student_name, "
                + "plan_id, school_id, batch, pref_order, placement_order, score, tie_break_no) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", resultRows);

        List<Object[]> logRows = new ArrayList<>();
        for (RunResult.PlacementLog log : result.logs()) {
            logRows.add(new Object[]{result.runId(), log.order(), log.studentId(), log.planId(),
                    log.batch(), log.prefOrder(), log.type(), log.reason(), log.quotaBefore(),
                    log.quotaAfter()});
        }
        batchInsert("INSERT INTO placement_log (run_id, placement_order, student_id, plan_id, "
                + "batch, pref_order, event_type, reason, quota_before, quota_after) "
                + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", logRows);

        List<Object[]> transferRows = new ArrayList<>();
        for (RunResult.Transfer t : result.transfers()) {
            transferRows.add(new Object[]{result.runId() + "-T" + t.seq(), result.runId(), t.batch(),
                    t.fromPlanId(), t.toPlanId(), t.amount(), t.seq()});
        }
        batchInsert("INSERT INTO transfer_log (transfer_id, run_id, batch, from_plan_id, "
                + "to_plan_id, amount, transfer_seq) VALUES (?, ?, ?, ?, ?, ?, ?)", transferRows);
    }

    public void failRun(String runId, String message) {
        jdbc.update("UPDATE simulation_run SET status = 'failed', result_snapshot = ? WHERE run_id = ?",
                message == null ? "" : message.substring(0, Math.min(500, message.length())), runId);
    }

    public Map<String, Object> findRunStatus(String runId) {
        List<Map<String, Object>> rows = jdbc.query(
                "SELECT run_id, created_at, student_count, admitted_count, violations, status "
                        + "FROM simulation_run WHERE run_id = ?",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("runId", rs.getString("run_id"));
                    row.put("createdAt", rs.getString("created_at"));
                    row.put("studentCount", rs.getInt("student_count"));
                    row.put("admittedCount", rs.getInt("admitted_count"));
                    row.put("violations", rs.getInt("violations"));
                    row.put("status", rs.getString("status"));
                    return row;
                }, runId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** 返回已完成运行的完整 RunResult JSON；未完成或不存在时返回 null。 */
    public String findResultJson(String runId) {
        List<String[]> rows = jdbc.query(
                "SELECT status, result_snapshot FROM simulation_run WHERE run_id = ?",
                (rs, i) -> new String[]{rs.getString("status"), rs.getString("result_snapshot")}, runId);
        if (rows.isEmpty()) {
            return null;
        }
        String[] row = rows.get(0);
        if (!"finished".equals(row[0]) || row[1] == null || row[1].isBlank()) {
            return null;
        }
        return decompress(row[1]);
    }

    public List<Map<String, Object>> listRuns() {
        return jdbc.query("SELECT run_id, created_at, year, control_line_L, first_tier_G1, tier_gap_delta, "
                        + "data_version, edited_by, max_batch, student_count, admitted_count, effective_total, "
                        + "admitted_total, violations, status FROM simulation_run "
                        + "ORDER BY run_seq DESC LIMIT 50",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    int effective = rs.getInt("effective_total");
                    int admitted = rs.getInt("admitted_total");
                    row.put("runId", rs.getString("run_id"));
                    row.put("createdAt", rs.getString("created_at"));
                    row.put("year", rs.getInt("year"));
                    row.put("params", Map.of(
                            "year", rs.getInt("year"),
                            "L", rs.getInt("control_line_L"),
                            "G1", rs.getInt("first_tier_G1"),
                            "delta", rs.getInt("tier_gap_delta")));
                    row.put("dataVersion", rs.getString("data_version"));
                    row.put("editedBy", rs.getString("edited_by"));
                    row.put("maxBatch", rs.getInt("max_batch"));
                    row.put("admitted", rs.getInt("admitted_count"));
                    row.put("studentCount", rs.getInt("student_count"));
                    row.put("completionRate", effective > 0 ? admitted / (double) effective : 0);
                    row.put("violations", rs.getInt("violations"));
                    row.put("status", rs.getString("status"));
                    return row;
                });
    }

    public int countRuns() {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM simulation_run", Integer.class);
        return count == null ? 0 : count;
    }

    /** 单次运行的完整明细：运行信息 + 录取名单 + 投档日志 + 结转流水。 */
    public Map<String, Object> findRunDetail(String runId) {
        List<Map<String, Object>> runs = jdbc.query(
                "SELECT run_id, created_at, year, control_line_L, first_tier_G1, tier_gap_delta, "
                        + "data_version, edited_by, max_batch, student_count, admitted_count, effective_total, "
                        + "admitted_total, violations, status FROM simulation_run WHERE run_id = ?",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("runId", rs.getString("run_id"));
                    row.put("createdAt", rs.getString("created_at"));
                    row.put("year", rs.getInt("year"));
                    row.put("params", Map.of(
                            "year", rs.getInt("year"),
                            "L", rs.getInt("control_line_L"),
                            "G1", rs.getInt("first_tier_G1"),
                            "delta", rs.getInt("tier_gap_delta")));
                    row.put("dataVersion", rs.getString("data_version"));
                    row.put("editedBy", rs.getString("edited_by"));
                    row.put("maxBatch", rs.getInt("max_batch"));
                    row.put("studentCount", rs.getInt("student_count"));
                    row.put("admittedCount", rs.getInt("admitted_count"));
                    row.put("effectiveTotal", rs.getInt("effective_total"));
                    row.put("admittedTotal", rs.getInt("admitted_total"));
                    row.put("violations", rs.getInt("violations"));
                    row.put("status", rs.getString("status"));
                    return row;
                }, runId);
        if (runs.isEmpty()) {
            return null;
        }

        List<Map<String, Object>> admissions = jdbc.query(
                "SELECT ar.placement_order, ar.student_id, ar.student_name, ar.plan_id, ar.school_id, "
                        + "COALESCE(sc.school_name, ar.school_id) AS school_name, ar.batch, ar.pref_order, "
                        + "ar.score, ar.tie_break_no, p.category, p.quota_junior_id "
                        + "FROM admission_result ar "
                        + "LEFT JOIN school sc ON sc.school_id = ar.school_id "
                        + "LEFT JOIN admission_plan p ON p.plan_id = ar.plan_id "
                        + "WHERE ar.run_id = ? ORDER BY ar.placement_order",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("order", rs.getInt("placement_order"));
                    row.put("studentId", rs.getString("student_id"));
                    row.put("studentName", rs.getString("student_name"));
                    row.put("planId", rs.getString("plan_id"));
                    row.put("schoolId", rs.getString("school_id"));
                    row.put("schoolName", rs.getString("school_name"));
                    row.put("batch", rs.getInt("batch"));
                    row.put("prefOrder", rs.getInt("pref_order"));
                    row.put("score", rs.getInt("score"));
                    row.put("tieNo", rs.getInt("tie_break_no"));
                    row.put("category", rs.getString("category"));
                    row.put("quotaJuniorId", rs.getString("quota_junior_id"));
                    return row;
                }, runId);

        List<Map<String, Object>> logs = jdbc.query(
                "SELECT l.placement_order, l.student_id, l.plan_id, l.batch, l.pref_order, l.event_type, "
                        + "l.reason, l.quota_before, l.quota_after, sc.school_name "
                        + "FROM placement_log l "
                        + "LEFT JOIN admission_plan p ON p.plan_id = l.plan_id "
                        + "LEFT JOIN school sc ON sc.school_id = p.school_id "
                        + "WHERE l.run_id = ? ORDER BY l.log_id",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("order", rs.getInt("placement_order"));
                    row.put("studentId", rs.getString("student_id"));
                    row.put("planId", rs.getString("plan_id"));
                    row.put("batch", getIntOrNull(rs, "batch"));
                    row.put("prefOrder", getIntOrNull(rs, "pref_order"));
                    row.put("type", rs.getString("event_type"));
                    row.put("reason", rs.getString("reason"));
                    row.put("quotaBefore", rs.getInt("quota_before"));
                    row.put("quotaAfter", rs.getInt("quota_after"));
                    row.put("schoolName", rs.getString("school_name"));
                    return row;
                }, runId);

        List<Map<String, Object>> transfers = jdbc.query(
                "SELECT t.transfer_seq, t.batch, t.from_plan_id, t.to_plan_id, t.amount, "
                        + "ps.school_id AS from_school_id, ss.school_name AS from_school_name, "
                        + "pt.school_id AS to_school_id, st.school_name AS to_school_name "
                        + "FROM transfer_log t "
                        + "LEFT JOIN admission_plan ps ON ps.plan_id = t.from_plan_id "
                        + "LEFT JOIN school ss ON ss.school_id = ps.school_id "
                        + "LEFT JOIN admission_plan pt ON pt.plan_id = t.to_plan_id "
                        + "LEFT JOIN school st ON st.school_id = pt.school_id "
                        + "WHERE t.run_id = ? ORDER BY t.transfer_seq",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("seq", rs.getInt("transfer_seq"));
                    row.put("batch", rs.getInt("batch"));
                    row.put("fromPlanId", rs.getString("from_plan_id"));
                    row.put("toPlanId", rs.getString("to_plan_id"));
                    row.put("amount", rs.getInt("amount"));
                    row.put("fromSchoolId", rs.getString("from_school_id"));
                    row.put("fromSchoolName", rs.getString("from_school_name"));
                    row.put("toSchoolId", rs.getString("to_school_id"));
                    row.put("toSchoolName", rs.getString("to_school_name"));
                    return row;
                }, runId);

        Map<String, Object> detail = new LinkedHashMap<>(runs.get(0));
        detail.put("admissions", admissions);
        detail.put("logs", logs);
        detail.put("transfers", transfers);
        return detail;
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("JSON 序列化失败", e);
        }
    }

    /** 大数据集快照：JSON → GZIP → Base64，显著降低 simulation_run 存储压力。 */
    private String compressJson(Object value) {
        try {
            byte[] raw = objectMapper.writeValueAsBytes(value);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (GZIPOutputStream gzip = new GZIPOutputStream(out)) {
                gzip.write(raw);
            }
            return "gz:" + Base64.getEncoder().encodeToString(out.toByteArray());
        } catch (IOException e) {
            throw new IllegalStateException("JSON 压缩失败", e);
        }
    }

    private String decompress(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        if (!value.startsWith("gz:")) {
            return value;
        }
        byte[] compressed = Base64.getDecoder().decode(value.substring(3));
        try (GZIPInputStream gzip = new GZIPInputStream(new ByteArrayInputStream(compressed))) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int len;
            while ((len = gzip.read(buffer)) >= 0) {
                out.write(buffer, 0, len);
            }
            return out.toString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("JSON 解压失败", e);
        }
    }

    /** 分块写入，避免单次 batch 过大导致内存与网络包压力。 */
    private void batchInsert(String sql, List<Object[]> rows) {
        if (rows == null || rows.isEmpty()) {
            return;
        }
        int chunk = 1000;
        for (int from = 0; from < rows.size(); from += chunk) {
            int to = Math.min(from + chunk, rows.size());
            jdbc.batchUpdate(sql, rows.subList(from, to));
        }
    }

    private static Dataset.School mapSchool(ResultSet rs) throws SQLException {
        String kind = rs.getString("school_kind");
        if ("junior".equals(kind)) {
            return new Dataset.School(rs.getString("school_id"), rs.getString("school_name"), "junior",
                    null, null, false, false, 0);
        }
        return new Dataset.School(rs.getString("school_id"), rs.getString("school_name"), "senior",
                rs.getString("senior_type"), getIntOrNull(rs, "zhaosheng_batch"),
                rs.getInt("has_self_admission") == 1, rs.getInt("has_quota_allocation") == 1,
                rs.getInt("total_plan"));
    }

    private static Integer getIntOrNull(ResultSet rs, String column) throws SQLException {
        int value = rs.getInt(column);
        return rs.wasNull() ? null : value;
    }
}
