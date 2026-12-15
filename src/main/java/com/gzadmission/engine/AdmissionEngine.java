package com.gzadmission.engine;

import com.gzadmission.model.Dataset;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ThreadLocalRandom;

/**
 * 投档引擎：批次 → 梯度（高到低）→ 志愿序号（1..N）→ 总分降序 → 同分序号升序。
 * 不按考生逐个扫描全部志愿。
 */
public final class AdmissionEngine {

    public static final Map<Integer, Integer> BATCH_PREF_LIMIT = Map.of(1, 1, 2, 3, 3, 6, 4, 6);

    private AdmissionEngine() {
    }

    public static RunResult run(Dataset dataset, RunResult.Params rawParams, int requestedBatch) {
        return run(dataset, rawParams, requestedBatch, newRunId());
    }

    /** 允许调用方预先分配 runId（异步运行时先落 running 记录）。 */
    public static RunResult run(Dataset dataset, RunResult.Params rawParams, int requestedBatch,
                                String runId) {
        RunResult.Params p = normalize(rawParams);
        int maxBatch = Math.min(4, Math.max(1, requestedBatch));
        int year = p.year();

        List<Dataset.Student> students = dataset.students();
        List<Dataset.Plan> plans = dataset.plans();
        List<Dataset.Preference> prefs = dataset.preferences();

        Map<String, Dataset.Student> studentMap = new HashMap<>();
        for (Dataset.Student s : students) {
            studentMap.put(s.id(), s);
        }
        Map<String, Dataset.School> schoolMap = new HashMap<>();
        for (Dataset.School j : dataset.juniors()) {
            schoolMap.put(j.id(), j);
        }
        for (Dataset.School s : dataset.seniors()) {
            schoolMap.put(s.id(), s);
        }
        Map<String, Dataset.Plan> planMap = new HashMap<>();
        for (Dataset.Plan pl : plans) {
            planMap.put(pl.id(), pl);
        }

        Map<String, Acc> planState = new LinkedHashMap<>();
        for (Dataset.Plan pl : plans) {
            planState.put(pl.id(), new Acc(quota(pl)));
        }

        // 志愿按批次与序号分组
        Map<Integer, Map<Integer, List<Dataset.Preference>>> prefByBatchOrder = new HashMap<>();
        for (int b = 1; b <= 4; b++) {
            prefByBatchOrder.put(b, new LinkedHashMap<>());
        }
        Map<String, List<Dataset.Preference>> prefsByStudent = new LinkedHashMap<>();
        for (Dataset.Preference pr : prefs) {
            if (pr == null || pr.studentId() == null) {
                continue;
            }
            prefsByStudent.computeIfAbsent(pr.studentId(), k -> new ArrayList<>()).add(pr);
            Map<Integer, List<Dataset.Preference>> byOrder = prefByBatchOrder.get(batch(pr));
            if (byOrder != null) {
                byOrder.computeIfAbsent(order(pr), k -> new ArrayList<>()).add(pr);
            }
        }
        for (List<Dataset.Preference> list : prefsByStudent.values()) {
            list.sort(Comparator.comparingInt((Dataset.Preference pr) -> batch(pr))
                    .thenComparingInt(pr -> order(pr)));
        }

        Map<String, Dataset.Qualification> qualMap = new HashMap<>();
        for (Dataset.Qualification q : dataset.qualifications()) {
            qualMap.put(q.studentId() + "|" + q.schoolId(), q);
        }

        Map<String, RunResult.Admission> admittedByStudent = new LinkedHashMap<>();
        List<RunResult.Admission> admissions = new ArrayList<>();
        List<RunResult.PlacementLog> logs = new ArrayList<>();
        List<RunResult.Transfer> transfers = new ArrayList<>();
        Map<String, String> skipMap = new HashMap<>();
        int[] orderSeq = {0};
        int[] transferSeq = {0};

        // ================= 第一批：自主招生 =================
        if (maxBatch >= 1) {
            for (Dataset.Plan plan : plans) {
                if (batch(plan) != 1) {
                    continue;
                }
                List<Candidate> candidates = new ArrayList<>();
                for (Dataset.Preference pr : prefByBatchOrder.get(1).getOrDefault(1, List.of())) {
                    if (!plan.id().equals(pr.planId())) {
                        continue;
                    }
                    Dataset.Student st = studentMap.get(pr.studentId());
                    if (st == null || admittedByStudent.containsKey(st.id())) {
                        continue;
                    }
                    if (score(st) < planControl(plan, p)) {
                        markSkip(st, pr, "低于该计划控制线", planState, skipMap, logs, orderSeq);
                        continue;
                    }
                    Dataset.Qualification q = qualMap.get(st.id() + "|" + plan.schoolId());
                    if (q == null || !Boolean.TRUE.equals(q.qualified())) {
                        markSkip(st, pr, "不在自主招生资格名单", planState, skipMap, logs, orderSeq);
                        continue;
                    }
                    candidates.add(new Candidate(st, pr, q.rank() == null ? 999999 : q.rank()));
                }
                candidates.sort(Comparator.comparingInt(Candidate::rank)
                        .thenComparing((a, b) -> Integer.compare(score(b.student()), score(a.student())))
                        .thenComparingInt(a -> tie(a.student())));
                for (Candidate c : candidates) {
                    Acc acc = planState.get(plan.id());
                    if (acc.remaining > 0) {
                        admit(c.student(), plan, c.pref(), "自主招生录取（考核排名第 " + c.rank() + "）",
                                schoolMap, planState, admittedByStudent, admissions, logs, orderSeq, year);
                    } else {
                        markSkip(c.student(), c.pref(), "计划已满", planState, skipMap, logs, orderSeq);
                    }
                }
            }
        }

        // ================= 第二批：名额分配 =================
        if (maxBatch >= 2) {
            Map<String, Dataset.Plan> quotaPlans = new LinkedHashMap<>();
            for (Dataset.Plan pl : plans) {
                if (batch(pl) == 2) {
                    quotaPlans.put(pl.id(), pl);
                }
            }
            int tiers = tierCount(p);
            for (int t = 1; t <= tiers; t++) {
                for (int o = 1; o <= BATCH_PREF_LIMIT.get(2); o++) {
                    Map<String, List<Candidate>> buckets = new LinkedHashMap<>();
                    for (Dataset.Preference pr : prefByBatchOrder.get(2).getOrDefault(o, List.of())) {
                        Dataset.Plan plan = quotaPlans.get(pr.planId());
                        if (plan == null) {
                            continue;
                        }
                        Dataset.Student st = studentMap.get(pr.studentId());
                        if (st == null || admittedByStudent.containsKey(st.id())) {
                            continue;
                        }
                        if (!eq(st.juniorId(), plan.quotaJuniorId())) {
                            markSkip(st, pr, "非该初中名额，不能竞争", planState, skipMap, logs, orderSeq);
                            continue;
                        }
                        if (score(st) < planControl(plan, p)) {
                            markSkip(st, pr, score(st) < p.L() ? "低于最低控制线 L" : "低于该计划控制线",
                                    planState, skipMap, logs, orderSeq);
                            continue;
                        }
                        Integer tier = tierOf(score(st), p);
                        if (tier == null || tier != t) {
                            continue;
                        }
                        buckets.computeIfAbsent(plan.id(), k -> new ArrayList<>())
                                .add(new Candidate(st, pr, 0));
                    }
                    for (Map.Entry<String, List<Candidate>> entry : buckets.entrySet()) {
                        Dataset.Plan plan = quotaPlans.get(entry.getKey());
                        List<Candidate> list = entry.getValue();
                        list.sort(Comparator.comparing((Candidate c) -> score(c.student())).reversed()
                                .thenComparingInt(c -> tie(c.student())));
                        for (Candidate c : list) {
                            Acc acc = planState.get(plan.id());
                            if (acc.remaining > 0) {
                                admit(c.student(), plan, c.pref(),
                                        "名额分配录取（本初中名额，第 " + order(c.pref()) + " 志愿）",
                                        schoolMap, planState, admittedByStudent, admissions, logs, orderSeq, year);
                            } else {
                                markSkip(c.student(), c.pref(), "计划已满", planState, skipMap, logs, orderSeq);
                            }
                        }
                    }
                }
            }
        }

        // ================= 名额结转（第一、二批剩余 → 本校第三批统招） =================
        if (maxBatch >= 2) {
            for (Dataset.Plan plan : plans) {
                if (batch(plan) != 1) {
                    continue;
                }
                int left = planState.get(plan.id()).remaining;
                if (left <= 0) {
                    continue;
                }
                Dataset.Plan target = unifiedPlanOf(plans, plan.schoolId());
                if (target != null) {
                    transferOut(plan, target, left, 1, null, planState, transfers, transferSeq);
                }
            }

            Map<String, Integer> schoolLeft = new LinkedHashMap<>();
            for (Dataset.Plan plan : plans) {
                if (batch(plan) == 2 && planState.get(plan.id()).remaining > 0) {
                    schoolLeft.merge(plan.schoolId(), planState.get(plan.id()).remaining, Integer::sum);
                }
            }
            for (Map.Entry<String, Integer> entry : schoolLeft.entrySet()) {
                String schoolId = entry.getKey();
                Dataset.Plan target = unifiedPlanOf(plans, schoolId);
                if (target == null) {
                    continue;
                }
                int total = entry.getValue();
                for (Dataset.Plan plan : plans) {
                    if (batch(plan) != 2 || !eq(plan.schoolId(), schoolId)) {
                        continue;
                    }
                    int left = planState.get(plan.id()).remaining;
                    if (left > 0) {
                        transferOut(plan, target, left, 2,
                                new TransferMeta(schoolId, total), planState, transfers, transferSeq);
                    }
                }
            }
        }

        // ================= 第三、四批：统招 =================
        if (maxBatch >= 3) {
            processUnified(3, dataset, p, schoolMap, studentMap, planState, prefByBatchOrder,
                    admittedByStudent, admissions, logs, skipMap, orderSeq, year);
        }
        if (maxBatch >= 4) {
            processUnified(4, dataset, p, schoolMap, studentMap, planState, prefByBatchOrder,
                    admittedByStudent, admissions, logs, skipMap, orderSeq, year);
        }

        // ================= 考生志愿处理轨迹与落选原因 =================
        Map<String, RunResult.StudentOutcome> outcomeMap = new LinkedHashMap<>();
        List<RunResult.StudentOutcome> outcomeList = new ArrayList<>();
        for (Dataset.Student st : students) {
            List<Dataset.Preference> list = prefsByStudent.getOrDefault(st.id(), List.of());
            RunResult.Admission adm = admittedByStudent.get(st.id());
            List<RunResult.TrailItem> trail = new ArrayList<>();
            for (Dataset.Preference pr : list) {
                Dataset.Plan plan = planMap.get(pr.planId());
                if (plan == null) {
                    continue;
                }
                String schoolName = schoolName(schoolMap, plan.schoolId());
                String key = st.id() + "|" + batch(pr) + "|" + order(pr);
                if (batch(pr) > maxBatch) {
                    trail.add(new RunResult.TrailItem(batch(pr), order(pr), pr.planId(), plan.schoolId(),
                            schoolName, "未执行", "该批次尚未执行"));
                    continue;
                }
                String status;
                String reason;
                if (adm != null && adm.planId().equals(pr.planId())
                        && adm.batch() == batch(pr) && adm.prefOrder() == order(pr)) {
                    status = "录取";
                    reason = "按规则录取";
                } else if (adm != null && adm.batch() < batch(pr)) {
                    status = "落选";
                    reason = "前批已录取，退出后续批次";
                } else if (adm != null && adm.batch() == batch(pr) && adm.prefOrder() < order(pr)) {
                    status = "落选";
                    reason = "同批更靠前志愿已录取";
                } else if (adm != null) {
                    // 该志愿已实际处理但未录取：保留 skipMap 中的真实原因，
                    // 不能因后续批次或后续志愿录取而覆盖。
                    status = "落选";
                    reason = skipMap.getOrDefault(key, fallbackReason(st, plan, pr, p, qualMap, planState));
                } else {
                    status = "落选";
                    reason = skipMap.getOrDefault(key, fallbackReason(st, plan, pr, p, qualMap, planState));
                }
                trail.add(new RunResult.TrailItem(batch(pr), order(pr), pr.planId(), plan.schoolId(),
                        schoolName, status, reason));
            }

            String overall;
            if (adm != null) {
                overall = "已录取：" + schoolName(schoolMap, adm.schoolId())
                        + "（第" + adm.batch() + "批，第" + adm.prefOrder() + "志愿）";
            } else if (list.isEmpty()) {
                overall = "未填报任何志愿";
            } else if (score(st) < p.L()) {
                overall = "未录取：总分低于全市最低控制线 L";
            } else {
                String firstReason = "";
                for (RunResult.TrailItem item : trail) {
                    if ("落选".equals(item.status())) {
                        firstReason = item.reason();
                        break;
                    }
                }
                overall = "未录取：" + (firstReason.isEmpty() ? "全部志愿未被录取" : firstReason);
            }

            Integer tier = tierOf(score(st), p);
            RunResult.StudentOutcome outcome = new RunResult.StudentOutcome(
                    st.id(), st.name(), st.juniorId(), score(st), tie(st), tier, adm != null,
                    adm != null ? adm.planId() : null,
                    adm != null ? adm.schoolId() : null,
                    adm != null ? adm.batch() : null,
                    adm != null ? adm.prefOrder() : null,
                    adm != null ? adm.order() : null,
                    overall, trail);
            outcomeMap.put(st.id(), outcome);
            outcomeList.add(outcome);
        }

        // ================= 统计 =================
        Map<String, List<RunResult.Admission>> admissionsByPlan = new HashMap<>();
        for (RunResult.Admission a : admissions) {
            admissionsByPlan.computeIfAbsent(a.planId(), k -> new ArrayList<>()).add(a);
        }

        List<RunResult.PlanStat> planStats = new ArrayList<>();
        int effectiveTotal = 0;
        for (Dataset.Plan pl : plans) {
            Acc acc = planState.get(pl.id());
            int effective = acc.initial + acc.transferredIn - acc.transferredOut;
            List<RunResult.Admission> list = admissionsByPlan.getOrDefault(pl.id(), List.of());
            Integer minScore = null;
            RunResult.Admission last = null;
            for (RunResult.Admission a : list) {
                if (minScore == null || a.score() < minScore) {
                    minScore = a.score();
                }
                if (last == null || a.order() > last.order()) {
                    last = a;
                }
            }
            planStats.add(new RunResult.PlanStat(
                    pl.id(), pl.schoolId(), schoolName(schoolMap, pl.schoolId()), batch(pl),
                    category(pl), blankToNull(pl.quotaJuniorId()),
                    pl.quotaJuniorId() != null ? schoolName(schoolMap, pl.quotaJuniorId()) : "",
                    acc.initial, acc.transferredIn, acc.transferredOut, effective,
                    acc.admitted, acc.remaining, minScore,
                    last == null ? null : new RunResult.LastAdmitted(last.studentId(), last.studentName(),
                            last.score(), last.prefOrder(), last.tieNo(), last.order())));
            effectiveTotal += effective;
        }

        int maxScore = 0;
        for (Dataset.Student st : students) {
            if (score(st) > maxScore) {
                maxScore = score(st);
            }
        }
        int bandStart = Math.floorDiv(p.L(), 20) * 20;
        if (maxScore < bandStart) {
            maxScore = bandStart + 20;
        }
        List<RunResult.Band> distribution = new ArrayList<>();
        for (int lo = bandStart; lo <= maxScore; lo += 20) {
            int hi = lo + 20;
            int count = 0;
            for (RunResult.Admission a : admissions) {
                if (a.score() >= lo && a.score() < hi) {
                    count++;
                }
            }
            distribution.add(new RunResult.Band(lo, hi, lo + "–" + (hi - 1), count));
        }

        List<RunResult.BatchStat> batchStats = new ArrayList<>();
        for (int b = 1; b <= 4; b++) {
            int planCount = 0;
            int effective = 0;
            int admittedCount = 0;
            for (RunResult.PlanStat ps : planStats) {
                if (ps.batch() != b) {
                    continue;
                }
                planCount++;
                effective += ps.effective();
                admittedCount += ps.admitted();
            }
            batchStats.add(new RunResult.BatchStat(b, planCount, effective, admittedCount,
                    effective - admittedCount, effective > 0 ? admittedCount / (double) effective : 0));
        }

        Integer statMin = admissions.isEmpty() ? null
                : admissions.stream().mapToInt(RunResult.Admission::score).min().orElse(0);
        Integer statMax = admissions.isEmpty() ? null
                : admissions.stream().mapToInt(RunResult.Admission::score).max().orElse(0);
        RunResult.Stats stats = new RunResult.Stats(
                students.size(), admittedByStudent.size(), students.size() - admittedByStudent.size(),
                plans.size(), effectiveTotal, admissions.size(), effectiveTotal - admissions.size(),
                effectiveTotal > 0 ? admissions.size() / (double) effectiveTotal : 0,
                statMin, statMax, distribution, batchStats);

        String finalRunId = runId == null || runId.isBlank() ? newRunId() : runId;

        RunResult partial = new RunResult(finalRunId, LocalDateTime.now().toString(), year, p,
                DatasetVersion.of(dataset), maxBatch, tierLines(p), admissions, logs, transfers,
                toPlanStateMap(planState), planStats, outcomeMap, stats, outcomeList,
                List.of(), List.of());
        List<RunResult.ConstraintCheck> constraints = checkConstraints(dataset, partial);
        List<String> violations = new ArrayList<>();
        for (RunResult.ConstraintCheck c : constraints) {
            if (!c.ok()) {
                violations.add(c.name() + "：" + c.detail());
            }
        }
        return new RunResult(partial.runId(), partial.createdAt(), partial.year(), partial.params(),
                partial.dataVersion(), partial.maxBatch(), partial.tierLines(), partial.admissions(),
                partial.logs(), partial.transfers(), partial.planState(), partial.planStats(),
                partial.studentOutcome(), partial.stats(), partial.studentOutcomeList(),
                constraints, violations);
    }

    // ---------------- 批次处理 ----------------

    private static void processUnified(int batch, Dataset dataset, RunResult.Params p,
                                       Map<String, Dataset.School> schoolMap,
                                       Map<String, Dataset.Student> studentMap,
                                       Map<String, Acc> planState,
                                       Map<Integer, Map<Integer, List<Dataset.Preference>>> prefByBatchOrder,
                                       Map<String, RunResult.Admission> admittedByStudent,
                                       List<RunResult.Admission> admissions,
                                       List<RunResult.PlacementLog> logs,
                                       Map<String, String> skipMap, int[] orderSeq, int year) {
        Map<String, Dataset.Plan> unifiedPlans = new LinkedHashMap<>();
        for (Dataset.Plan pl : dataset.plans()) {
            if (batch(pl) == batch && "unified".equals(category(pl))) {
                unifiedPlans.put(pl.id(), pl);
            }
        }
        int tiers = tierCount(p);
        for (int t = 1; t <= tiers; t++) {
            for (int o = 1; o <= BATCH_PREF_LIMIT.get(batch); o++) {
                Map<String, List<Candidate>> buckets = new LinkedHashMap<>();
                for (Dataset.Preference pr : prefByBatchOrder.get(batch).getOrDefault(o, List.of())) {
                    Dataset.Plan plan = unifiedPlans.get(pr.planId());
                    if (plan == null) {
                        continue;
                    }
                    Dataset.Student st = studentMap.get(pr.studentId());
                    if (st == null || admittedByStudent.containsKey(st.id())) {
                        continue;
                    }
                    if (score(st) < planControl(plan, p)) {
                        markSkip(st, pr, score(st) < p.L() ? "低于最低控制线 L" : "低于该计划控制线",
                                planState, skipMap, logs, orderSeq);
                        continue;
                    }
                    Integer tier = tierOf(score(st), p);
                    if (tier == null || tier != t) {
                        continue;
                    }
                    buckets.computeIfAbsent(plan.id(), k -> new ArrayList<>())
                            .add(new Candidate(st, pr, 0));
                }
                for (Map.Entry<String, List<Candidate>> entry : buckets.entrySet()) {
                    Dataset.Plan plan = unifiedPlans.get(entry.getKey());
                    List<Candidate> list = entry.getValue();
                    list.sort(Comparator.comparing((Candidate c) -> score(c.student())).reversed()
                            .thenComparingInt(c -> tie(c.student())));
                    for (Candidate c : list) {
                        if (planState.get(plan.id()).remaining > 0) {
                            admit(c.student(), plan, c.pref(), "统招录取（第 " + order(c.pref()) + " 志愿）",
                                    schoolMap, planState, admittedByStudent, admissions, logs, orderSeq, year);
                        } else {
                            markSkip(c.student(), c.pref(), "计划已满", planState, skipMap, logs, orderSeq);
                        }
                    }
                }
            }
        }
    }

    // ---------------- 基础动作 ----------------

    private static void admit(Dataset.Student student, Dataset.Plan plan, Dataset.Preference pref,
                              String reason, Map<String, Dataset.School> schoolMap,
                              Map<String, Acc> planState,
                              Map<String, RunResult.Admission> admittedByStudent,
                              List<RunResult.Admission> admissions,
                              List<RunResult.PlacementLog> logs, int[] orderSeq, int year) {
        Acc acc = planState.get(plan.id());
        orderSeq[0]++;
        int before = acc.remaining;
        acc.remaining--;
        acc.admitted++;
        RunResult.Admission record = new RunResult.Admission(
                student.id(), student.name(), student.juniorId(), plan.id(), plan.schoolId(),
                schoolName(schoolMap, plan.schoolId()), batch(plan), category(plan),
                blankToNull(plan.quotaJuniorId()), order(pref), orderSeq[0], score(student), tie(student));
        admissions.add(record);
        admittedByStudent.put(student.id(), record);
        logs.add(new RunResult.PlacementLog(orderSeq[0], student.id(), plan.id(), batch(plan),
                order(pref), "admit", reason, before, acc.remaining));
    }

    private static void markSkip(Dataset.Student student, Dataset.Preference pref, String reason,
                                 Map<String, Acc> planState, Map<String, String> skipMap,
                                 List<RunResult.PlacementLog> logs, int[] orderSeq) {
        if (student == null || pref == null) {
            return;
        }
        String key = student.id() + "|" + batch(pref) + "|" + order(pref);
        if (skipMap.containsKey(key)) {
            return;
        }
        skipMap.put(key, reason);
        Acc acc = planState.get(pref.planId());
        int before = acc == null ? 0 : acc.remaining;
        logs.add(new RunResult.PlacementLog(orderSeq[0], student.id(), pref.planId(), batch(pref),
                order(pref), "skip", reason, before, before));
    }

    private static void transferOut(Dataset.Plan plan, Dataset.Plan target, int amount, int batch,
                                    TransferMeta meta, Map<String, Acc> planState,
                                    List<RunResult.Transfer> transfers, int[] transferSeq) {
        if (amount <= 0) {
            return;
        }
        Acc from = planState.get(plan.id());
        from.transferredOut += amount;
        from.remaining -= amount;
        Acc to = planState.get(target.id());
        to.transferredIn += amount;
        to.remaining += amount;
        transferSeq[0]++;
        transfers.add(new RunResult.Transfer(transferSeq[0], batch, plan.id(), plan.schoolId(),
                target.id(), amount, meta == null ? null : meta.schoolId(),
                meta == null ? null : meta.schoolRemaining(),
                meta != null));
    }

    private static Dataset.Plan unifiedPlanOf(List<Dataset.Plan> plans, String schoolId) {
        for (Dataset.Plan pl : plans) {
            if (eq(pl.schoolId(), schoolId) && batch(pl) == 3 && "unified".equals(category(pl))) {
                return pl;
            }
        }
        return null;
    }

    // ---------------- 规则与工具 ----------------

    public static String newRunId() {
        return "R" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMddHHmmss"))
                + "-" + ThreadLocalRandom.current().nextInt(1000, 10000);
    }

    public static RunResult.Params normalize(RunResult.Params params) {
        int year = params == null ? 2026 : params.year();
        int L = params == null ? 492 : params.L();
        int G1 = params == null ? 712 : params.G1();
        int delta = params == null ? 40 : params.delta();
        if (delta <= 0) {
            delta = 40;
        }
        if (G1 < L) {
            G1 = L;
        }
        return new RunResult.Params(year, L, G1, delta);
    }

    /** 分数所属梯度：1 为最高；低于 L 返回 null。等于梯度线归入较高梯度。 */
    public static Integer tierOf(int score, RunResult.Params params) {
        RunResult.Params p = normalize(params);
        if (score < p.L()) {
            return null;
        }
        if (score >= p.G1()) {
            return 1;
        }
        return (int) Math.ceil((p.G1() - score) / (double) p.delta()) + 1;
    }

    public static int tierCount(RunResult.Params params) {
        RunResult.Params p = normalize(params);
        return Math.max(1, (int) Math.ceil((p.G1() - p.L()) / (double) p.delta()) + 1);
    }

    public static List<RunResult.TierLine> tierLines(RunResult.Params params) {
        RunResult.Params p = normalize(params);
        int count = tierCount(p);
        List<RunResult.TierLine> out = new ArrayList<>();
        for (int k = 1; k <= count; k++) {
            if (k == 1) {
                out.add(new RunResult.TierLine(1, p.G1(), p.G1(), "第1梯度 ≥ " + p.G1()));
                continue;
            }
            int lo = k == count
                    ? Math.max(p.L(), p.G1() - (k - 1) * p.delta())
                    : p.G1() - (k - 1) * p.delta();
            int hi = p.G1() - (k - 2) * p.delta();
            String label = "第" + k + "梯度[" + lo + ", " + hi + ")";
            out.add(new RunResult.TierLine(k, lo, hi, label));
        }
        return out;
    }

    private static int planControl(Dataset.Plan plan, RunResult.Params p) {
        int line = plan.controlLine() == null ? p.L() : plan.controlLine();
        return Math.max(p.L(), line);
    }

    private static String fallbackReason(Dataset.Student st, Dataset.Plan plan, Dataset.Preference pr,
                                         RunResult.Params p,
                                         Map<String, Dataset.Qualification> qualMap,
                                         Map<String, Acc> planState) {
        if (score(st) < p.L()) {
            return "总分低于最低控制线 L";
        }
        if (score(st) < planControl(plan, p)) {
            return "低于该计划控制线";
        }
        if (batch(pr) == 1) {
            Dataset.Qualification q = qualMap.get(st.id() + "|" + plan.schoolId());
            if (q == null || !Boolean.TRUE.equals(q.qualified())) {
                return "不在自主招生资格名单";
            }
            return "考核排名未进入计划名额";
        }
        if (batch(pr) == 2 && !eq(st.juniorId(), plan.quotaJuniorId())) {
            return "非该初中名额，不能竞争";
        }
        Acc acc = planState.get(plan.id());
        if (acc != null && acc.remaining <= 0) {
            return "计划已满";
        }
        return "同梯度志愿竞争中未进入计划";
    }

    public static List<RunResult.ConstraintCheck> checkConstraints(Dataset dataset, RunResult result) {
        List<RunResult.ConstraintCheck> out = new ArrayList<>();
        List<Dataset.Student> students = dataset.students();
        List<Dataset.Plan> plans = dataset.plans();
        List<Dataset.Preference> prefs = dataset.preferences();
        List<RunResult.Admission> adm = result.admissions();
        Map<String, RunResult.PlanState> planState = result.planState();

        // ① 每人最多录取一次
        List<String> dup = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (RunResult.Admission a : adm) {
            if (!seen.add(a.studentId())) {
                dup.add(a.studentId());
            }
        }
        out.add(new RunResult.ConstraintCheck("C1", "每名考生每次模拟最多录取一次", dup.isEmpty(),
                dup.isEmpty() ? "通过，录取人数 " + adm.size() : "重复录取：" + String.join("、", dup)));

        // ② 录取人数不超过有效名额
        List<String> over = new ArrayList<>();
        for (Dataset.Plan pl : plans) {
            RunResult.PlanState st = planState.get(pl.id());
            if (st == null) {
                continue;
            }
            int effective = st.initial() + st.transferredIn() - st.transferredOut();
            if (st.admitted() > effective) {
                over.add(pl.id() + "（" + st.admitted() + "/" + effective + "）");
            }
        }
        out.add(new RunResult.ConstraintCheck("C2", "每条计划录取人数不超过有效名额", over.isEmpty(),
                over.isEmpty() ? "通过" : "超额计划：" + String.join("、", over)));

        // ③ 每条录取对应有效志愿并满足资格与分数
        List<String> invalid = new ArrayList<>();
        Set<String> prefMap = new HashSet<>();
        for (Dataset.Preference pr : prefs) {
            prefMap.add(pr.studentId() + "|" + batch(pr) + "|" + order(pr) + "|" + pr.planId());
        }
        Map<String, Dataset.Student> studentMap = new HashMap<>();
        for (Dataset.Student st : students) {
            studentMap.put(st.id(), st);
        }
        Map<String, Dataset.Plan> planMap = new HashMap<>();
        for (Dataset.Plan pl : plans) {
            planMap.put(pl.id(), pl);
        }
        Map<String, Dataset.Qualification> qualMap = new HashMap<>();
        for (Dataset.Qualification q : dataset.qualifications()) {
            qualMap.put(q.studentId() + "|" + q.schoolId(), q);
        }
        RunResult.Params params = result.params();
        for (RunResult.Admission a : adm) {
            Dataset.Student st = studentMap.get(a.studentId());
            Dataset.Plan plan = planMap.get(a.planId());
            if (st == null || plan == null) {
                invalid.add(a.studentId() + " 缺少考生或计划");
                continue;
            }
            if (!prefMap.contains(a.studentId() + "|" + a.batch() + "|" + a.prefOrder() + "|" + a.planId())) {
                invalid.add(a.studentId() + " 无对应有效志愿");
            }
            if (score(st) < params.L()) {
                invalid.add(a.studentId() + " 低于最低控制线");
            }
            if (score(st) < Math.max(params.L(),
                    plan.controlLine() == null ? params.L() : plan.controlLine())) {
                invalid.add(a.studentId() + " 低于计划控制线");
            }
            if (batch(plan) == 1) {
                Dataset.Qualification q = qualMap.get(a.studentId() + "|" + plan.schoolId());
                if (q == null || !Boolean.TRUE.equals(q.qualified())) {
                    invalid.add(a.studentId() + " 缺少自主招生资格");
                }
            }
            if (batch(plan) == 2 && !eq(st.juniorId(), plan.quotaJuniorId())) {
                invalid.add(a.studentId() + " 使用了非本初中名额");
            }
        }
        out.add(new RunResult.ConstraintCheck("C3", "每条录取记录对应有效志愿且满足资格与分数",
                invalid.isEmpty(),
                invalid.isEmpty() ? "通过" : String.join("；", invalid.subList(0, Math.min(6, invalid.size())))));

        // ④ 初始 + 转入 - 转出 = 已录 + 剩余
        List<String> imbalance = new ArrayList<>();
        for (Dataset.Plan pl : plans) {
            RunResult.PlanState st = planState.get(pl.id());
            if (st == null) {
                continue;
            }
            int effective = st.initial() + st.transferredIn() - st.transferredOut();
            if (effective != st.admitted() + st.remaining()) {
                imbalance.add(pl.id());
            }
        }
        out.add(new RunResult.ConstraintCheck("C4", "初始名额 + 转入 − 转出 = 已录取 + 剩余",
                imbalance.isEmpty(), imbalance.isEmpty() ? "通过" : "名额不守恒计划：" + String.join("、", imbalance)));

        // ⑤ 汇总与明细一致
        int sumAdmitted = 0;
        int sumEffective = 0;
        for (RunResult.PlanState st : planState.values()) {
            sumAdmitted += st.admitted();
            sumEffective += st.initial() + st.transferredIn() - st.transferredOut();
        }
        Set<String> admittedIds = new HashSet<>();
        for (RunResult.Admission a : adm) {
            admittedIds.add(a.studentId());
        }
        int expectedUnadmitted = students.size() - admittedIds.size();
        boolean ok5 = sumAdmitted == adm.size()
                && sumEffective == result.stats().effectiveTotal()
                && expectedUnadmitted == result.stats().unadmittedCount();
        out.add(new RunResult.ConstraintCheck("C5", "汇总统计与明细一致", ok5,
                ok5 ? "通过（明细 " + adm.size() + " = 汇总 " + sumAdmitted + "）"
                        : "不一致：明细 " + adm.size() + " / 汇总 " + sumAdmitted
                        + "，有效名额 " + sumEffective + " / " + result.stats().effectiveTotal()));
        return out;
    }

    private static Map<String, RunResult.PlanState> toPlanStateMap(Map<String, Acc> accs) {
        Map<String, RunResult.PlanState> out = new LinkedHashMap<>();
        for (Map.Entry<String, Acc> e : accs.entrySet()) {
            Acc a = e.getValue();
            out.put(e.getKey(), new RunResult.PlanState(a.initial, a.transferredIn, a.transferredOut,
                    a.admitted, a.remaining));
        }
        return out;
    }

    private static int quota(Dataset.Plan plan) {
        return plan.initialQuota() == null ? 0 : plan.initialQuota();
    }

    private static int batch(Dataset.Plan plan) {
        return plan.batch() == null ? 0 : plan.batch();
    }

    private static int batch(Dataset.Preference pref) {
        return pref.batch() == null ? 0 : pref.batch();
    }

    private static int order(Dataset.Preference pref) {
        return pref.order() == null ? 0 : pref.order();
    }

    private static String category(Dataset.Plan plan) {
        return plan.category() == null ? "" : plan.category();
    }

    private static int score(Dataset.Student st) {
        return st.score() == null ? 0 : st.score();
    }

    private static int tie(Dataset.Student st) {
        return st.tieNo() == null ? 0 : st.tieNo();
    }

    private static String schoolName(Map<String, Dataset.School> schools, String id) {
        Dataset.School s = schools.get(id);
        return s == null ? (id == null ? "" : id) : s.name();
    }

    private static String blankToNull(String value) {
        return value == null || value.isEmpty() ? null : value;
    }

    private static boolean eq(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }

    private record Candidate(Dataset.Student student, Dataset.Preference pref, int rank) {
    }

    private record TransferMeta(String schoolId, int schoolRemaining) {
    }

    private static final class Acc {
        private final int initial;
        private int transferredIn;
        private int transferredOut;
        private int admitted;
        private int remaining;

        private Acc(int initial) {
            this.initial = initial;
            this.remaining = initial;
        }
    }
}
