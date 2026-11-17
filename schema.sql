-- ============================================================
-- 简化广州中考公办高中录取模拟系统 · 数据库初始化脚本
-- DBMS: SQLite 3 (可平滑迁移至 MySQL/PostgreSQL)
-- 说明: 字段名为最低信息要求，允许扩展；所有外键与约束用于
--       在数据库层面拦截"重复录取、超额录取、无效志愿"等异常。
-- ============================================================

PRAGMA foreign_keys = ON;

-- ---------- 1. 学校（初中 + 高中统一建模） ----------
CREATE TABLE school (
    school_id       TEXT PRIMARY KEY,        -- 学校编号，如 J001 / H001
    school_name     TEXT NOT NULL,           -- 名称（虚构）
    school_kind     TEXT NOT NULL CHECK (school_kind IN ('junior','senior')),
    -- 以下字段仅高中有效
    senior_type     TEXT CHECK (senior_type IN ('demonstration','non_demonstration')),
    -- 统招接收批次：3=示范高中第三批，4=非示范高中第四批
    zhaosheng_batch INTEGER CHECK (zhaosheng_batch IN (3,4)),
    has_self_admission   INTEGER NOT NULL DEFAULT 0,  -- 是否有第一批自招资格
    has_quota_allocation INTEGER NOT NULL DEFAULT 0,  -- 是否有第二批名额分配
    total_plan      INTEGER NOT NULL DEFAULT 0        -- 总招生计划（高中）
);
CREATE INDEX idx_school_kind ON school(school_kind);

-- ---------- 2. 考生 ----------
CREATE TABLE student (
    student_id      TEXT PRIMARY KEY,        -- 考生编号
    student_name    TEXT NOT NULL,           -- 虚构姓名
    junior_school_id TEXT NOT NULL REFERENCES school(school_id),
    total_score     INTEGER NOT NULL CHECK (total_score BETWEEN 0 AND 900),
    tie_break_no    INTEGER NOT NULL,        -- 同分序号，同一总分内唯一
    UNIQUE (total_score, tie_break_no)       -- 同分序号全局唯一（简化实现）
);
CREATE INDEX idx_student_junior ON student(junior_school_id);
CREATE INDEX idx_student_score  ON student(total_score DESC, tie_break_no ASC);

-- ---------- 3. 招生计划 ----------
-- 一个高中可有多条计划：第一批自招、第二批名额分配（按初中拆分子计划）、
-- 第三或第四批统招。名额分配子计划用 quota_junior_id 关联生源初中。
CREATE TABLE admission_plan (
    plan_id         TEXT PRIMARY KEY,
    year            INTEGER NOT NULL,
    school_id       TEXT NOT NULL REFERENCES school(school_id),
    batch           INTEGER NOT NULL CHECK (batch BETWEEN 1 AND 4),
    category        TEXT NOT NULL CHECK (category IN ('self_admission','quota_allocation','unified')),
    initial_quota   INTEGER NOT NULL CHECK (initial_quota >= 0),
    control_line    INTEGER NOT NULL,        -- 计划控制线，不得低于 L
    quota_junior_id TEXT REFERENCES school(school_id), -- 仅第二批：分给哪所初中
    transfer_to_plan TEXT REFERENCES admission_plan(plan_id), -- 未完成名额结转目标（仅第三批）
    UNIQUE (year, school_id, batch, quota_junior_id)
);
CREATE INDEX idx_plan_batch ON admission_plan(year, batch);

-- ---------- 4. 自主招生资格 ----------
CREATE TABLE self_admission_qualification (
    qual_id         TEXT PRIMARY KEY,
    year            INTEGER NOT NULL,
    student_id      TEXT NOT NULL REFERENCES student(student_id),
    school_id       TEXT NOT NULL REFERENCES school(school_id),
    qualified       INTEGER NOT NULL CHECK (qualified IN (0,1)),
    assessment_rank INTEGER,                -- 考核排名，同一高中内唯一
    UNIQUE (year, student_id, school_id),
    UNIQUE (year, school_id, assessment_rank)
);

-- ---------- 5. 志愿 ----------
CREATE TABLE preference (
    pref_id         TEXT PRIMARY KEY,
    year            INTEGER NOT NULL,
    student_id      TEXT NOT NULL REFERENCES student(student_id),
    batch           INTEGER NOT NULL CHECK (batch BETWEEN 1 AND 4),
    pref_order      INTEGER NOT NULL CHECK (pref_order BETWEEN 1 AND 6),
    target_plan_id  TEXT NOT NULL REFERENCES admission_plan(plan_id),
    UNIQUE (year, student_id, batch, pref_order),   -- 同批次同序不重复
    UNIQUE (year, student_id, target_plan_id)       -- 同一计划不重复填
);
CREATE INDEX idx_pref_plan ON preference(target_plan_id, pref_order);

-- ---------- 6. 模拟运行 ----------
CREATE TABLE simulation_run (
    run_id          TEXT PRIMARY KEY,
    run_seq         INTEGER NOT NULL,        -- 自增运行序号
    created_at      TEXT NOT NULL,
    year            INTEGER NOT NULL,
    control_line_L  INTEGER NOT NULL,
    first_tier_G1   INTEGER NOT NULL,
    tier_gap_delta  INTEGER NOT NULL,
    data_version    TEXT NOT NULL,           -- 数据快照版本标识/哈希
    rule_snapshot   TEXT NOT NULL,           -- JSON：运行时的全部规则参数
    status          TEXT NOT NULL CHECK (status IN ('running','finished','failed'))
);

-- ---------- 6b. 录取结果 ----------
CREATE TABLE admission_result (
    result_id       TEXT PRIMARY KEY,
    run_id          TEXT NOT NULL REFERENCES simulation_run(run_id),
    student_id      TEXT NOT NULL REFERENCES student(student_id),
    plan_id         TEXT NOT NULL REFERENCES admission_plan(plan_id),
    batch           INTEGER NOT NULL,
    pref_order      INTEGER NOT NULL,
    placement_order INTEGER NOT NULL,        -- 全局投档顺序，用于计算末位考生
    score           INTEGER NOT NULL,
    tie_break_no    INTEGER NOT NULL,
    UNIQUE (run_id, student_id)              -- 硬约束：每次模拟每人最多录取一次
);
CREATE INDEX idx_result_plan ON admission_result(run_id, plan_id);

-- ---------- 7. 投档与结转日志 ----------
CREATE TABLE placement_log (
    log_id          TEXT PRIMARY KEY,
    run_id          TEXT NOT NULL REFERENCES simulation_run(run_id),
    placement_order INTEGER NOT NULL,
    student_id      TEXT REFERENCES student(student_id),
    plan_id         TEXT REFERENCES admission_plan(plan_id),
    event_type      TEXT NOT NULL CHECK (event_type IN ('admit','skip')),
    reason          TEXT NOT NULL,           -- 录取/跳过理由（可解释落选）
    quota_before    INTEGER NOT NULL,        -- 当时余额
    quota_after     INTEGER NOT NULL
);

CREATE TABLE transfer_log (
    transfer_id     TEXT PRIMARY KEY,
    run_id          TEXT NOT NULL REFERENCES simulation_run(run_id),
    batch           INTEGER NOT NULL,        -- 来源批次（1 或 2）
    from_plan_id    TEXT NOT NULL REFERENCES admission_plan(plan_id),
    to_plan_id      TEXT NOT NULL REFERENCES admission_plan(plan_id),
    amount          INTEGER NOT NULL CHECK (amount >= 0),
    transfer_seq    INTEGER NOT NULL         -- 结转序号，保证只结转一次
);

-- ============================================================
-- 关键一致性约束（在应用层以断言实现，SQL 层给出校验视图）
-- ① 每名考生每次模拟最多录取一次 → admission_result UNIQUE(run_id,student_id)
-- ② 录取人数 ≤ 有效名额 → 应用层在写入前检查 quota_after >= 0
-- ③ 每条录取对应有效志愿 → 应用层校验 preference 中存在 (student,batch,order,plan)
-- ④ 初始名额 + 转入 - 转出 = 已录取 + 剩余 → v_plan_balance 视图
-- ⑤ 汇总统计与明细一致 → v_run_summary 视图
-- ============================================================

CREATE VIEW v_plan_balance AS
SELECT p.plan_id,
       p.initial_quota,
       COALESCE(tin.amount,0)  AS transferred_in,
       COALESCE(tout.amount,0) AS transferred_out,
       COUNT(r.result_id)      AS admitted,
       p.initial_quota + COALESCE(tin.amount,0) - COALESCE(tout.amount,0)
         - COUNT(r.result_id)  AS remaining,
       p.initial_quota + COALESCE(tin.amount,0) - COALESCE(tout.amount,0)
         - COUNT(r.result_id) >= 0 AS balance_ok
FROM admission_plan p
LEFT JOIN (SELECT to_plan_id, SUM(amount) amount FROM transfer_log GROUP BY to_plan_id) tin
       ON tin.to_plan_id = p.plan_id
LEFT JOIN (SELECT from_plan_id, SUM(amount) amount FROM transfer_log GROUP BY from_plan_id) tout
       ON tout.from_plan_id = p.plan_id
LEFT JOIN admission_result r ON r.plan_id = p.plan_id
GROUP BY p.plan_id;

CREATE VIEW v_run_summary AS
SELECT s.run_id,
       COUNT(r.result_id) AS admitted_total,
       (SELECT COUNT(*) FROM student) - COUNT(DISTINCT r.student_id) AS unadmitted_total,
       MIN(r.score) AS min_admitted_score
FROM simulation_run s
LEFT JOIN admission_result r ON r.run_id = s.run_id
GROUP BY s.run_id;
