package com.gzadmission.repo;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.gzadmission.engine.DatasetVersion;
import com.gzadmission.engine.RunResult;
import com.gzadmission.model.Dataset;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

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
        Dataset base = new Dataset(
                new Dataset.Meta(year == null ? LocalDate.now().getYear() : year, null, "mysql",
                        LocalDateTime.now().toString(), null),
                juniors, seniors, students, plans, quals, preferences);
        return new Dataset(new Dataset.Meta(base.meta().year(), null, "mysql",
                base.meta().createdAt(), DatasetVersion.of(base)),
                juniors, seniors, students, plans, quals, preferences);
    }

    @Transactional
    public Dataset replaceAll(Dataset dataset) {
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
        jdbc.batchUpdate("INSERT INTO school (school_id, school_name, school_kind, senior_type, "
                        + "zhaosheng_batch, has_self_admission, has_quota_allocation, total_plan) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                schoolRows);

        List<Object[]> studentRows = new ArrayList<>();
        for (Dataset.Student s : dataset.students()) {
            studentRows.add(new Object[]{s.id(), s.name(), s.juniorId(), s.score(), s.tieNo()});
        }
        jdbc.batchUpdate("INSERT INTO student (student_id, student_name, junior_school_id, total_score, "
                + "tie_break_no) VALUES (?, ?, ?, ?, ?)", studentRows);

        List<Object[]> planRows = new ArrayList<>();
        for (Dataset.Plan p : dataset.plans()) {
            planRows.add(new Object[]{p.id(), p.year(), p.schoolId(), p.batch(), p.category(),
                    p.initialQuota(), p.controlLine(), p.quotaJuniorId(), null});
        }
        jdbc.batchUpdate("INSERT INTO admission_plan (plan_id, year, school_id, batch, category, "
                        + "initial_quota, control_line, quota_junior_id, transfer_to_plan) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                planRows);

        List<Object[]> qualRows = new ArrayList<>();
        for (Dataset.Qualification q : dataset.qualifications()) {
            String id = q.id() == null || q.id().isBlank()
                    ? "Q-" + q.studentId() + "-" + q.schoolId() : q.id();
            qualRows.add(new Object[]{id, q.year(), q.studentId(), q.schoolId(),
                    Boolean.TRUE.equals(q.qualified()) ? 1 : 0, q.rank()});
        }
        jdbc.batchUpdate("INSERT INTO self_admission_qualification (qual_id, year, student_id, school_id, "
                + "qualified, assessment_rank) VALUES (?, ?, ?, ?, ?, ?)", qualRows);

        List<Object[]> prefRows = new ArrayList<>();
        for (Dataset.Preference p : dataset.preferences()) {
            String id = p.id() == null || p.id().isBlank()
                    ? "PF-" + p.studentId() + "-" + p.batch() + "-" + p.order() : p.id();
            prefRows.add(new Object[]{id, p.year(), p.studentId(), p.batch(), p.order(), p.planId()});
        }
        jdbc.batchUpdate("INSERT INTO preference (pref_id, year, student_id, batch, pref_order, "
                + "target_plan_id) VALUES (?, ?, ?, ?, ?, ?)", prefRows);

        return load();
    }

    @Transactional
    public void saveRun(RunResult result, Dataset dataset) {
        jdbc.update("INSERT INTO simulation_run (run_id, created_at, year, control_line_L, first_tier_G1, "
                        + "tier_gap_delta, data_version, rule_snapshot, dataset_snapshot, max_batch, "
                        + "student_count, admitted_count, effective_total, admitted_total, violations, status) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                result.runId(), result.createdAt(), result.year(), result.params().L(), result.params().G1(),
                result.params().delta(), result.dataVersion(), json(result.params()), json(dataset),
                result.maxBatch(), result.stats().studentCount(), result.stats().admittedCount(),
                result.stats().effectiveTotal(), result.stats().admittedTotal(),
                result.violations().size(), "finished");

        List<Object[]> resultRows = new ArrayList<>();
        for (RunResult.Admission a : result.admissions()) {
            resultRows.add(new Object[]{result.runId() + "-" + a.studentId(), result.runId(), a.studentId(),
                    a.studentName(), a.planId(), a.schoolId(), a.batch(), a.prefOrder(), a.order(),
                    a.score(), a.tieNo()});
        }
        if (!resultRows.isEmpty()) {
            jdbc.batchUpdate("INSERT INTO admission_result (result_id, run_id, student_id, student_name, "
                            + "plan_id, school_id, batch, pref_order, placement_order, score, tie_break_no) "
                            + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    resultRows);
        }

        List<Object[]> logRows = new ArrayList<>();
        for (RunResult.PlacementLog log : result.logs()) {
            logRows.add(new Object[]{result.runId(), log.order(), log.studentId(), log.planId(),
                    log.type(), log.reason(), log.quotaBefore(), log.quotaAfter()});
        }
        if (!logRows.isEmpty()) {
            jdbc.batchUpdate("INSERT INTO placement_log (run_id, placement_order, student_id, plan_id, "
                            + "event_type, reason, quota_before, quota_after) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    logRows);
        }

        List<Object[]> transferRows = new ArrayList<>();
        for (RunResult.Transfer t : result.transfers()) {
            transferRows.add(new Object[]{result.runId() + "-T" + t.seq(), result.runId(), t.batch(),
                    t.fromPlanId(), t.toPlanId(), t.amount(), t.seq()});
        }
        if (!transferRows.isEmpty()) {
            jdbc.batchUpdate("INSERT INTO transfer_log (transfer_id, run_id, batch, from_plan_id, "
                            + "to_plan_id, amount, transfer_seq) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    transferRows);
        }
    }

    public List<Map<String, Object>> listRuns() {
        return jdbc.query("SELECT run_id, created_at, year, control_line_L, first_tier_G1, tier_gap_delta, "
                        + "data_version, max_batch, student_count, admitted_count, effective_total, "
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

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("JSON 序列化失败", e);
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
