package com.gzadmission.service;

import com.gzadmission.model.Dataset;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 结构与业务校验。任何一条错误都会阻止投档运行或数据保存。
 * 规则与前端预校验保持一致，服务端为准。
 */
@Service
public class ValidationService {

    private static final Map<Integer, Integer> BATCH_MAX_PREF = Map.of(1, 1, 2, 3, 3, 6, 4, 6);
    private static final Map<Integer, String> CATEGORY_BY_BATCH = Map.of(
            1, "self_admission", 2, "quota_allocation", 3, "unified", 4, "unified");

    public Map<String, Object> validate(Dataset dataset) {
        List<String> errors = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        if (dataset == null) {
            return Map.of("ok", false, "errors", List.of("尚未载入数据集"), "warnings", List.of());
        }

        List<Dataset.School> juniors = dataset.juniors();
        List<Dataset.School> seniors = dataset.seniors();
        List<Dataset.Student> students = dataset.students();
        List<Dataset.Plan> plans = dataset.plans();
        List<Dataset.Qualification> quals = dataset.qualifications();
        List<Dataset.Preference> prefs = dataset.preferences();

        if (students.isEmpty()) {
            errors.add("数据集没有考生");
        }
        if (plans.isEmpty()) {
            errors.add("数据集没有招生计划");
        }

        Map<String, Dataset.School> schools = new HashMap<>();
        for (Dataset.School j : juniors) {
            schools.put(j.id(), j);
        }
        for (Dataset.School s : seniors) {
            schools.put(s.id(), s);
        }

        // 学校
        Set<String> seenSchool = new HashSet<>();
        List<Dataset.School> allSchools = new ArrayList<>(juniors);
        allSchools.addAll(seniors);
        for (Dataset.School s : allSchools) {
            if (isBlank(s.id())) {
                errors.add("存在缺少编号的学校");
            } else if (!seenSchool.add(s.id())) {
                errors.add("学校编号重复：" + s.id());
            }
            if (isBlank(s.name())) {
                errors.add("学校 " + s.id() + " 缺少名称");
            }
        }
        for (Dataset.School s : seniors) {
            int b = s.batch() == null ? 0 : s.batch();
            if (b != 3 && b != 4) {
                errors.add("高中 " + s.id() + " 的统招批次必须为 3 或 4");
            }
            if (b == 4 && (s.hasSelf() || s.hasQuota())) {
                errors.add("第四批高中 " + s.id() + " 不应设置自招或名额分配");
            }
        }
        for (Dataset.School j : juniors) {
            if (!"junior".equals(j.kind())) {
                errors.add("初中 " + j.id() + " 的学校类型应为 junior");
            }
        }

        // 考生
        Set<String> seenStudent = new HashSet<>();
        Map<String, String> seenTie = new HashMap<>();
        for (Dataset.Student s : students) {
            if (isBlank(s.id())) {
                errors.add("存在缺少编号的考生");
            } else if (!seenStudent.add(s.id())) {
                errors.add("考生编号重复：" + s.id());
            }
            int score = s.score() == null ? -1 : s.score();
            if (score < 0 || score > 900) {
                errors.add("考生 " + s.id() + " 总分非法：" + s.score());
            }
            int tie = s.tieNo() == null ? 0 : s.tieNo();
            if (tie < 1) {
                errors.add("考生 " + s.id() + " 同分序号非法：" + s.tieNo());
            }
            String tieKey = score + "|" + tie;
            String previous = seenTie.putIfAbsent(tieKey, s.id());
            if (previous != null) {
                errors.add("同分序号重复：总分 " + score + " 下序号 " + tie + "（" + previous + " 与 " + s.id() + "）");
            }
            Dataset.School junior = schools.get(s.juniorId());
            if (junior == null || !"junior".equals(junior.kind())) {
                errors.add("考生 " + s.id() + " 所属初中不存在：" + s.juniorId());
            }
        }

        // 招生计划
        Set<String> seenPlan = new HashSet<>();
        Set<String> planKey = new HashSet<>();
        Map<String, Dataset.Plan> planById = new HashMap<>();
        for (Dataset.Plan p : plans) {
            if (isBlank(p.id())) {
                errors.add("存在缺少编号的招生计划");
            } else if (!seenPlan.add(p.id())) {
                errors.add("招生计划编号重复：" + p.id());
            }
            planById.put(p.id(), p);

            Dataset.School school = schools.get(p.schoolId());
            if (school == null || !"senior".equals(school.kind())) {
                errors.add("计划 " + p.id() + " 的高中不存在：" + p.schoolId());
            }

            int b = p.batch() == null ? 0 : p.batch();
            String expected = CATEGORY_BY_BATCH.get(b);
            if (expected == null) {
                errors.add("计划 " + p.id() + " 批次非法：" + p.batch());
            } else if (!expected.equals(p.category())) {
                errors.add("计划 " + p.id() + " 类别与批次不匹配（批次 " + b + " 应为 " + expected + "）");
            }

            if (school != null && "senior".equals(school.kind())) {
                int schoolBatch = school.batch() == null ? 0 : school.batch();
                if (b == 1) {
                    if (schoolBatch != 3) {
                        errors.add("自主招生计划 " + p.id() + " 所属高中 " + p.schoolId() + " 应为第三批高中");
                    }
                    if (!school.hasSelf()) {
                        errors.add("高中 " + p.schoolId() + " 未开启自主招生，却存在第一批计划 " + p.id());
                    }
                } else if (b == 2) {
                    if (schoolBatch != 3) {
                        errors.add("名额分配计划 " + p.id() + " 所属高中 " + p.schoolId() + " 应为第三批高中");
                    }
                    if (!school.hasQuota()) {
                        errors.add("高中 " + p.schoolId() + " 未开启名额分配，却存在第二批计划 " + p.id());
                    }
                } else if (b == 3 && schoolBatch != 3) {
                    errors.add("第三批计划 " + p.id() + " 所属高中 " + p.schoolId() + " 的统招批次应为 3");
                } else if (b == 4 && schoolBatch != 4) {
                    errors.add("第四批计划 " + p.id() + " 所属高中 " + p.schoolId() + " 的统招批次应为 4");
                }
            }

            if (p.initialQuota() == null || p.initialQuota() < 0) {
                errors.add("计划 " + p.id() + " 初始名额非法：" + p.initialQuota());
            }
            if (p.controlLine() == null) {
                errors.add("计划 " + p.id() + " 缺少控制线");
            }

            if ("quota_allocation".equals(p.category())) {
                if (isBlank(p.quotaJuniorId())) {
                    errors.add("名额分配计划 " + p.id() + " 缺少生源初中");
                } else {
                    Dataset.School junior = schools.get(p.quotaJuniorId());
                    if (junior == null || !"junior".equals(junior.kind())) {
                        errors.add("名额分配计划 " + p.id() + " 生源初中不存在：" + p.quotaJuniorId());
                    }
                }
            } else if (!isBlank(p.quotaJuniorId())) {
                errors.add("非名额分配计划 " + p.id() + " 不应绑定初中");
            }

            String key = p.year() + "|" + p.schoolId() + "|" + b + "|"
                    + (p.quotaJuniorId() == null ? "" : p.quotaJuniorId());
            if (!planKey.add(key)) {
                errors.add("同一高中同批次计划重复：" + p.schoolId() + " 批次 " + b);
            }
        }

        // 高中计划切分：自招 10% → 名额 50% → 剩余统招，且三部分合计等于总计划
        Map<String, int[]> planSums = new HashMap<>();
        for (Dataset.Plan p : plans) {
            int[] sums = planSums.computeIfAbsent(p.schoolId(), k -> new int[4]);
            int quota = p.initialQuota() == null ? 0 : p.initialQuota();
            int b = p.batch() == null ? 0 : p.batch();
            if (b >= 1 && b <= 3) {
                sums[b] += quota;
            }
        }
        for (Dataset.School school : seniors) {
            int schoolBatch = school.batch() == null ? 0 : school.batch();
            int[] sums = planSums.getOrDefault(school.id(), new int[4]);
            if (schoolBatch == 4) {
                if (sums[1] + sums[2] > 0) {
                    errors.add("第四批高中 " + school.id() + " 不应设置自主招生或名额分配计划");
                }
                continue;
            }
            if (schoolBatch != 3) {
                continue;
            }
            int total = school.totalPlan() == null ? 0 : school.totalPlan();
            int self = sums[1];
            int quota = sums[2];
            int unified = sums[3];
            if (total > 0) {
                if (self + quota + unified != total) {
                    errors.add("高中 " + school.id() + " 的计划合计 " + (self + quota + unified)
                            + " 与总计划 " + total + " 不一致（自招 " + self + "，名额 " + quota
                            + "，统招 " + unified + "）");
                }
                int expectedSelf = (int) Math.round(total * 0.1);
                int expectedQuota = (int) Math.round(total * 0.5);
                int tolerance = Math.max(1, total / 100);
                if (school.hasSelf() && Math.abs(self - expectedSelf) > tolerance) {
                    warnings.add("高中 " + school.id() + " 自主招生计划 " + self
                            + " 与总计划的 10%（" + expectedSelf + "）偏差较大");
                }
                if (school.hasQuota() && Math.abs(quota - expectedQuota) > tolerance) {
                    warnings.add("高中 " + school.id() + " 名额分配计划 " + quota
                            + " 与总计划的 50%（" + expectedQuota + "）偏差较大");
                }
            }
            if (!school.hasSelf() && self > 0) {
                errors.add("高中 " + school.id() + " 未开启自主招生，却存在自主招生计划");
            }
            if (school.hasSelf() && self == 0) {
                warnings.add("高中 " + school.id() + " 已开启自主招生，但没有第一批计划");
            }
            if (!school.hasQuota() && quota > 0) {
                errors.add("高中 " + school.id() + " 未开启名额分配，却存在名额分配计划");
            }
            if (school.hasQuota() && quota == 0) {
                warnings.add("高中 " + school.id() + " 已开启名额分配，但没有第二批计划");
            }
        }

        // 自招资格
        Set<String> seenRank = new HashSet<>();
        Set<String> seenQual = new HashSet<>();
        for (Dataset.Qualification q : quals) {
            if (!seenStudent.contains(q.studentId())) {
                errors.add("自招资格引用不存在考生：" + q.studentId());
            }
            Dataset.School school = schools.get(q.schoolId());
            if (school == null || !"senior".equals(school.kind())) {
                errors.add("自招资格引用不存在高中：" + q.schoolId());
            }
            String qk = q.year() + "|" + q.studentId() + "|" + q.schoolId();
            if (!seenQual.add(qk)) {
                errors.add("自招资格重复：" + q.studentId() + " @ " + q.schoolId());
            }
            if (Boolean.TRUE.equals(q.qualified())) {
                if (q.rank() == null) {
                    errors.add("自招资格 " + q.studentId() + " 缺少考核排名");
                } else {
                    String rk = q.year() + "|" + q.schoolId() + "|" + q.rank();
                    if (!seenRank.add(rk)) {
                        errors.add("自招考核排名重复：" + q.schoolId() + " 内排名 " + q.rank());
                    }
                }
            }
        }

        // 志愿
        Set<String> prefSlot = new HashSet<>();
        Set<String> prefPlan = new HashSet<>();
        for (Dataset.Preference p : prefs) {
            if (!seenStudent.contains(p.studentId())) {
                errors.add("志愿引用不存在考生：" + p.studentId());
            }
            Dataset.Plan plan = planById.get(p.planId());
            if (plan == null) {
                errors.add("志愿引用不存在计划：" + p.planId());
                continue;
            }
            int b = p.batch() == null ? 0 : p.batch();
            if (plan.batch() == null || plan.batch() != b) {
                errors.add("志愿批次与计划批次不一致：" + p.studentId() + " 计划 " + p.planId());
            }
            Integer limit = BATCH_MAX_PREF.get(b);
            int order = p.order() == null ? 0 : p.order();
            if (limit == null) {
                errors.add("志愿批次非法：" + p.batch());
            } else if (order < 1 || order > limit) {
                errors.add("志愿序号越界：" + p.studentId() + " 批次 " + b + " 第 " + order
                        + " 志愿（上限 " + limit + "）");
            }
            String slotKey = p.year() + "|" + p.studentId() + "|" + b + "|" + order;
            if (!prefSlot.add(slotKey)) {
                errors.add("同批次同序号重复：" + p.studentId() + " 批次 " + b + " 第 " + order + " 志愿");
            }
            String sameKey = p.year() + "|" + p.studentId() + "|" + p.planId();
            if (!prefPlan.add(sameKey)) {
                errors.add("同一考生重复填报同一计划：" + p.studentId() + " -> " + p.planId());
            }
        }

        if (dataset.meta() != null && dataset.meta().year() != null) {
            int year = dataset.meta().year();
            boolean hasYear = plans.stream().anyMatch(p -> p.year() != null && p.year() == year);
            if (!hasYear) {
                warnings.add("数据集年度 " + year + " 下没有招生计划");
            }
        }

        Map<String, Object> result = new HashMap<>();
        result.put("ok", errors.isEmpty());
        result.put("errors", errors);
        result.put("warnings", warnings);
        return result;
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
