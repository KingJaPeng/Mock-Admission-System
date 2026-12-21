package com.gzadmission.model;

import java.util.List;

/**
 * 与前端 JSON 结构一致的数据集。
 * 学校、考生、计划、资格、志愿五类基础数据 + 元信息。
 */
public record Dataset(
        Meta meta,
        List<School> juniors,
        List<School> seniors,
        List<Student> students,
        List<Plan> plans,
        List<Qualification> qualifications,
        List<Preference> preferences) {

    public Dataset {
        juniors = juniors == null ? List.of() : juniors;
        seniors = seniors == null ? List.of() : seniors;
        students = students == null ? List.of() : students;
        plans = plans == null ? List.of() : plans;
        qualifications = qualifications == null ? List.of() : qualifications;
        preferences = preferences == null ? List.of() : preferences;
    }

    public static Dataset empty(int year) {
        return new Dataset(new Meta(year, null, "empty", null, null, null),
                List.of(), List.of(), List.of(), List.of(), List.of(), List.of());
    }

    public record Meta(Integer year, Long seed, String source, String createdAt, String version,
                       String editedBy) {
    }

    /** 初中与高中统一建模；高中才有 type / batch / 自招与名额标记 / 总计划。 */
    public record School(String id, String name, String kind, String type, Integer batch,
                         Boolean hasSelfAdmission, Boolean hasQuotaAllocation, Integer totalPlan) {
        public boolean isSenior() {
            return "senior".equals(kind);
        }

        public boolean hasSelf() {
            return Boolean.TRUE.equals(hasSelfAdmission);
        }

        public boolean hasQuota() {
            return Boolean.TRUE.equals(hasQuotaAllocation);
        }
    }

    public record Student(String id, String name, String juniorId, Integer score, Integer tieNo) {
    }

    public record Plan(String id, Integer year, String schoolId, Integer batch, String category,
                       Integer initialQuota, Integer controlLine, String quotaJuniorId) {
    }

    public record Qualification(String id, Integer year, String studentId, String schoolId,
                                Boolean qualified, Integer rank) {
    }

    public record Preference(String id, Integer year, String studentId, Integer batch,
                             Integer order, String planId) {
    }
}
