package com.gzadmission.service;

import com.gzadmission.web.ApiException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ThreadLocalRandom;

/** 学生端：注册、登录、分数生成、志愿填报与录取结果查询。 */
@Service
public class StudentPortalService {

    private static final Map<Integer, Integer> BATCH_MAX_PREF = Map.of(1, 1, 2, 3, 3, 6, 4, 6);
    private static final Map<Integer, String> BATCH_CATEGORY = Map.of(
            1, "self_admission", 2, "quota_allocation", 3, "unified", 4, "unified");
    private static final Map<Integer, String> BATCH_LABEL = Map.of(
            1, "第一批 · 自主招生", 2, "第二批 · 名额分配",
            3, "第三批 · 统招", 4, "第四批 · 统招");
    private static final long SESSION_TTL_MS = 2 * 60 * 60 * 1000L;

    private final JdbcTemplate jdbc;
    private final PasswordService passwordService;
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    public StudentPortalService(JdbcTemplate jdbc, PasswordService passwordService) {
        this.jdbc = jdbc;
        this.passwordService = passwordService;
    }

    public record RegisterRequest(String studentNo, String name, String password, String juniorSchoolId) {
    }

    public record LoginRequest(String studentNo, String password) {
    }

    public record PreferenceInput(Integer batch, Integer order, String planId) {
    }

    public record Session(String token, String studentId, String studentNo, String studentName,
                          String juniorSchoolId, String juniorSchoolName, long expiresAt) {
    }

    private record PlanRow(String planId, String schoolId, String schoolName, int batch,
                           String category, int controlLine, String quotaJuniorId, int schoolBatch) {
    }

    public List<Map<String, Object>> juniorSchools() {
        return jdbc.query("SELECT school_id, school_name FROM school "
                        + "WHERE school_kind = 'junior' ORDER BY school_id",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("id", rs.getString("school_id"));
                    row.put("name", rs.getString("school_name"));
                    return row;
                });
    }

    public Map<String, Object> register(RegisterRequest request) {
        if (request == null) {
            throw ApiException.badRequest("注册信息不能为空");
        }
        String studentNo = PasswordService.normalizeStudentNo(request.studentNo());
        String name = PasswordService.normalizeName(request.name());
        String schoolId = request.juniorSchoolId() == null ? "" : request.juniorSchoolId().trim();
        String password = request.password() == null ? "" : request.password();

        if (studentNo.isEmpty()) {
            throw ApiException.badRequest("请填写学号");
        }
        if (studentNo.length() > 32) {
            throw ApiException.badRequest("学号长度不能超过 32 个字符");
        }
        if (name.isEmpty()) {
            throw ApiException.badRequest("请填写姓名");
        }
        if (name.length() > 50) {
            throw ApiException.badRequest("姓名长度不能超过 50 个字符");
        }
        if (schoolId.isEmpty()) {
            throw ApiException.badRequest("请选择所属初中");
        }
        if (password.length() < 6 || password.length() > 64) {
            throw ApiException.badRequest("密码长度需为 6–64 个字符");
        }
        String schoolName = juniorSchoolName(schoolId);
        if (schoolName == null) {
            throw ApiException.badRequest("所属初中不存在，请重新选择");
        }
        if (studentNoExists(studentNo)) {
            throw ApiException.badRequest("学号 " + studentNo + " 已被注册，请直接登录或更换学号");
        }
        if (nameExists(schoolId, name)) {
            throw ApiException.badRequest("该初中已存在同名账号「" + name + "」，请核对姓名或联系管理员");
        }

        String passwordHash = passwordService.hash(password);
        String studentId = null;
        for (int attempt = 0; attempt < 5 && studentId == null; attempt++) {
            String candidate = nextStudentId();
            try {
                jdbc.update("INSERT INTO student_account (student_no, student_id, junior_school_id, "
                                + "student_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                        studentNo, candidate, schoolId, name, passwordHash, LocalDateTime.now().toString());
                studentId = candidate;
            } catch (DuplicateKeyException ex) {
                if (studentNoExists(studentNo)) {
                    throw ApiException.badRequest("学号 " + studentNo + " 已被注册，请直接登录或更换学号");
                }
                if (nameExists(schoolId, name)) {
                    throw ApiException.badRequest("该初中已存在同名账号「" + name + "」，请核对姓名或联系管理员");
                }
                // 并发生成内部编号时可能撞号，重新取号后再试
            }
        }
        if (studentId == null) {
            throw ApiException.badRequest("注册失败，请稍后重试");
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("ok", true);
        result.put("message", "注册成功，请登录");
        result.put("studentNo", studentNo);
        result.put("studentName", name);
        result.put("juniorSchoolId", schoolId);
        result.put("studentId", studentId);
        return result;
    }

    /** 与既有考生编号保持一致：取考生表与学生账号表中 S 编号的最大值 +1。 */
    private String nextStudentId() {
        Integer max = jdbc.queryForObject(
                "SELECT COALESCE(MAX(n), 0) FROM ("
                        + "SELECT CAST(SUBSTRING(student_id, 2) AS UNSIGNED) AS n FROM student "
                        + "WHERE student_id REGEXP '^S[0-9]+$' "
                        + "UNION ALL "
                        + "SELECT CAST(SUBSTRING(student_id, 2) AS UNSIGNED) AS n FROM student_account "
                        + "WHERE student_id REGEXP '^S[0-9]+$'"
                        + ") t", Integer.class);
        int next = (max == null ? 0 : max) + 1;
        return String.format("S%05d", next);
    }

    private boolean studentNoExists(String studentNo) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM student_account WHERE student_no = ?",
                Integer.class, studentNo);
        return count != null && count > 0;
    }

    private boolean nameExists(String schoolId, String name) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM student_account WHERE junior_school_id = ? AND student_name = ?",
                Integer.class, schoolId, name);
        return count != null && count > 0;
    }

    public Map<String, Object> login(LoginRequest request) {
        if (request == null) {
            throw ApiException.badRequest("登录信息不能为空");
        }
        String studentNo = PasswordService.normalizeStudentNo(request.studentNo());
        String password = request.password() == null ? "" : request.password();
        if (studentNo.isEmpty() || password.isEmpty()) {
            throw ApiException.badRequest("请填写学号和密码");
        }

        List<Map<String, Object>> accounts = jdbc.query(
                "SELECT student_id, student_no, student_name, junior_school_id, password_hash "
                        + "FROM student_account WHERE student_no = ? ORDER BY account_id",
                (rs, i) -> {
                    Map<String, Object> row = new HashMap<>();
                    row.put("studentId", rs.getString("student_id"));
                    row.put("studentNo", rs.getString("student_no"));
                    row.put("studentName", rs.getString("student_name"));
                    row.put("juniorSchoolId", rs.getString("junior_school_id"));
                    row.put("passwordHash", rs.getString("password_hash"));
                    return row;
                }, studentNo);

        List<Map<String, Object>> matched = accounts.stream()
                .filter(row -> passwordService.matches(password, (String) row.get("passwordHash")))
                .toList();
        if (matched.isEmpty()) {
            throw ApiException.unauthorized("学号或密码不正确");
        }
        if (matched.size() > 1) {
            throw ApiException.badRequest("该学号存在多个账号，请联系管理员处理");
        }
        Map<String, Object> account = matched.get(0);
        String schoolId = (String) account.get("juniorSchoolId");
        String schoolName = juniorSchoolName(schoolId);
        if (schoolName == null) {
            throw ApiException.badRequest("账号所属初中不存在，请联系管理员处理");
        }
        String token = UUID.randomUUID().toString();
        Session session = new Session(token, (String) account.get("studentId"),
                (String) account.get("studentNo"), (String) account.get("studentName"),
                schoolId, schoolName, System.currentTimeMillis() + SESSION_TTL_MS);
        sessions.put(token, session);

        Map<String, Object> student = studentInfo(session, null, null);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("token", token);
        result.put("student", student);
        result.put("expiresIn", SESSION_TTL_MS / 1000);
        return result;
    }

    public Map<String, Object> context(String token) {
        Session session = require(token);
        int year = currentYear();
        Map<String, Object> studentRow = studentRow(session.studentId());
        Integer score = studentRow == null ? null : (Integer) studentRow.get("score");
        Integer tieNo = studentRow == null ? null : (Integer) studentRow.get("tieNo");

        Set<String> qualifiedSchoolIds = new HashSet<>();
        jdbc.query("SELECT school_id FROM self_admission_qualification "
                        + "WHERE year = ? AND student_id = ? AND qualified = 1",
                rs -> {
                    qualifiedSchoolIds.add(rs.getString("school_id"));
                }, year, session.studentId());

        List<PlanRow> plans = jdbc.query(
                "SELECT p.plan_id, p.school_id, s.school_name, p.batch, p.category, "
                        + "p.control_line, p.quota_junior_id, s.zhaosheng_batch "
                        + "FROM admission_plan p JOIN school s ON s.school_id = p.school_id "
                        + "WHERE p.year = ? ORDER BY p.batch, p.control_line DESC, s.school_name, p.plan_id",
                (rs, i) -> new PlanRow(rs.getString("plan_id"), rs.getString("school_id"),
                        rs.getString("school_name"), rs.getInt("batch"), rs.getString("category"),
                        rs.getInt("control_line"), rs.getString("quota_junior_id"),
                        rs.getInt("zhaosheng_batch")), year);

        List<Map<String, Object>> batches = new ArrayList<>();
        for (int batch = 1; batch <= 4; batch++) {
            List<Map<String, Object>> batchPlans = new ArrayList<>();
            for (PlanRow plan : plans) {
                if (plan.batch() != batch || !eligible(plan, batch, session, qualifiedSchoolIds)) {
                    continue;
                }
                Map<String, Object> item = new LinkedHashMap<>();
                item.put("planId", plan.planId());
                item.put("schoolId", plan.schoolId());
                item.put("schoolName", plan.schoolName());
                item.put("batch", plan.batch());
                item.put("category", plan.category());
                item.put("controlLine", plan.controlLine());
                item.put("quotaJuniorId", plan.quotaJuniorId());
                batchPlans.add(item);
            }
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("batch", batch);
            item.put("label", BATCH_LABEL.get(batch));
            item.put("maxPref", BATCH_MAX_PREF.get(batch));
            item.put("plans", batchPlans);
            batches.add(item);
        }

        List<Map<String, Object>> preferences = preferenceRows(session, year);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("student", studentInfo(session, score, tieNo));
        result.put("hasScore", score != null);
        result.put("score", score);
        result.put("tieNo", tieNo);
        result.put("year", year);
        result.put("batches", batches);
        result.put("preferences", preferences);
        result.put("qualifiedSchoolIds", qualifiedSchoolIds);
        return result;
    }

    /** 查看分数：数据库没有分数时随机生成并写入考生表。 */
    public synchronized Map<String, Object> ensureScore(String token) {
        Session session = require(token);
        Map<String, Object> existing = studentRow(session.studentId());
        if (existing != null) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("score", existing.get("score"));
            result.put("tieNo", existing.get("tieNo"));
            result.put("generated", false);
            return result;
        }

        for (int attempt = 0; attempt < 6; attempt++) {
            int score = ThreadLocalRandom.current().nextInt(450, 781);
            Integer maxTie = jdbc.queryForObject(
                    "SELECT COALESCE(MAX(tie_break_no), 0) FROM student WHERE total_score = ?",
                    Integer.class, score);
            int tieNo = (maxTie == null ? 0 : maxTie) + 1;
            try {
                jdbc.update("INSERT INTO student (student_id, student_name, junior_school_id, "
                                + "total_score, tie_break_no) VALUES (?, ?, ?, ?, ?)",
                        session.studentId(), session.studentName(), session.juniorSchoolId(), score, tieNo);
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("score", score);
                result.put("tieNo", tieNo);
                result.put("generated", true);
                return result;
            } catch (DuplicateKeyException ignored) {
                // 同分序号被并发占用时换一个分数重试
            }
        }
        throw ApiException.badRequest("分数生成失败，请稍后重试");
    }

    @Transactional
    public List<Map<String, Object>> savePreferences(String token, List<PreferenceInput> inputs) {
        Session session = require(token);
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM student WHERE student_id = ?", Integer.class, session.studentId());
        if (count == null || count == 0) {
            throw ApiException.badRequest("请先点击“查看分数”，再填报志愿");
        }
        int year = currentYear();
        List<PreferenceInput> list = inputs == null ? List.of() : inputs;
        if (list.size() > 16) {
            throw ApiException.badRequest("志愿数量超出上限");
        }

        Map<String, PlanRow> plans = new HashMap<>();
        jdbc.query("SELECT p.plan_id, p.school_id, s.school_name, p.batch, p.category, "
                        + "p.control_line, p.quota_junior_id, s.zhaosheng_batch "
                        + "FROM admission_plan p JOIN school s ON s.school_id = p.school_id "
                        + "WHERE p.year = ?",
                rs -> {
                    PlanRow plan = new PlanRow(rs.getString("plan_id"), rs.getString("school_id"),
                            rs.getString("school_name"), rs.getInt("batch"), rs.getString("category"),
                            rs.getInt("control_line"), rs.getString("quota_junior_id"),
                            rs.getInt("zhaosheng_batch"));
                    plans.put(plan.planId(), plan);
                }, year);

        Set<String> qualifiedSchoolIds = new HashSet<>();
        jdbc.query("SELECT school_id FROM self_admission_qualification "
                        + "WHERE year = ? AND student_id = ? AND qualified = 1",
                rs -> {
                    qualifiedSchoolIds.add(rs.getString("school_id"));
                }, year, session.studentId());

        Set<String> slots = new HashSet<>();
        Set<String> usedPlans = new HashSet<>();
        List<PreferenceInput> normalized = new ArrayList<>();
        for (PreferenceInput input : list) {
            if (input == null || input.batch() == null || input.order() == null
                    || PasswordService.isBlank(input.planId())) {
                throw ApiException.badRequest("志愿数据不完整");
            }
            int batch = input.batch();
            int order = input.order();
            Integer max = BATCH_MAX_PREF.get(batch);
            if (max == null || order < 1 || order > max) {
                throw ApiException.badRequest("批次或志愿序号非法：" + batch + "-" + order);
            }
            PlanRow plan = plans.get(input.planId());
            if (plan == null) {
                throw ApiException.badRequest("志愿引用的招生计划不存在：" + input.planId());
            }
            if (plan.batch() != batch) {
                throw ApiException.badRequest("志愿批次与计划批次不一致：" + input.planId());
            }
            if (!BATCH_CATEGORY.get(batch).equals(plan.category())) {
                throw ApiException.badRequest("志愿类别与批次不匹配：" + input.planId());
            }
            if (!slots.add(batch + "|" + order)) {
                throw ApiException.badRequest("同批次志愿序号重复：" + batch + "-" + order);
            }
            if (!usedPlans.add(input.planId())) {
                throw ApiException.badRequest("同一计划不能重复填报：" + input.planId());
            }
            if (batch == 1) {
                if (!qualifiedSchoolIds.contains(plan.schoolId())) {
                    throw ApiException.badRequest("你没有 " + plan.schoolName() + " 的自主招生资格");
                }
                if (plan.schoolBatch() != 3) {
                    throw ApiException.badRequest("自主招生计划必须属于第三批高中");
                }
            } else if (batch == 2) {
                if (!session.juniorSchoolId().equals(plan.quotaJuniorId())) {
                    throw ApiException.badRequest("该名额分配计划不属于你的初中");
                }
                if (plan.schoolBatch() != 3) {
                    throw ApiException.badRequest("名额分配计划必须属于第三批高中");
                }
            } else if (plan.schoolBatch() != batch) {
                throw ApiException.badRequest("统招计划与高中统招批次不一致：" + input.planId());
            }
            normalized.add(new PreferenceInput(batch, order, input.planId().trim()));
        }

        jdbc.update("DELETE FROM preference WHERE year = ? AND student_id = ?", year, session.studentId());
        if (!normalized.isEmpty()) {
            List<Object[]> rows = new ArrayList<>();
            for (PreferenceInput input : normalized) {
                String prefId = "PF-" + session.studentId() + "-" + input.batch() + "-" + input.order();
                rows.add(new Object[]{prefId, year, session.studentId(), input.batch(),
                        input.order(), input.planId()});
            }
            jdbc.batchUpdate("INSERT INTO preference (pref_id, year, student_id, batch, pref_order, "
                    + "target_plan_id) VALUES (?, ?, ?, ?, ?, ?)", rows);
        }
        return preferenceRows(session, year);
    }

    public List<Map<String, Object>> preferences(String token) {
        Session session = require(token);
        return preferenceRows(session, currentYear());
    }

    public Map<String, Object> result(String token) {
        Session session = require(token);
        List<Map<String, Object>> runs = jdbc.query(
                "SELECT run_id, created_at FROM simulation_run WHERE status = 'finished' "
                        + "ORDER BY run_seq DESC LIMIT 1",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("runId", rs.getString("run_id"));
                    row.put("createdAt", rs.getString("created_at"));
                    return row;
                });
        Map<String, Object> result = new LinkedHashMap<>();
        if (runs.isEmpty()) {
            result.put("hasRun", false);
            result.put("admitted", false);
            result.put("message", "暂无已完成的投档，请等待管理员运行");
            return result;
        }
        Map<String, Object> run = runs.get(0);
        result.put("hasRun", true);
        result.put("runId", run.get("runId"));
        result.put("runCreatedAt", run.get("createdAt"));

        List<Map<String, Object>> admissions = jdbc.query(
                "SELECT ar.batch, ar.pref_order, ar.plan_id, ar.school_id, ar.score, ar.tie_break_no, "
                        + "ar.placement_order, s.school_name, p.category, p.control_line "
                        + "FROM admission_result ar "
                        + "JOIN school s ON s.school_id = ar.school_id "
                        + "LEFT JOIN admission_plan p ON p.plan_id = ar.plan_id "
                        + "WHERE ar.run_id = ? AND ar.student_id = ? LIMIT 1",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("batch", rs.getInt("batch"));
                    row.put("prefOrder", rs.getInt("pref_order"));
                    row.put("planId", rs.getString("plan_id"));
                    row.put("schoolId", rs.getString("school_id"));
                    row.put("schoolName", rs.getString("school_name"));
                    row.put("score", rs.getInt("score"));
                    row.put("tieNo", rs.getInt("tie_break_no"));
                    row.put("placementOrder", rs.getInt("placement_order"));
                    row.put("category", rs.getString("category"));
                    row.put("controlLine", rs.getObject("control_line"));
                    return row;
                }, run.get("runId"), session.studentId());
        if (admissions.isEmpty()) {
            result.put("admitted", false);
            result.put("message", "最近一次投档未录取");
        } else {
            Map<String, Object> admission = admissions.get(0);
            result.put("admitted", true);
            result.putAll(admission);
        }
        return result;
    }

    private boolean eligible(PlanRow plan, int batch, Session session, Set<String> qualifiedSchoolIds) {
        if (batch == 1) {
            return "self_admission".equals(plan.category()) && qualifiedSchoolIds.contains(plan.schoolId());
        }
        if (batch == 2) {
            return "quota_allocation".equals(plan.category())
                    && session.juniorSchoolId().equals(plan.quotaJuniorId());
        }
        return "unified".equals(plan.category()) && plan.schoolBatch() == batch;
    }

    private List<Map<String, Object>> preferenceRows(Session session, int year) {
        return jdbc.query(
                "SELECT p.batch, p.pref_order, p.target_plan_id, pl.school_id, s.school_name, "
                        + "pl.category, pl.control_line FROM preference p "
                        + "JOIN admission_plan pl ON pl.plan_id = p.target_plan_id "
                        + "JOIN school s ON s.school_id = pl.school_id "
                        + "WHERE p.year = ? AND p.student_id = ? ORDER BY p.batch, p.pref_order",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("batch", rs.getInt("batch"));
                    row.put("order", rs.getInt("pref_order"));
                    row.put("planId", rs.getString("target_plan_id"));
                    row.put("schoolId", rs.getString("school_id"));
                    row.put("schoolName", rs.getString("school_name"));
                    row.put("category", rs.getString("category"));
                    row.put("controlLine", rs.getInt("control_line"));
                    return row;
                }, year, session.studentId());
    }

    private Map<String, Object> studentRow(String studentId) {
        List<Map<String, Object>> rows = jdbc.query(
                "SELECT total_score, tie_break_no FROM student WHERE student_id = ?",
                (rs, i) -> {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("score", rs.getInt("total_score"));
                    row.put("tieNo", rs.getInt("tie_break_no"));
                    return row;
                }, studentId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> studentInfo(Session session, Integer score, Integer tieNo) {
        Map<String, Object> student = new LinkedHashMap<>();
        student.put("studentId", session.studentId());
        student.put("studentNo", session.studentNo());
        student.put("name", session.studentName());
        student.put("juniorSchoolId", session.juniorSchoolId());
        student.put("juniorSchoolName", session.juniorSchoolName());
        student.put("score", score);
        student.put("tieNo", tieNo);
        return student;
    }

    private String juniorSchoolName(String schoolId) {
        List<String> names = jdbc.query("SELECT school_name FROM school "
                        + "WHERE school_id = ? AND school_kind = 'junior'",
                (rs, i) -> rs.getString("school_name"), schoolId);
        return names.isEmpty() ? null : names.get(0);
    }

    private int currentYear() {
        Integer year = jdbc.queryForObject("SELECT MAX(year) FROM admission_plan", Integer.class);
        return year == null ? LocalDate.now().getYear() : year;
    }

    private Session require(String token) {
        if (PasswordService.isBlank(token)) {
            throw ApiException.unauthorized("请先登录学生账号");
        }
        Session session = sessions.get(token);
        if (session == null || session.expiresAt() < System.currentTimeMillis()) {
            sessions.remove(token);
            throw ApiException.unauthorized("登录已过期，请重新登录");
        }
        return session;
    }
}
