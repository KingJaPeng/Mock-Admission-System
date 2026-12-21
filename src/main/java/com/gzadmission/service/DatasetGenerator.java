package com.gzadmission.service;

import com.gzadmission.engine.DatasetVersion;
import com.gzadmission.model.Dataset;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * 服务端可复现数据生成器：学校、计划、考生、自招资格、志愿一次生成。
 * 规则与前端 generator.js 一致，但计划数可按考生规模自动放大，用于 2 万～15 万级数据。
 * 同一 seed + 同一配置生成完全一致的数据集。
 */
@Service
public class DatasetGenerator {

    private static final String[] SURNAMES = {
            "陈", "李", "黄", "梁", "何", "吴", "周", "罗", "谢", "欧", "曾", "邓", "冯", "钟", "曹",
            "许", "林", "刘", "张", "王", "杨", "赵", "蔡", "谭", "潘", "卢", "叶", "苏", "廖", "温"
    };
    private static final String[] GIVEN = {
            "晓明", "嘉怡", "子轩", "雨桐", "浩然", "思远", "芷若", "俊杰", "欣妍", "宇航", "梓萱", "博文",
            "可欣", "天朗", "嘉豪", "诗琪", "一诺", "泽楷", "若曦", "承宇", "雨欣", "浩铭", "慧敏", "志强",
            "雅雯", "启航", "睿哲", "依晨", "子涵", "铭轩", "思琪", "俊熙", "雨萱", "浩宇", "佳怡", "子墨"
    };

    public record Options(int year, long seed, int juniorCount, int seniorCount, int studentCount,
                          int planEach, boolean withSelf, boolean withQuota,
                          int controlLine, int firstTier, int delta) {
    }

    public record Summary(int year, long seed, int juniorCount, int seniorCount, int studentCount,
                          int planEach, int planCount, int qualificationCount, int preferenceCount,
                          String dataVersion, long elapsedMs) {
    }

    public Dataset generate(Options raw) {
        Options opts = normalize(raw);
        int year = opts.year();
        long seed = opts.seed();
        int juniorCount = opts.juniorCount();
        int seniorCount = opts.seniorCount();
        int studentCount = opts.studentCount();
        int controlLine = opts.controlLine();
        int firstTier = opts.firstTier();
        int delta = opts.delta();
        int demoCount = (int) Math.ceil(seniorCount * 0.7);
        int strengthStep = Math.max(4, (int) Math.round(delta / 6.0));
        int planEach = opts.planEach() > 0 ? opts.planEach() : autoPlanEach(studentCount, seniorCount);

        Random rng = new Random(seed);
        List<Dataset.School> juniors = new ArrayList<>();
        List<Dataset.School> seniors = new ArrayList<>();
        List<Dataset.Student> students = new ArrayList<>();
        List<Dataset.Plan> plans = new ArrayList<>();
        List<Dataset.Qualification> qualifications = new ArrayList<>();
        List<Dataset.Preference> preferences = new ArrayList<>();

        // ---------- 初中 ----------
        List<String> juniorIds = new ArrayList<>();
        for (int j = 0; j < juniorCount; j++) {
            String jid = "J" + pad(j + 1, 3);
            juniorIds.add(jid);
            juniors.add(new Dataset.School(jid, "广州市第" + (j + 1) + "中学", "junior",
                    null, null, false, false, 0));
        }

        // ---------- 高中与招生计划 ----------
        Map<String, Integer> seniorCutoff = new HashMap<>();
        Map<String, Dataset.Plan> selfPlanBySchool = new HashMap<>();
        Map<String, List<Dataset.Plan>> quotaByJunior = new LinkedHashMap<>();
        List<Dataset.Plan> batch3Plans = new ArrayList<>();
        List<Dataset.Plan> batch4Plans = new ArrayList<>();
        int planSeq = 0;

        for (int s = 0; s < seniorCount; s++) {
            String sid = "H" + pad(s + 1, 3);
            boolean demonstration = s < demoCount;
            int batch = demonstration ? 3 : 4;
            boolean hasSelf = demonstration && opts.withSelf() && rng.nextDouble() < 0.45;
            boolean hasQuota = demonstration && opts.withQuota() && rng.nextDouble() < 0.85;
            int totalPlan = planEach;

            int cutoff;
            if (batch == 3) {
                cutoff = Math.max(controlLine + 20, firstTier - 40 - s * strengthStep);
            } else {
                int idx = s - demoCount;
                int step4 = Math.max(3, (int) Math.round(strengthStep * 0.7));
                cutoff = Math.max(controlLine + 5, controlLine + 20 - idx * step4);
            }
            seniorCutoff.put(sid, cutoff);

            seniors.add(new Dataset.School(sid, "广州市第" + (s + 1) + "高级中学", "senior",
                    demonstration ? "demonstration" : "non_demonstration", batch,
                    hasSelf, hasQuota, totalPlan));

            if (batch == 4) {
                Dataset.Plan plan = new Dataset.Plan("P" + pad(++planSeq, 5), year, sid, 4,
                        "unified", totalPlan, cutoff, null);
                plans.add(plan);
                batch4Plans.add(plan);
                continue;
            }

            int selfQuota = hasSelf ? (int) Math.round(totalPlan * 0.1) : 0;
            int quotaQuota = hasQuota ? (int) Math.round(totalPlan * 0.5) : 0;
            if (selfQuota + quotaQuota > totalPlan) {
                quotaQuota = Math.max(0, totalPlan - selfQuota);
            }
            int unified = totalPlan - selfQuota - quotaQuota;

            if (selfQuota > 0) {
                Dataset.Plan plan = new Dataset.Plan("P" + pad(++planSeq, 5), year, sid, 1,
                        "self_admission", selfQuota, Math.max(controlLine, cutoff - 40), null);
                plans.add(plan);
                selfPlanBySchool.put(sid, plan);
            }

            if (quotaQuota > 0) {
                int base = quotaQuota / juniorCount;
                int remainder = quotaQuota - base * juniorCount;
                List<Integer> juniorOrder = new ArrayList<>();
                for (int q = 0; q < juniorCount; q++) {
                    juniorOrder.add(q);
                }
                Collections.shuffle(juniorOrder, rng);
                for (int q = 0; q < juniorCount; q++) {
                    int amount = base + (q < remainder ? 1 : 0);
                    if (amount <= 0) {
                        continue;
                    }
                    String juniorId = juniorIds.get(juniorOrder.get(q));
                    Dataset.Plan plan = new Dataset.Plan("P" + pad(++planSeq, 5), year, sid, 2,
                            "quota_allocation", amount, controlLine, juniorId);
                    plans.add(plan);
                    quotaByJunior.computeIfAbsent(juniorId, k -> new ArrayList<>()).add(plan);
                }
            }

            if (unified > 0) {
                Dataset.Plan plan = new Dataset.Plan("P" + pad(++planSeq, 5), year, sid, 3,
                        "unified", unified, cutoff, null);
                plans.add(plan);
                batch3Plans.add(plan);
            }
        }

        // ---------- 考生 ----------
        Map<String, Integer> usedNames = new HashMap<>();
        Map<Integer, List<Stu>> scoreGroups = new HashMap<>();
        List<String> studentIds = new ArrayList<>();
        for (int i = 0; i < studentCount; i++) {
            int juniorIndex = rng.nextInt(juniorCount);
            String juniorId = juniorIds.get(juniorIndex);
            int base = 520 + (juniorIndex % 4) * 8;
            int score = (int) Math.round(base + rng.nextDouble() * 225 - 45);
            score = Math.max(280, Math.min(780, score));

            String name = SURNAMES[rng.nextInt(SURNAMES.length)] + GIVEN[rng.nextInt(GIVEN.length)];
            Integer seen = usedNames.get(name);
            if (seen != null) {
                usedNames.put(name, seen + 1);
                name = name + (seen + 1);
            } else {
                usedNames.put(name, 1);
            }

            String id = "S" + pad(i + 1, 5);
            studentIds.add(id);
            Stu stu = new Stu(id, name, juniorId, score);
            scoreGroups.computeIfAbsent(score, k -> new ArrayList<>()).add(stu);
        }

        // 同分序号：同一总分内唯一，从 1 开始
        List<Integer> scoreKeys = new ArrayList<>(scoreGroups.keySet());
        Collections.sort(scoreKeys);
        for (Integer score : scoreKeys) {
            List<Stu> group = scoreGroups.get(score);
            Collections.shuffle(group, rng);
            for (int i = 0; i < group.size(); i++) {
                group.get(i).tieNo = i + 1;
                students.add(new Dataset.Student(group.get(i).id, group.get(i).name,
                        group.get(i).juniorId, group.get(i).score, group.get(i).tieNo));
            }
        }

        // ---------- 自主招生资格 ----------
        Map<String, List<Dataset.Qualification>> qualByStudent = new HashMap<>();
        int qualSeq = 0;
        for (Dataset.Plan plan : plans) {
            if (plan.batch() != 1) {
                continue;
            }
            int need = Math.max(1, (int) Math.ceil(plan.initialQuota() * 2.5));
            List<String> pool = new ArrayList<>(studentIds);
            Collections.shuffle(pool, rng);
            int take = Math.min(need, pool.size());
            for (int i = 0; i < take; i++) {
                Dataset.Qualification qual = new Dataset.Qualification(
                        "Q" + pad(++qualSeq, 6), year, pool.get(i), plan.schoolId(), true, i + 1);
                qualifications.add(qual);
                qualByStudent.computeIfAbsent(qual.studentId(), k -> new ArrayList<>()).add(qual);
            }
        }

        // ---------- 志愿 ----------
        int prefSeq = 0;
        for (Dataset.Student st : students) {
            // 第一批：仅获得资格者填报，且填自己获得资格的学校
            List<Dataset.Qualification> quals = qualByStudent.get(st.id());
            if (quals != null && !quals.isEmpty()) {
                Dataset.Qualification qual = quals.get(rng.nextInt(quals.size()));
                Dataset.Plan selfPlan = selfPlanBySchool.get(qual.schoolId());
                if (selfPlan != null) {
                    preferences.add(new Dataset.Preference("PF" + pad(++prefSeq, 7), year,
                            st.id(), 1, 1, selfPlan.id()));
                }
            }

            // 第二批：本初中的名额分配计划，按学校难度从高到低填
            List<Dataset.Plan> juniorQuotaPlans = quotaByJunior.getOrDefault(st.juniorId(), List.of());
            if (!juniorQuotaPlans.isEmpty()) {
                int quotaCount = 1 + rng.nextInt(3);
                List<Dataset.Plan> picks = stratified(rng, juniorQuotaPlans, quotaCount, seniorCutoff);
                picks.sort(byCutoffDesc(seniorCutoff));
                for (int i = 0; i < picks.size(); i++) {
                    preferences.add(new Dataset.Preference("PF" + pad(++prefSeq, 7), year,
                            st.id(), 2, i + 1, picks.get(i).id()));
                }
            }

            // 第三、四批：只填分数够得着的学校，再按难度从高到低排列
            addUnifiedPreferences(rng, st, 3, batch3Plans, seniorCutoff, year, preferences);
            addUnifiedPreferences(rng, st, 4, batch4Plans, seniorCutoff, year, preferences);
        }

        // prefSeq 在 helper 中无法递增时，重编号一次保证 id 唯一
        List<Dataset.Preference> renumbered = new ArrayList<>(preferences.size());
        int seq = 0;
        for (Dataset.Preference p : preferences) {
            renumbered.add(new Dataset.Preference("PF" + pad(++seq, 7), p.year(), p.studentId(),
                    p.batch(), p.order(), p.planId()));
        }

        Dataset base = new Dataset(new Dataset.Meta(year, seed, "generated",
                Instant.now().toString(), null, null),
                juniors, seniors, students, plans, qualifications, renumbered);
        String version = DatasetVersion.of(base);
        return new Dataset(new Dataset.Meta(year, seed, "generated", base.meta().createdAt(), version, null),
                juniors, seniors, students, plans, qualifications, renumbered);
    }

    public Summary summarize(Dataset dataset, int planEach, long elapsedMs) {
        Dataset.Meta meta = dataset.meta();
        return new Summary(meta.year(), meta.seed() == null ? 0 : meta.seed(),
                dataset.juniors().size(), dataset.seniors().size(), dataset.students().size(),
                planEach, dataset.plans().size(), dataset.qualifications().size(),
                dataset.preferences().size(), meta.version(), elapsedMs);
    }

    /** 统招志愿：按分数可达范围筛选，再按学校难度从高到低填入 1..N 志愿。 */
    private void addUnifiedPreferences(Random rng, Dataset.Student st, int batch,
                                       List<Dataset.Plan> pools, Map<String, Integer> cutoff,
                                       int year, List<Dataset.Preference> preferences) {
        if (pools.isEmpty()) {
            return;
        }
        List<Dataset.Plan> reachable = new ArrayList<>();
        for (Dataset.Plan plan : pools) {
            if (cutoff.getOrDefault(plan.schoolId(), 0) <= st.score() + 40) {
                reachable.add(plan);
            }
        }
        if (reachable.isEmpty()) {
            Dataset.Plan lowest = null;
            for (Dataset.Plan plan : pools) {
                int line = cutoff.getOrDefault(plan.schoolId(), 0);
                if (lowest == null || line < cutoff.getOrDefault(lowest.schoolId(), 0)) {
                    lowest = plan;
                }
            }
            if (lowest != null && cutoff.getOrDefault(lowest.schoolId(), 0) <= st.score() + 100) {
                reachable.add(lowest);
            }
        }
        if (reachable.isEmpty()) {
            return;
        }
        int limit = Math.min(6, reachable.size());
        int count = 1 + rng.nextInt(limit);
        if (reachable.size() >= 2 && count < 2) {
            count = 2;
        }
        List<Dataset.Plan> picks = stratified(rng, reachable, count, cutoff);
        picks.sort(byCutoffDesc(cutoff));
        int order = 0;
        for (Dataset.Plan plan : picks) {
            preferences.add(new Dataset.Preference("PF-TMP-" + year + "-" + st.id() + "-" + batch
                    + "-" + (++order), year, st.id(), batch, order, plan.id()));
        }
    }

    /**
     * 分层抽样：按难度排序后切成 count 个分位区间，每个区间随机取 1 个，
     * 保证志愿同时覆盖“冲、稳、保”，不会集中在最难的几所学校。
     */
    private List<Dataset.Plan> stratified(Random rng, List<Dataset.Plan> pool, int count,
                                          Map<String, Integer> cutoff) {
        List<Dataset.Plan> sorted = new ArrayList<>(pool);
        sorted.sort(byCutoffDesc(cutoff));
        if (sorted.size() <= count) {
            return sorted;
        }
        List<Dataset.Plan> picked = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            int from = i * sorted.size() / count;
            int to = (i + 1) * sorted.size() / count;
            if (to <= from) {
                to = Math.min(sorted.size(), from + 1);
            }
            picked.add(sorted.get(from + rng.nextInt(to - from)));
        }
        return picked;
    }

    private static Comparator<Dataset.Plan> byCutoffDesc(Map<String, Integer> cutoff) {
        return (a, b) -> Integer.compare(
                cutoff.getOrDefault(b.schoolId(), 0), cutoff.getOrDefault(a.schoolId(), 0));
    }

    private static int autoPlanEach(int studentCount, int seniorCount) {
        int seats = (int) Math.round(studentCount * 0.9);
        return Math.max(10, (int) Math.ceil(seats / (double) Math.max(1, seniorCount)));
    }

    private static Options normalize(Options raw) {
        Options opts = raw == null ? new Options(2026, 20261117L, 6, 8, 120, 0,
                true, true, 492, 712, 40) : raw;
        int year = opts.year() > 0 ? opts.year() : 2026;
        long seed = opts.seed() != 0 ? opts.seed() : 20261117L;
        int juniorCount = Math.max(1, opts.juniorCount());
        int seniorCount = Math.max(1, opts.seniorCount());
        int studentCount = Math.max(1, opts.studentCount());
        int controlLine = Math.max(0, opts.controlLine());
        int firstTier = Math.max(controlLine, opts.firstTier());
        int delta = Math.max(1, opts.delta());
        return new Options(year, seed, juniorCount, seniorCount, studentCount, Math.max(0, opts.planEach()),
                opts.withSelf(), opts.withQuota(), controlLine, firstTier, delta);
    }

    private static String pad(int num, int width) {
        String s = Integer.toString(num);
        while (s.length() < width) {
            s = "0" + s;
        }
        return s;
    }

    private static final class Stu {
        private final String id;
        private final String name;
        private final String juniorId;
        private final int score;
        private int tieNo;

        private Stu(String id, String name, String juniorId, int score) {
            this.id = id;
            this.name = name;
            this.juniorId = juniorId;
            this.score = score;
        }
    }
}
