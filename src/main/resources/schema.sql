-- ============================================================
-- 简化广州中考公办高中录取模拟系统 · MySQL 8/9 初始化脚本
-- 使用方式（首次）：
--   CREATE DATABASE IF NOT EXISTS gz_admission
--     DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
--   mysql -uroot -p gz_admission < src/main/resources/schema.sql
-- 应用启动时也会自动执行本脚本（CREATE TABLE IF NOT EXISTS）。
-- ============================================================

-- ---------- 1. 学校（初中 + 高中统一建模） ----------
CREATE TABLE IF NOT EXISTS school (
    school_id            VARCHAR(32)  NOT NULL COMMENT '学校编号，如 J001 / H001',
    school_name          VARCHAR(100) NOT NULL COMMENT '学校名称（虚构）',
    school_kind          VARCHAR(10)  NOT NULL COMMENT 'junior / senior',
    senior_type          VARCHAR(24)  NULL COMMENT 'demonstration / non_demonstration，仅高中',
    zhaosheng_batch      INT          NULL COMMENT '统招接收批次：3 或 4，仅高中',
    has_self_admission   TINYINT      NOT NULL DEFAULT 0 COMMENT '是否设第一批自主招生',
    has_quota_allocation TINYINT      NOT NULL DEFAULT 0 COMMENT '是否设第二批名额分配',
    total_plan           INT          NOT NULL DEFAULT 0 COMMENT '招生总计划，仅高中',
    PRIMARY KEY (school_id),
    KEY idx_school_kind (school_kind),
    CONSTRAINT ck_school_kind CHECK (school_kind IN ('junior', 'senior')),
    CONSTRAINT ck_school_batch CHECK (zhaosheng_batch IS NULL OR zhaosheng_batch IN (3, 4))
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '初中与高中';

-- ---------- 2. 考生 ----------
CREATE TABLE IF NOT EXISTS student (
    student_id       VARCHAR(32)  NOT NULL COMMENT '考生编号',
    student_name     VARCHAR(50)  NOT NULL COMMENT '虚构姓名',
    junior_school_id VARCHAR(32)  NOT NULL COMMENT '所属初中',
    total_score      INT          NOT NULL COMMENT '中考总分（投档分）',
    tie_break_no     INT          NOT NULL COMMENT '同分序号，同一总分内唯一',
    PRIMARY KEY (student_id),
    UNIQUE KEY uk_student_tie (total_score, tie_break_no),
    KEY idx_student_junior (junior_school_id),
    KEY idx_student_score (total_score DESC, tie_break_no ASC),
    CONSTRAINT fk_student_junior FOREIGN KEY (junior_school_id) REFERENCES school (school_id),
    CONSTRAINT ck_student_score CHECK (total_score BETWEEN 0 AND 900),
    CONSTRAINT ck_student_tie CHECK (tie_break_no >= 1)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '考生';

-- ---------- 2b. 学生端账号 ----------
CREATE TABLE IF NOT EXISTS student_account (
    account_id      BIGINT       NOT NULL AUTO_INCREMENT,
    student_no      VARCHAR(32)  NOT NULL COMMENT '学生填写的学号，校内唯一',
    student_id      VARCHAR(32)  NOT NULL COMMENT '系统内部考生编号，用于关联投档数据',
    junior_school_id VARCHAR(32) NOT NULL COMMENT '所属初中',
    student_name    VARCHAR(50)  NOT NULL COMMENT '学生姓名',
    password_hash   VARCHAR(255) NOT NULL COMMENT 'PBKDF2 密码哈希',
    created_at      VARCHAR(32)  NOT NULL,
    PRIMARY KEY (account_id),
    UNIQUE KEY uk_student_account_school_no (junior_school_id, student_no),
    UNIQUE KEY uk_student_account_student (student_id),
    KEY idx_student_account_login (junior_school_id, student_name)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '学生端注册账号';

-- ---------- 3. 招生计划 ----------
CREATE TABLE IF NOT EXISTS admission_plan (
    plan_id          VARCHAR(32) NOT NULL COMMENT '计划编号',
    year             INT         NOT NULL COMMENT '年度',
    school_id        VARCHAR(32) NOT NULL COMMENT '高中',
    batch            INT         NOT NULL COMMENT '1 自招 / 2 名额分配 / 3 第三批统招 / 4 第四批统招',
    category         VARCHAR(24) NOT NULL COMMENT 'self_admission / quota_allocation / unified',
    initial_quota    INT         NOT NULL COMMENT '初始名额',
    control_line     INT         NOT NULL COMMENT '计划控制线，不得低于 L',
    quota_junior_id  VARCHAR(32) NULL COMMENT '仅第二批：名额所属初中',
    transfer_to_plan VARCHAR(32) NULL COMMENT '未完成名额结转目标（仅第三批）',
    PRIMARY KEY (plan_id),
    KEY idx_plan_batch (year, batch),
    KEY idx_plan_school (school_id),
    CONSTRAINT fk_plan_school FOREIGN KEY (school_id) REFERENCES school (school_id),
    CONSTRAINT fk_plan_quota_junior FOREIGN KEY (quota_junior_id) REFERENCES school (school_id),
    CONSTRAINT fk_plan_transfer FOREIGN KEY (transfer_to_plan) REFERENCES admission_plan (plan_id) ON DELETE SET NULL,
    CONSTRAINT ck_plan_batch CHECK (batch BETWEEN 1 AND 4),
    CONSTRAINT ck_plan_category CHECK (category IN ('self_admission', 'quota_allocation', 'unified')),
    CONSTRAINT ck_plan_quota CHECK (initial_quota >= 0)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '招生计划（含名额分配子计划）';

-- ---------- 4. 自主招生资格 ----------
CREATE TABLE IF NOT EXISTS self_admission_qualification (
    qual_id         VARCHAR(48) NOT NULL,
    year            INT         NOT NULL,
    student_id      VARCHAR(32) NOT NULL,
    school_id       VARCHAR(32) NOT NULL,
    qualified       TINYINT     NOT NULL DEFAULT 1,
    assessment_rank INT         NULL COMMENT '考核排名，同一高中内唯一',
    PRIMARY KEY (qual_id),
    UNIQUE KEY uk_qual (year, student_id, school_id),
    UNIQUE KEY uk_qual_rank (year, school_id, assessment_rank),
    CONSTRAINT fk_qual_student FOREIGN KEY (student_id) REFERENCES student (student_id),
    CONSTRAINT fk_qual_school FOREIGN KEY (school_id) REFERENCES school (school_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '自主招生资格与考核排名';

-- ---------- 5. 志愿 ----------
CREATE TABLE IF NOT EXISTS preference (
    pref_id        VARCHAR(48) NOT NULL,
    year           INT         NOT NULL,
    student_id     VARCHAR(32) NOT NULL,
    batch          INT         NOT NULL,
    pref_order     INT         NOT NULL COMMENT '志愿序号 1..N',
    target_plan_id VARCHAR(32) NOT NULL,
    PRIMARY KEY (pref_id),
    UNIQUE KEY uk_pref_slot (year, student_id, batch, pref_order),
    UNIQUE KEY uk_pref_plan (year, student_id, target_plan_id),
    KEY idx_pref_plan (target_plan_id, pref_order),
    CONSTRAINT fk_pref_student FOREIGN KEY (student_id) REFERENCES student (student_id),
    CONSTRAINT fk_pref_plan FOREIGN KEY (target_plan_id) REFERENCES admission_plan (plan_id),
    CONSTRAINT ck_pref_batch CHECK (batch BETWEEN 1 AND 4),
    CONSTRAINT ck_pref_order CHECK (pref_order BETWEEN 1 AND 6)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '志愿';

-- ---------- 5b. 数据集元信息（最后编辑人） ----------
CREATE TABLE IF NOT EXISTS dataset_meta (
    id             TINYINT     NOT NULL,
    last_edited_by VARCHAR(50) NULL COMMENT '最后编辑基础数据的姓名',
    last_edited_at VARCHAR(32) NULL COMMENT '最后编辑时间',
    PRIMARY KEY (id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '数据集元信息';

INSERT IGNORE INTO dataset_meta (id) VALUES (1);

-- ---------- 6. 模拟运行（含输入快照，保证已完成运行的输入可追溯） ----------
CREATE TABLE IF NOT EXISTS simulation_run (
    run_id            VARCHAR(64) NOT NULL,
    run_seq           INT         NOT NULL AUTO_INCREMENT,
    created_at        VARCHAR(32) NOT NULL,
    year              INT         NOT NULL,
    control_line_L    INT         NOT NULL,
    first_tier_G1     INT         NOT NULL,
    tier_gap_delta    INT         NOT NULL,
    data_version      VARCHAR(64) NOT NULL COMMENT '输入数据快照版本',
    edited_by         VARCHAR(50) NULL COMMENT '最后一次编辑基础数据的姓名',
    rule_snapshot     LONGTEXT    NOT NULL COMMENT 'JSON：运行时规则参数',
    dataset_snapshot  LONGTEXT    NOT NULL COMMENT '基线：GZIP+Base64 的 JSON 基础数据完整快照',
    result_snapshot   LONGTEXT    NULL COMMENT '运行完成后：GZIP+Base64 的完整 RunResult JSON',
    max_batch         INT         NOT NULL DEFAULT 4,
    student_count     INT         NOT NULL DEFAULT 0,
    admitted_count    INT         NOT NULL DEFAULT 0,
    effective_total   INT         NOT NULL DEFAULT 0,
    admitted_total    INT         NOT NULL DEFAULT 0,
    violations        INT         NOT NULL DEFAULT 0,
    status            VARCHAR(12) NOT NULL DEFAULT 'finished',
    PRIMARY KEY (run_id),
    UNIQUE KEY uk_run_seq (run_seq),
    KEY idx_run_created (created_at),
    CONSTRAINT ck_run_status CHECK (status IN ('running', 'finished', 'failed'))
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '模拟运行与输入快照';

-- ---------- 6b. 录取结果明细 ----------
-- 说明：student_id / plan_id 为逻辑引用，不设外键，避免删除基础数据时破坏历史快照。
CREATE TABLE IF NOT EXISTS admission_result (
    result_id       VARCHAR(96) NOT NULL,
    run_id          VARCHAR(64) NOT NULL,
    student_id      VARCHAR(32) NOT NULL,
    student_name    VARCHAR(50) NULL,
    plan_id         VARCHAR(32) NOT NULL,
    school_id       VARCHAR(32) NOT NULL,
    batch           INT         NOT NULL,
    pref_order      INT         NOT NULL,
    placement_order INT         NOT NULL COMMENT '全局投档顺序，用于确定末位考生',
    score           INT         NOT NULL,
    tie_break_no    INT         NOT NULL,
    PRIMARY KEY (result_id),
    UNIQUE KEY uk_result_student (run_id, student_id) COMMENT '硬约束①：每次模拟每人最多录取一次',
    KEY idx_result_plan (run_id, plan_id),
    CONSTRAINT fk_result_run FOREIGN KEY (run_id) REFERENCES simulation_run (run_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '录取结果明细';

-- ---------- 7. 投档与结转日志 ----------
CREATE TABLE IF NOT EXISTS placement_log (
    log_id          BIGINT      NOT NULL AUTO_INCREMENT,
    run_id          VARCHAR(64) NOT NULL,
    placement_order INT         NOT NULL,
    student_id      VARCHAR(32) NULL,
    plan_id         VARCHAR(32) NULL,
    batch           INT         NULL COMMENT '投档批次',
    pref_order      INT         NULL COMMENT '志愿序号',
    event_type      VARCHAR(10) NOT NULL COMMENT 'admit / skip',
    reason          VARCHAR(255) NOT NULL COMMENT '录取或跳过理由',
    quota_before    INT         NOT NULL COMMENT '当时余额',
    quota_after     INT         NOT NULL,
    PRIMARY KEY (log_id),
    KEY idx_log_run (run_id),
    CONSTRAINT fk_log_run FOREIGN KEY (run_id) REFERENCES simulation_run (run_id),
    CONSTRAINT ck_log_event CHECK (event_type IN ('admit', 'skip'))
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '投档日志（录取与跳过）';

CREATE TABLE IF NOT EXISTS transfer_log (
    transfer_id  VARCHAR(80) NOT NULL,
    run_id       VARCHAR(64) NOT NULL,
    batch        INT         NOT NULL COMMENT '来源批次 1 或 2',
    from_plan_id VARCHAR(32) NOT NULL,
    to_plan_id   VARCHAR(32) NOT NULL,
    amount       INT         NOT NULL,
    transfer_seq INT         NOT NULL COMMENT '结转序号，保证只结转一次',
    PRIMARY KEY (transfer_id),
    KEY idx_transfer_run (run_id),
    CONSTRAINT fk_transfer_run FOREIGN KEY (run_id) REFERENCES simulation_run (run_id),
    CONSTRAINT ck_transfer_amount CHECK (amount >= 0)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COMMENT = '名额结转流水';

-- ============================================================
-- 校验视图（按运行批次区分，避免不同运行之间串数据）
-- ============================================================
CREATE OR REPLACE VIEW v_plan_balance AS
SELECT r.run_id,
       p.plan_id,
       p.initial_quota,
       COALESCE(tin.amount, 0)  AS transferred_in,
       COALESCE(tout.amount, 0) AS transferred_out,
       COUNT(ar.result_id)      AS admitted,
       p.initial_quota + COALESCE(tin.amount, 0) - COALESCE(tout.amount, 0)
           - COUNT(ar.result_id) AS remaining,
       (p.initial_quota + COALESCE(tin.amount, 0) - COALESCE(tout.amount, 0)
           - COUNT(ar.result_id) >= 0) AS balance_ok
FROM admission_plan p
         CROSS JOIN simulation_run r
         LEFT JOIN (SELECT run_id, to_plan_id, SUM(amount) AS amount
                    FROM transfer_log GROUP BY run_id, to_plan_id) tin
                   ON tin.run_id = r.run_id AND tin.to_plan_id = p.plan_id
         LEFT JOIN (SELECT run_id, from_plan_id, SUM(amount) AS amount
                    FROM transfer_log GROUP BY run_id, from_plan_id) tout
                   ON tout.run_id = r.run_id AND tout.from_plan_id = p.plan_id
         LEFT JOIN admission_result ar
                   ON ar.run_id = r.run_id AND ar.plan_id = p.plan_id
GROUP BY r.run_id, p.plan_id, p.initial_quota,
         tin.amount, tout.amount;

CREATE OR REPLACE VIEW v_run_summary AS
SELECT run_id,
       student_count,
       admitted_count,
       student_count - admitted_count AS unadmitted_count,
       violations,
       status
FROM simulation_run;
