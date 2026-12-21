package com.gzadmission.repo;

import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 轻量结构迁移：为已存在的表补充新增字段。
 * 新建数据库由 schema.sql 直接建出完整字段。
 */
@Component
public class SchemaMigration {

    private static final Logger log = LoggerFactory.getLogger(SchemaMigration.class);

    private final JdbcTemplate jdbc;

    public SchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @PostConstruct
    public void migrate() {
        ensureColumn("placement_log", "batch", "INT NULL COMMENT '投档批次'");
        ensureColumn("placement_log", "pref_order", "INT NULL COMMENT '志愿序号'");
        ensureColumn("simulation_run", "result_snapshot",
                "LONGTEXT NULL COMMENT '运行完成后：GZIP+Base64 的完整 RunResult JSON'");
        ensureColumn("simulation_run", "edited_by",
                "VARCHAR(50) NULL COMMENT '最后一次编辑基础数据的姓名'");
        // 服务重启后，遗留的 running 记录不会再有后台线程完成，标记为 failed。
        jdbc.update("UPDATE simulation_run SET status = 'failed' WHERE status = 'running'");
    }

    private void ensureColumn(String table, String column, String definition) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS "
                        + "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
                Integer.class, table, column);
        if (count != null && count > 0) {
            return;
        }
        jdbc.execute("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition);
        log.info("已为 {} 补充字段 {}", table, column);
    }
}
