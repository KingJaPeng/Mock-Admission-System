import com.gzadmission.engine.AdmissionEngine;
import com.gzadmission.engine.RunResult;
import com.gzadmission.model.Dataset;
import com.gzadmission.service.DatasetGenerator;
import com.gzadmission.service.SelfTestService;
import com.gzadmission.service.ValidationService;

import java.io.PrintStream;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 测试与验收专用独立用例程序（同学 A）。
 *
 * 设计原则：
 * 1. 每个场景的“人工预期”按任务书第三、四部分的规则先手推，写在代码里，再调用系统执行；
 * 2. 不 import SelfTestService 的断言，仅把它作为“被测系统自带的自检接口”做交叉核对；
 * 3. 所有数据、预期、结果都打印到控制台并写入 UTF-8 文本，便于抄入 docs/test-report.md。
 *
 * 运行方式见 scripts/test/run-tests.ps1 -Mode engine。
 */
public final class EngineTestHarness {

    /** 统一规则参数：L=600，G1=700，Δ=40 → 第1梯度≥700，第2梯度[660,700)，第3梯度[620,660)，第4梯度[600,620)。 */
    static final RunResult.Params P = new RunResult.Params(2026, 600, 700, 40);

    private static final List<String[]> RESULTS = new ArrayList<>();
    private static final StringBuilder LOG = new StringBuilder();

    public static void main(String[] args) throws Exception {
        String outFile = args.length > 0 ? args[0] : "target-test-output.txt";

        line("=== 测试环境 ===");
        line("java.version        = " + System.getProperty("java.version"));
        line("java.vendor         = " + System.getProperty("java.vendor"));
        line("os.name             = " + System.getProperty("os.name") + " " + System.getProperty("os.version"));
        line("file.encoding       = " + System.getProperty("file.encoding"));
        line("规则参数            = year=" + P.year() + " L=" + P.L() + " G1=" + P.G1() + " delta=" + P.delta());
        line("梯度线              = " + AdmissionEngine.tierLines(P));
        line("");

        runScenarios();
        runFixture();
        runBoundary();
        runExceptions();
        runLargeScale();
        summary();

        try (PrintWriter w = new PrintWriter(outFile, StandardCharsets.UTF_8)) {
            w.print(LOG);
        }
        System.out.println("输出已写入：" + outFile);
    }

    // ==================================================================
    // 一、13 个必测场景（S01–S13），预期全部人工推演
    // ==================================================================
    private static void runScenarios() {
        line("=== 一、13 个必测场景（人工预期 → 系统实际） ===");

        // ---------- S01 梯度优先 ----------
        B b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 1);
        b.senior("HB", 3, false, false, 1);
        b.senior("HC", 3, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 1, 600, null);
        b.plan("PB", "HB", 3, "unified", 1, 600, null);
        b.plan("PC", "HC", 3, "unified", 1, 600, null);
        b.student("Z", "J1", 745, 1);
        b.student("X", "J1", 690, 1);
        b.student("Y", "J1", 630, 1);
        b.pref("Z", 3, 1, "PC");
        b.pref("X", 3, 1, "PC");
        b.pref("X", 3, 2, "PA");
        b.pref("Y", 3, 1, "PA");
        RunResult r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：Z(745)属第1梯度，第1志愿占满 PC；X(690)属第2梯度，第1志愿 PC 已满，
        // 第2志愿 PA 在第2梯度第2轮中被录取；Y(630)属第3梯度，第1志愿 PA 在第3梯度才轮到，已满。
        record("S01", "梯度优先：高梯度后志愿先于低梯度前志愿",
                "Z→PC(3-1)；X→PA(3-2)；Y=未录取(计划已满)",
                admLine(r) + "；" + verdicts(r, "Y"));

        // ---------- S02 同梯度志愿优先 ----------
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 2);
        b.senior("HB", 3, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 2, 600, null);
        b.plan("PB", "HB", 3, "unified", 1, 600, null);
        b.student("A1", "J1", 745, 1);
        b.student("B1", "J1", 705, 1);
        b.student("C1", "J1", 700, 1);
        b.pref("A1", 3, 1, "PB");
        b.pref("B1", 3, 1, "PB");
        b.pref("B1", 3, 2, "PA");
        b.pref("C1", 3, 1, "PA");
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演（与任务书第五部分“最低测试示例”同构，三人同属第1梯度）：
        // A1 第1志愿占满 PB；C1(700) 第1志愿 PA 在第1轮被录取；B1(705) 第1志愿 PB 已满，
        // 第2志愿 PA 要等同梯度第2轮，故后于 C1 录取 → 低分第1志愿优先于高分第2志愿。
        record("S02", "同梯度志愿优先：低分第1志愿先于高分第2志愿",
                "A1→PB(3-1)；C1→PA(3-1)；B1→PA(3-2)",
                admLine(r));
        record("S02b", "同梯度志愿优先对应的统计口径",
                "PA{最低分700,末位B1(705,志愿2,投档序3)}",
                planLine(r, "PA"));

        // ---------- S03 分数与同分序号 ----------
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 1);
        b.senior("HB", 3, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 1, 600, null);
        b.plan("PB", "HB", 3, "unified", 1, 600, null);
        b.student("T5", "J1", 690, 5);
        b.student("T2", "J1", 690, 2);
        b.student("T9", "J1", 695, 1);
        b.pref("T5", 3, 1, "PA");
        b.pref("T2", 3, 1, "PA");
        b.pref("T9", 3, 1, "PB");
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：同梯度同志愿先比总分；690 同分时同分序号小者优先，T2(序号2) 早于 T5(序号5)。
        record("S03", "分数与同分序号：总分降序、同分序号升序",
                "T2→PA(3-1)；T9→PB(3-1)；T5=未录取(计划已满)",
                admLine(r) + "；" + verdicts(r, "T5"));

        // ---------- S04 边界分数 ----------
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 5);
        b.plan("PA", "HA", 3, "unified", 5, 600, null);
        b.student("B700", "J1", 700, 1);
        b.student("B699", "J1", 699, 1);
        b.student("B660", "J1", 660, 1);
        b.student("B659", "J1", 659, 1);
        b.student("B600", "J1", 600, 1);
        b.student("B599", "J1", 599, 1);
        for (String sid : List.of("B700", "B699", "B660", "B659", "B600", "B599")) {
            b.pref(sid, 3, 1, "PA");
        }
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：G1=700 恰好等于梯度线归入第1梯度；660 恰等于第2梯度线归入第2梯度；
        // 600 恰等于 L 可录取；599 低 1 分不参与投档。名额 5，前 5 名录满。
        record("S04", "边界分数：等于控制线/梯度线可进入对应范围，低 1 分不可",
                "B700=录取；B699=录取；B660=录取；B659=录取；B600=录取；B599=未录取(总分低于全市最低控制线 L)",
                verdicts(r, "B700", "B699", "B660", "B659", "B600", "B599"));

        // ---------- S05 自主招生 ----------
        b = new B();
        b.junior("J1");
        b.senior("H1", 3, true, false, 1);
        b.plan("PS", "H1", 1, "self_admission", 1, 650, null);
        b.student("Q1", "J1", 700, 1);
        b.student("Q2", "J1", 690, 1);
        b.student("Q3", "J1", 745, 1);
        b.student("Q4", "J1", 640, 1);
        b.qual("Q1", "H1", 1);
        b.qual("Q2", "H1", 2);
        b.qual("Q3", "H1", 3, false);
        b.qual("Q4", "H1", 4);
        for (String sid : List.of("Q1", "Q2", "Q3", "Q4")) {
            b.pref(sid, 1, 1, "PS");
        }
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：名额 1。Q1 排名1且达控制线650→录取；Q2 排名2→计划已满；
        // Q3 无资格（即使 745 分也不能录）；Q4 有资格但 640 < 650 控制线→不录。
        record("S05", "自主招生：资格 + 控制线 + 考核排名",
                "Q1→PS(1-1)；Q2=未录取(计划已满)；Q3=未录取(不在自主招生资格名单)；Q4=未录取(低于该计划控制线)",
                admLine(r) + "；" + verdicts(r, "Q2", "Q3", "Q4"));

        // ---------- S06 跨批次排除 ----------
        b = new B();
        b.junior("J1");
        b.senior("H1", 3, false, true, 3);
        b.plan("PQ", "H1", 2, "quota_allocation", 1, 600, "J1");
        b.plan("PU", "H1", 3, "unified", 2, 600, null);
        b.student("A", "J1", 710, 1);
        b.student("B", "J1", 690, 1);
        b.student("C", "J1", 640, 1);
        b.pref("A", 2, 1, "PQ");
        b.pref("A", 3, 1, "PU");
        b.pref("B", 2, 1, "PQ");
        b.pref("B", 3, 1, "PU");
        b.pref("C", 3, 1, "PU");
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：批2名额1，A(710)>B(690) 同梯度同轮，A 录取、B 落选；
        // 批3：A 已录取退出，B(690,第2梯度) 先于 C(640,第3梯度) 录取。PU 共 2 人，未被 A 占用。
        record("S06", "跨批次排除：前批录取者退出，前批落选者继续",
                "A→PQ(2-1)；B→PU(3-1)；C→PU(3-1)；PU{有效2,录取2,剩余0}",
                admLine(r) + "；PU{" + planBrief(r, "PU") + "}");

        // ---------- S07 名额分配隔离 ----------
        b = new B();
        b.junior("J1");
        b.junior("J2");
        b.senior("H1", 3, false, true, 2);
        b.plan("PQ1", "H1", 2, "quota_allocation", 1, 600, "J1");
        b.plan("PQ2", "H1", 2, "quota_allocation", 1, 600, "J2");
        b.student("X1", "J1", 690, 1);
        b.student("Y1", "J2", 610, 1);
        b.student("Y2", "J2", 600, 1);
        b.pref("X1", 2, 1, "PQ2");
        b.pref("Y1", 2, 1, "PQ2");
        b.pref("Y2", 2, 1, "PQ2");
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：PQ2 只属于 J2。X1 属 J1，即使 690 分也不能竞争 J2 的名额；
        // J2 内 Y1(610)>Y2(600)，Y1 录取；PQ1（J1 名额）无人可用→0 录取。
        record("S07", "名额分配隔离：只能竞争所属初中名额",
                "Y1→PQ2(2-1)；X1=未录取(非该初中名额，不能竞争)；Y2=未录取(计划已满)；PQ1{有效1,录取0,剩余1}",
                admLine(r) + "；" + verdicts(r, "X1", "Y2") + "；PQ1{" + planBrief(r, "PQ1") + "}");

        // ---------- S08 名额结转 ----------
        b = new B();
        b.junior("J1");
        b.junior("J2");
        b.senior("H1", 3, true, true, 10);
        b.plan("PS", "H1", 1, "self_admission", 1, 600, null);
        b.plan("PQ1", "H1", 2, "quota_allocation", 3, 600, "J1");
        b.plan("PQ2", "H1", 2, "quota_allocation", 2, 600, "J2");
        b.plan("PU", "H1", 3, "unified", 4, 600, null);
        b.student("S1", "J1", 745, 1);
        b.student("S2", "J1", 650, 1);
        b.qual("S1", "H1", 1);
        b.pref("S1", 1, 1, "PS");
        b.pref("S2", 3, 1, "PU");
        Dataset ds8 = b.build();
        r = AdmissionEngine.run(ds8, P, 4);
        // 人工推演：自招 1 个被 S1 用掉，无结余；名额分配 3+2 全空 → 单次结转到 PU；
        // PU 有效 = 4 + 5 = 9，S2 录取 1 人，剩余 8。结转流水 2 条（PQ1、PQ2 各一条）。
        record("S08", "名额结转：余额并入第三批统招，且只结转一次",
                "PU{有效9,录取1,剩余8}；结转2条；重复运行后{有效9,结转2条}",
                "PU{" + planBrief(r, "PU") + "}；结转" + r.transfers().size() + "条；重复运行后{有效"
                        + planStat(r2(ds8), "PU").effective() + ",结转" + r2(ds8).transfers().size() + "条}");

        // ---------- S09 不足额与空结果 ----------
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 5);
        b.senior("HB", 3, false, false, 2);
        b.plan("PA", "HA", 3, "unified", 5, 600, null);
        b.plan("PB", "HB", 3, "unified", 2, 600, null);
        b.student("S1", "J1", 650, 1);
        b.pref("S1", 3, 1, "PA");
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：PA 只有 1 人报考→录 1 剩 4，不强行录满；PB 无人报考→0 录取，
        // 最低录取分与末位考生均为“无”（null），不能用 0 代替。
        record("S09", "不足额与空结果：不强行录满，无录取显示“无”",
                "PA{有效5,录取1,剩余4,最低分650,末位S1(650,志愿1,投档序1)}；PB{有效2,录取0,剩余2,最低分=无,末位无}",
                "PA{" + planDetail(r, "PA") + "}；PB{" + planDetail(r, "PB") + "}");

        // ---------- S10 统计口径差异 ----------
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 2);
        b.senior("HB", 3, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 2, 600, null);
        b.plan("PB", "HB", 3, "unified", 1, 600, null);
        b.student("X", "J1", 700, 1);
        b.student("Y", "J1", 730, 1);
        b.student("Z", "J1", 745, 1);
        b.pref("X", 3, 1, "PA");
        b.pref("Z", 3, 1, "PB");
        b.pref("Y", 3, 1, "PB");
        b.pref("Y", 3, 2, "PA");
        r = AdmissionEngine.run(b.build(), P, 4);
        // 人工推演：PA 先录第1志愿 X(700)，第2轮再录 Y(730)。最低录取分=700，
        // 末位考生=最后投档的 Y(730,第2志愿)，两者不同，不能混算。
        record("S10", "统计口径差异：末位考生分数可高于最低录取分",
                "PA{最低分700,末位Y(730,志愿2,投档序3)}",
                planLine(r, "PA"));

        // ---------- S11 异常输入 ----------
        b = new B();
        b.junior("J1");
        b.senior("H1", 3, false, false, 1);
        b.plan("PA", "H1", 3, "unified", 1, 600, null);
        b.student("D1", "J1", 700, 1);
        b.student("D1", "J1", 680, 1);
        b.student("D2", "J1", 1000, 2);
        b.student("D3", "J1", 690, 1);
        b.student("D4", "J1", 700, 1);
        b.pref("D1", 3, 1, "PA");
        b.pref("D1", 3, 2, "PA");
        b.pref("D2", 3, 1, "PX");
        Map<String, Object> rep = new ValidationService().validate(b.build());
        record("S11", "异常输入：重复考生/非法分数/重复同分序号/重复志愿/无效计划",
                "ok=false 错误数=5 命中[考生编号重复][总分非法][同分序号重复][同一考生重复填报同一计划][志愿引用不存在计划]",
                "ok=" + rep.get("ok") + " 错误数=" + errors(rep).size() + " 命中" + hit(errors(rep),
                        "考生编号重复", "总分非法", "同分序号重复", "同一考生重复填报同一计划", "志愿引用不存在计划"));
        line("    错误明细：" + String.join(" | ", errors(rep)));

        // ---------- S12 可重复运行 ----------
        Dataset master = master();
        RunResult m1 = AdmissionEngine.run(master, P, 4);
        RunResult m2 = AdmissionEngine.run(master, P, 4);
        // 人工预期：同一数据快照两次完整投档，录取名单/志愿/分数/结转完全相同，不叠加。
        record("S12", "可重复运行：同一快照结果一致、不叠加旧录取",
                "两次运行签名一致：true；录取14条；结转1条",
                "两次运行签名一致：" + signature(m1).equals(signature(m2)) + "；录取"
                        + m2.admissions().size() + "条；结转" + m2.transfers().size() + "条");

        // ---------- S13 五条硬约束 ----------
        record("S13", "系统硬约束：5 条同时满足",
                "5/5 通过；违规0",
                m1.constraints().size() + "/5 通过；违规" + m1.violations().size());
        for (RunResult.ConstraintCheck c : m1.constraints()) {
            line("    " + c.id() + " " + (c.ok() ? "通过" : "未通过") + " " + c.name() + " → " + c.detail());
        }
        line("");

        // ---------- 交叉核对：系统自带 /api/tests ----------
        line("=== 交叉核对：系统自带 SelfTestService（GET /api/tests 的数据来源） ===");
        List<SelfTestService.TestResult> own = new SelfTestService().runAll();
        int pass = 0;
        for (SelfTestService.TestResult t : own) {
            if (t.pass()) {
                pass++;
            } else {
                line("    未通过：" + t.code() + " " + t.name() + "：" + t.detail());
            }
        }
        record("X01", "系统自带 13 场景自检接口",
                "13/13 通过", pass + "/" + own.size() + " 通过");
        line("");
    }

    // ==================================================================
    // 二、小数据集（16 考生 / 2 初中 / 4 高中）人工预期 vs 实际
    // ==================================================================
    private static void runFixture() {
        line("=== 二、小数据集完整投档：人工预期 vs 实际结果 ===");
        Dataset ds = master();
        RunResult r = AdmissionEngine.run(ds, P, 4);
        line("运行 ID=" + r.runId() + " 数据版本=" + r.dataVersion() + " 执行批次=1.." + r.maxBatch());
        line("录取明细（按投档顺序）：");
        for (RunResult.Admission a : r.admissions()) {
            line("    " + a.studentId() + "(" + a.score() + "/同分" + a.tieNo() + ") → " + a.planId()
                    + " " + a.schoolName() + " 第" + a.batch() + "批 第" + a.prefOrder() + "志愿 投档序" + a.order());
        }
        line("计划与余额：");
        for (RunResult.PlanStat p : r.planStats()) {
            line("    " + p.planId() + " " + p.schoolName() + " 批" + p.batch() + " 初始" + p.initial()
                    + " 转入" + p.transferredIn() + " 转出" + p.transferredOut() + " 有效" + p.effective()
                    + " 录取" + p.admitted() + " 剩余" + p.remaining()
                    + " 最低分" + (p.minScore() == null ? "无" : p.minScore())
                    + " 末位" + lastText(p));
        }
        line("结转流水：");
        for (RunResult.Transfer t : r.transfers()) {
            line("    #" + t.seq() + " 第" + t.batch() + "批 " + t.fromPlanId() + " → " + t.toPlanId()
                    + " " + t.amount() + " 人（汇总标记=" + t.aggregated() + "）");
        }
        line("批次统计：");
        for (RunResult.BatchStat s : r.stats().batchStats()) {
            line("    第" + s.batch() + "批 计划" + s.planCount() + " 有效名额" + s.effective()
                    + " 录取" + s.admitted() + " 剩余" + s.remaining()
                    + " 完成率" + String.format("%.4f", s.completionRate()));
        }
        line("全员去向：");
        for (RunResult.StudentOutcome o : r.studentOutcomeList()) {
            line("    " + o.studentId() + "(" + o.score() + "/" + o.tieNo() + ") "
                    + (o.admitted() ? "录取" : "未录取") + " 梯度=" + o.tier() + " " + o.reason());
        }
        line("");

        record("F01", "小数据集录取总数（人工预期 14 / 16）",
                "14/16",
                r.stats().admittedCount() + "/" + r.stats().studentCount());
        record("F02", "小数据集未录取名单（人工预期 S14、S16）",
                "S14=未录取(总分低于全市最低控制线 L)；S16=未录取(总分低于全市最低控制线 L)",
                verdicts(r, "S14", "S16"));
        record("F03", "第一批：S01 录取，S02/S03 因名额已满落选（依据投档记录）",
                "S01→PS(1-1)；S02批1第1志愿=落选(计划已满)；S03批1第1志愿=落选(计划已满)",
                "S01→PS(1-1)；S02批1第1志愿=" + plog(r, "S02", 1, 1) + "；S03批1第1志愿="
                        + plog(r, "S03", 1, 1));
        record("F04", "第二批同分序号：S04 与 S15 同为 700 分，序号小的先录（依据投档记录）",
                "S04批2第1志愿=录取；S15批2第1志愿=落选(计划已满)",
                "S04批2第1志愿=" + plog(r, "S04", 2, 1) + "；S15批2第1志愿="
                        + plog(r, "S15", 2, 1));
        record("F05", "结转条数与额度（人工预期 1 条，PQ4→PU2 转 1）",
                "1条：PQ4→PU2 1人",
                r.transfers().size() + "条：" + (r.transfers().isEmpty() ? "无"
                        : r.transfers().get(0).fromPlanId() + "→" + r.transfers().get(0).toPlanId()
                        + " " + r.transfers().get(0).amount() + "人"));
        record("F06", "计划余额：PU1 剩4，PU2 有效4录2剩2，PU3 有效4录3剩1，PU4 有效3录1剩2",
                "PU1{有效5,录取1,剩余4}；PU2{有效4,录取2,剩余2}；PU3{有效4,录取3,剩余1}；PU4{有效3,录取1,剩余2}",
                "PU1{" + planBrief(r, "PU1") + "}；PU2{" + planBrief(r, "PU2") + "}；PU3{"
                        + planBrief(r, "PU3") + "}；PU4{" + planBrief(r, "PU4") + "}");
        record("F07", "名额分配四个计划均录满（人工预期 PQ1..PQ4 剩余 0）",
                "PQ1{2/0}；PQ2{2/0}；PQ3{1/0}；PQ4{1/0}",
                "PQ1{" + admittedRemain(r, "PQ1") + "}；PQ2{" + admittedRemain(r, "PQ2")
                        + "}；PQ3{" + admittedRemain(r, "PQ3") + "}；PQ4{" + admittedRemain(r, "PQ4") + "}");
        record("F08", "总体统计一致性（录取+剩余=有效名额）",
                "14+9=23",
                r.stats().admittedTotal() + "+" + r.stats().remainingTotal() + "=" + r.stats().effectiveTotal());
        line("");

        // 高分滑档对照：只把 S15 第二批第 1 志愿由 PQ1（J1 名额，与 S04 同分但序号靠后）
        // 改为 PQ3（H2 的 J1 名额，仅 1 个），成绩与计划完全不动
        line("=== 附：S15（700 分）志愿调整前后对照（仅改志愿，不动成绩与计划） ===");
        B b = new B();
        masterDefinition(b, "S15调整前");
        RunResult before = AdmissionEngine.run(b.build(), P, 4);
        B b2 = new B();
        masterDefinition(b2, "S15调整后");
        b2.removePrefs("S15");
        b2.pref("S15", 2, 1, "PQ3");
        b2.pref("S15", 3, 1, "PU1");
        RunResult after = AdmissionEngine.run(b2.build(), P, 4);
        line("调整前 S15：" + outcomeText(before, "S15"));
        line("调整后 S15：" + outcomeText(after, "S15"));
        line("调整前录取数：" + before.stats().admittedCount() + " 调整后录取数：" + after.stats().admittedCount());
        line("调整前 PU1 余额：" + planBrief(before, "PU1") + " 调整后 PU1 余额：" + planBrief(after, "PU1"));
        line("");
    }

    // ==================================================================
    // 三、边界测试（B 系列）
    // ==================================================================
    private static void runBoundary() {
        line("=== 三、边界测试 ===");

        // B01 梯度归属（G1=712, L=492, Δ=40，任务书给出的真实年度参数）
        RunResult.Params real = new RunResult.Params(2026, 492, 712, 40);
        StringBuilder sb = new StringBuilder();
        int[][] cases = {{712, 1}, {711, 2}, {672, 2}, {671, 3}, {632, 3}, {631, 4}, {592, 4},
                {591, 5}, {552, 5}, {551, 6}, {512, 6}, {511, 7}, {492, 7}};
        for (int[] c : cases) {
            Integer t = AdmissionEngine.tierOf(c[0], real);
            sb.append(c[0]).append("→").append(t == null ? "不参与" : "第" + t + "梯度").append(" ");
        }
        sb.append("491→").append(AdmissionEngine.tierOf(491, real) == null ? "不参与" : "错误");
        record("B01", "梯度归属：等于梯度线归入较高梯度，低于 L 不参与",
                "712→第1梯度 711→第2梯度 672→第2梯度 671→第3梯度 632→第3梯度 631→第4梯度 "
                        + "592→第4梯度 591→第5梯度 552→第5梯度 551→第6梯度 512→第6梯度 511→第7梯度 "
                        + "492→第7梯度 491→不参与",
                sb.toString().trim());

        // B02 计划控制线高于 L
        B b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 1, 620, null);
        b.student("U1", "J1", 610, 1);
        b.student("U2", "J1", 620, 1);
        b.pref("U1", 3, 1, "PA");
        b.pref("U2", 3, 1, "PA");
        RunResult r = AdmissionEngine.run(b.build(), P, 4);
        record("B02", "计划控制线 620：610 分不得录取，620 分可录取",
                "U2=录取；U1=未录取(低于该计划控制线)",
                verdicts(r, "U2", "U1"));

        // B03 空数据集
        RunResult empty = AdmissionEngine.run(Dataset.empty(2026), P, 4);
        record("B03", "空数据集：录取 0、硬约束不误报",
                "录取0；违规0；硬约束5条",
                "录取" + empty.admissions().size() + "；违规" + empty.violations().size()
                        + "；硬约束" + empty.constraints().size() + "条");

        // B04 名额为 0 的计划
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 0, 600, null);
        b.student("V1", "J1", 700, 1);
        b.pref("V1", 3, 1, "PA");
        r = AdmissionEngine.run(b.build(), P, 4);
        record("B04", "名额 0 的计划：不录取且不出现负余额",
                "PA{有效0,录取0,剩余0}；V1=未录取(计划已满)",
                "PA{" + planBrief(r, "PA") + "}；" + verdicts(r, "V1"));

        // B05 只填 1 个志愿且全部落选
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 1, 600, null);
        b.student("W1", "J1", 700, 1);
        b.student("W2", "J1", 690, 1);
        b.pref("W1", 3, 1, "PA");
        b.pref("W2", 3, 1, "PA");
        r = AdmissionEngine.run(b.build(), P, 4);
        record("B05", "志愿不足/落选：给出可解释原因且不强行录取",
                "W1=录取；W2=未录取(计划已满)；W2志愿轨迹1条",
                verdicts(r, "W1", "W2") + "；W2志愿轨迹"
                        + outcomeOf(r, "W2").trail().size() + "条");

        // B06 志愿序号越界（第 1 批只允许 1 个志愿）
        b = new B();
        b.junior("J1");
        b.senior("H1", 3, true, false, 2);
        b.plan("PS", "H1", 1, "self_admission", 2, 600, null);
        b.student("K1", "J1", 700, 1);
        b.qual("K1", "H1", 1);
        b.pref("K1", 1, 2, "PS");
        Map<String, Object> rep = new ValidationService().validate(b.build());
        record("B06", "志愿序号越界：第 1 批第 2 志愿应被拒绝",
                "ok=false 命中[志愿序号越界]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "志愿序号越界"));

        // B07 志愿批次与计划批次不一致
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 1);
        b.senior("H4", 4, false, false, 1);
        b.plan("PA", "HA", 3, "unified", 1, 600, null);
        b.plan("PD", "H4", 4, "unified", 1, 600, null);
        b.student("M1", "J1", 700, 1);
        b.pref("M1", 3, 1, "PD");
        rep = new ValidationService().validate(b.build());
        record("B07", "志愿批次与计划批次不一致：应拒绝",
                "ok=false 命中[志愿批次与计划批次不一致]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "志愿批次与计划批次不一致"));
        line("");

        // D 系列：梯度线预览（RunResult.tierLines）与实际投档梯度的一致性
        line("=== 附：梯度线预览与投档梯度的对照（缺陷定位用） ===");
        line("真实年度参数 G1=712 / L=492 / Δ=40，tierLines 输出：");
        for (RunResult.TierLine t : AdmissionEngine.tierLines(real)) {
            line("    " + t.label() + "  字段值 min=" + t.min() + " max=" + t.max());
        }
        List<RunResult.TierLine> lines = AdmissionEngine.tierLines(real);
        String t2 = lines.get(1).label();
        String t7 = lines.get(6).label();
        record("D01", "梯度线预览：第2梯度应为[672,712)，末梯度下界应不低于 L=492",
                "第2梯度[672, 712)；第7梯度[492, 512)",
                t2 + "；" + t7);

        // 同一志愿的落选原因，投档记录与志愿轨迹必须一致
        RunResult m = AdmissionEngine.run(master(), P, 4);
        String logReason = plog(m, "S02", 1, 1);
        String trailReason = trail(m, "S02", 1, 1);
        record("D02", "志愿轨迹与投档记录对同一志愿的解释一致（S02 第1批第1志愿）",
                "投档记录=落选(计划已满)；志愿轨迹=落选(计划已满)",
                "投档记录=" + logReason + "；志愿轨迹=" + trailReason);
        line("");
    }

    // ==================================================================
    // 四、异常数据校验（E 系列）
    // ==================================================================
    private static void runExceptions() {
        line("=== 四、异常数据校验（非法数据必须拒绝，不得静默通过） ===");

        // E01 名额分配计划缺生源初中
        B b = new B();
        b.junior("J1");
        b.senior("H1", 3, false, true, 2);
        b.plan("PQ", "H1", 2, "quota_allocation", 2, 600, null);
        b.student("E1", "J1", 700, 1);
        Map<String, Object> rep = new ValidationService().validate(b.build());
        record("E01", "名额分配计划缺生源初中",
                "ok=false 命中[缺少生源初中]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "缺少生源初中"));

        // E02 名额分配绑定不存在的初中
        b = new B();
        b.junior("J1");
        b.senior("H1", 3, false, true, 2);
        b.plan("PQ", "H1", 2, "quota_allocation", 2, 600, "J9");
        b.student("E1", "J1", 700, 1);
        rep = new ValidationService().validate(b.build());
        record("E02", "名额分配生源初中不存在",
                "ok=false 命中[生源初中不存在]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "生源初中不存在"));

        // E03 第四批高中设置自招/名额分配
        b = new B();
        b.junior("J1");
        b.senior("H4", 4, true, true, 2);
        b.plan("PS", "H4", 1, "self_admission", 1, 600, null);
        b.student("E1", "J1", 700, 1);
        rep = new ValidationService().validate(b.build());
        record("E03", "第四批高中不应有自招/名额分配",
                "ok=false 命中[不应设置自招或名额分配]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "不应设置自招或名额分配"));

        // E04 计划合计与总计划不一致
        b = new B();
        b.junior("J1");
        b.senior("H1", 3, false, false, 10);
        b.plan("PU", "H1", 3, "unified", 3, 600, null);
        b.student("E1", "J1", 700, 1);
        rep = new ValidationService().validate(b.build());
        record("E04", "计划切分合计与总计划不一致",
                "ok=false 命中[与总计划 10 不一致]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "与总计划 10 不一致"));

        // E05 自招考核排名重复
        b = new B();
        b.junior("J1");
        b.senior("H1", 3, true, false, 2);
        b.plan("PS", "H1", 1, "self_admission", 2, 600, null);
        b.student("E1", "J1", 700, 1);
        b.student("E2", "J1", 690, 1);
        b.qual("E1", "H1", 1);
        b.qual("E2", "H1", 1);
        rep = new ValidationService().validate(b.build());
        record("E05", "同一高中自招考核排名重复",
                "ok=false 命中[自招考核排名重复]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "自招考核排名重复"));

        // E06 同批次同序号重复志愿
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 2);
        b.senior("HB", 3, false, false, 2);
        b.plan("PA", "HA", 3, "unified", 2, 600, null);
        b.plan("PB", "HB", 3, "unified", 2, 600, null);
        b.student("E1", "J1", 700, 1);
        b.pref("E1", 3, 1, "PA");
        b.pref("E1", 3, 1, "PB");
        rep = new ValidationService().validate(b.build());
        record("E06", "同批次同序号重复填报",
                "ok=false 命中[同批次同序号重复]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "同批次同序号重复"));

        // E07 同分序号重复
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 2);
        b.plan("PA", "HA", 3, "unified", 2, 600, null);
        b.student("E1", "J1", 700, 1);
        b.student("E2", "J1", 700, 1);
        rep = new ValidationService().validate(b.build());
        record("E07", "同分序号在同一总分内重复",
                "ok=false 命中[同分序号重复]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "同分序号重复"));

        // E08 非法分数
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 2);
        b.plan("PA", "HA", 3, "unified", 2, 600, null);
        b.student("E1", "J1", 1000, 1);
        b.student("E2", "J1", -5, 2);
        rep = new ValidationService().validate(b.build());
        record("E08", "总分超出 0..900 范围",
                "ok=false 命中[总分非法]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "总分非法"));

        // E09 考生所属初中不存在
        b = new B();
        b.junior("J1");
        b.senior("HA", 3, false, false, 2);
        b.plan("PA", "HA", 3, "unified", 2, 600, null);
        b.student("E1", "J9", 700, 1);
        rep = new ValidationService().validate(b.build());
        record("E09", "考生所属初中不存在",
                "ok=false 命中[所属初中不存在]",
                "ok=" + rep.get("ok") + " 命中" + hit(errors(rep), "所属初中不存在"));

        // E10 合法数据必须通过校验
        b = new B();
        masterDefinition(b, "");
        rep = new ValidationService().validate(b.build());
        record("E10", "小数据集本身应通过校验（防止校验器误报）",
                "ok=true 错误0",
                "ok=" + rep.get("ok") + " 错误" + errors(rep).size()
                        + (errors(rep).isEmpty() ? "" : "：" + String.join(" | ", errors(rep))));
        line("");
    }

    // ==================================================================
    // 五、2 万规模数据完整投档
    // ==================================================================
    private static void runLargeScale() {
        line("=== 五、2 万考生完整投档（可重复执行，固定随机种子） ===");
        DatasetGenerator.Options opt = new DatasetGenerator.Options(2026, 20261117L,
                500, 150, 20000, 0, true, true, 492, 712, 40);
        DatasetGenerator generator = new DatasetGenerator();
        long t0 = System.currentTimeMillis();
        Dataset ds = generator.generate(opt);
        long genMs = System.currentTimeMillis() - t0;
        DatasetGenerator.Summary sum = generator.summarize(ds, 0, genMs);
        line("生成摘要：" + sum);
        line("数据版本：" + sum.dataVersion());

        RunResult.Params lp = new RunResult.Params(2026, 492, 712, 40);
        long t1 = System.currentTimeMillis();
        RunResult r = AdmissionEngine.run(ds, lp, 4);
        long runMs = System.currentTimeMillis() - t1;

        line("运行 ID=" + r.runId() + " 投档耗时=" + runMs + " ms 生成耗时=" + genMs + " ms");
        line("录取人数=" + r.stats().admittedCount() + "/" + r.stats().studentCount()
                + " 完成率=" + String.format("%.4f", r.stats().completionRate())
                + " 有效名额=" + r.stats().effectiveTotal()
                + " 未录取=" + r.stats().unadmittedCount());
        for (RunResult.BatchStat s : r.stats().batchStats()) {
            line("    第" + s.batch() + "批 计划" + s.planCount() + " 有效名额" + s.effective()
                    + " 录取" + s.admitted() + " 剩余" + s.remaining()
                    + " 完成率" + String.format("%.4f", s.completionRate()));
        }
        line("结转流水条数=" + r.transfers().size());
        for (RunResult.ConstraintCheck c : r.constraints()) {
            line("    硬约束 " + c.id() + " " + (c.ok() ? "通过" : "未通过") + " " + c.name());
        }
        record("L01", "2 万考生完整投档：硬约束无违规",
                "违规0", "违规" + r.violations().size() + (r.violations().isEmpty() ? "" : "：" + r.violations()));
        record("L02", "2 万考生：每条计划不超额（C2）与名额守恒（C4）",
                "C2=true；C4=true",
                "C2=" + flag(r, "C2") + "；C4=" + flag(r, "C4"));
        record("L03", "2 万考生：汇总与明细一致（C5）",
                "C5=true；明细录取数=汇总录取数",
                "C5=" + flag(r, "C5") + "；明细录取数" + (r.admissions().size() == r.stats().admittedTotal()
                        ? "=" : "≠") + "汇总录取数");
        record("L04", "2 万考生：每人最多录取一次（C1）",
                "C1=true",
                "C1=" + flag(r, "C1"));

        // 同种子重复生成 + 重复投档：结果必须一致
        long t2 = System.currentTimeMillis();
        Dataset ds2 = generator.generate(opt);
        boolean sameData = ds.meta().version().equals(ds2.meta().version());
        RunResult r2 = AdmissionEngine.run(ds2, lp, 4);
        boolean sameResult = signature(r).equals(signature(r2));
        record("L05", "同种子重复生成与重复投档：数据版本与结果一致",
                "数据版本一致=true；投档结果一致=true",
                "数据版本一致=" + sameData + "；投档结果一致=" + sameResult);
        line("    第二次生成+投档总耗时=" + (System.currentTimeMillis() - t2) + " ms");
        line("");
    }

    // ==================================================================
    // 汇总
    // ==================================================================
    private static void summary() {
        int pass = 0;
        for (String[] row : RESULTS) {
            if ("PASS".equals(row[4])) {
                pass++;
            }
        }
        line("=== 汇总 ===");
        line("用例总数=" + RESULTS.size() + " 通过=" + pass + " 未通过=" + (RESULTS.size() - pass));
        for (String[] row : RESULTS) {
            if (!"PASS".equals(row[4])) {
                line("    未通过：" + row[0] + " " + row[1]);
                line("        预期：" + row[2]);
                line("        实际：" + row[3]);
            }
        }
        line("=== 用例明细表（| 编号 | 场景 | 预期 | 实际 | 结果 |） ===");
        for (String[] row : RESULTS) {
            line("| " + row[0] + " | " + row[1] + " | " + row[2] + " | " + row[3] + " | " + row[4] + " |");
        }
    }

    // ==================================================================
    // 小数据集定义（16 考生 / 2 初中 / 4 高中）
    // ==================================================================
    private static Dataset master() {
        B b = new B();
        masterDefinition(b, "");
        return b.build();
    }

    /**
     * H1 总计划 10：自招 1（10%）+ 名额分配 2+2（50%）+ 统招 5
     * H2 总计划 6：名额分配 1+2（50%）+ 统招 3
     * H3 总计划 4：统招 4；H4（第四批）总计划 3：统招 3
     */
    private static void masterDefinition(B b, String tag) {
        b.junior("J1");
        b.junior("J2");
        b.senior("H1", 3, true, true, 10);
        b.senior("H2", 3, false, true, 6);
        b.senior("H3", 3, false, false, 4);
        b.senior("H4", 4, false, false, 3);
        b.plan("PS", "H1", 1, "self_admission", 1, 620, null);
        b.plan("PQ1", "H1", 2, "quota_allocation", 2, 600, "J1");
        b.plan("PQ2", "H1", 2, "quota_allocation", 2, 600, "J2");
        b.plan("PU1", "H1", 3, "unified", 5, 600, null);
        b.plan("PQ3", "H2", 2, "quota_allocation", 1, 600, "J1");
        b.plan("PQ4", "H2", 2, "quota_allocation", 2, 600, "J2");
        b.plan("PU2", "H2", 3, "unified", 3, 600, null);
        b.plan("PU3", "H3", 3, "unified", 4, 600, null);
        b.plan("PU4", "H4", 4, "unified", 3, 600, null);

        b.student("S01", "J1", 745, 1);
        b.student("S02", "J1", 730, 1);
        b.student("S03", "J2", 712, 1);
        b.student("S04", "J1", 700, 1);
        b.student("S05", "J2", 688, 1);
        b.student("S06", "J1", 675, 1);
        b.student("S07", "J2", 665, 1);
        b.student("S08", "J2", 640, 1);
        b.student("S09", "J1", 628, 1);
        b.student("S10", "J2", 618, 1);
        b.student("S11", "J1", 605, 1);
        b.student("S12", "J2", 601, 1);
        b.student("S13", "J1", 600, 1);
        b.student("S14", "J2", 599, 1);
        b.student("S15", "J1", 700, 2);
        b.student("S16", "J2", 540, 1);

        b.qual("S01", "H1", 1);
        b.qual("S02", "H1", 2);
        b.qual("S03", "H1", 3);

        b.pref("S01", 1, 1, "PS");
        b.pref("S02", 1, 1, "PS");
        b.pref("S03", 1, 1, "PS");

        b.pref("S02", 2, 1, "PQ1");
        b.pref("S03", 2, 1, "PQ2");
        b.pref("S04", 2, 1, "PQ1");
        b.pref("S05", 2, 1, "PQ2");
        b.pref("S06", 2, 1, "PQ1");
        b.pref("S06", 2, 2, "PQ3");
        b.pref("S07", 2, 1, "PQ4");
        b.pref("S07", 2, 2, "PQ2");
        b.pref("S08", 2, 1, "PQ2");
        b.pref("S09", 2, 1, "PQ3");
        b.pref("S15", 2, 1, "PQ1");

        b.pref("S01", 3, 1, "PU1");
        b.pref("S01", 3, 2, "PU3");
        b.pref("S03", 3, 1, "PU1");
        b.pref("S05", 3, 1, "PU1");
        b.pref("S06", 3, 1, "PU2");
        b.pref("S08", 3, 1, "PU2");
        b.pref("S08", 3, 2, "PU1");
        b.pref("S09", 3, 1, "PU3");
        b.pref("S09", 3, 2, "PU1");
        b.pref("S10", 3, 1, "PU2");
        b.pref("S11", 3, 1, "PU3");
        b.pref("S13", 3, 1, "PU3");
        b.pref("S14", 3, 1, "PU1");
        b.pref("S15", 3, 1, "PU1");
        b.pref("S16", 3, 1, "PU3");

        b.pref("S12", 4, 1, "PU4");
        b.pref("S16", 4, 1, "PU4");
    }

    // ==================================================================
    // 工具
    // ==================================================================

    private static RunResult r2(Dataset ds) {
        return AdmissionEngine.run(ds, P, 4);
    }

    private static String flag(RunResult r, String id) {
        for (RunResult.ConstraintCheck c : r.constraints()) {
            if (c.id().equals(id)) {
                return String.valueOf(c.ok());
            }
        }
        return "缺失";
    }

    private static String admLine(RunResult r) {
        List<String> items = new ArrayList<>();
        for (RunResult.Admission a : r.admissions()) {
            items.add(a.studentId() + "→" + a.planId() + "(" + a.batch() + "-" + a.prefOrder() + ")");
        }
        return items.isEmpty() ? "无录取" : String.join("；", items);
    }

    private static String verdicts(RunResult r, String... sids) {
        List<String> items = new ArrayList<>();
        for (String sid : sids) {
            RunResult.StudentOutcome o = outcomeOf(r, sid);
            if (o == null) {
                items.add(sid + "=无此考生");
            } else if (o.admitted()) {
                items.add(sid + "=录取");
            } else {
                items.add(sid + "=未录取(" + stripPrefix(o.reason()) + ")");
            }
        }
        return String.join("；", items);
    }

    private static RunResult.StudentOutcome outcomeOf(RunResult r, String sid) {
        return r.studentOutcome().get(sid);
    }

    private static String outcomeText(RunResult r, String sid) {
        RunResult.StudentOutcome o = r.studentOutcome().get(sid);
        return o == null ? "无此考生" : (o.admitted() ? "录取 " + o.planId() + " 第" + o.batch()
                + "批第" + o.prefOrder() + "志愿" : "未录取：" + stripPrefix(o.reason()));
    }

    private static String stripPrefix(String reason) {
        return reason == null ? "" : reason.replace("未录取：", "");
    }

    private static RunResult.PlanStat planStat(RunResult r, String planId) {
        for (RunResult.PlanStat p : r.planStats()) {
            if (p.planId().equals(planId)) {
                return p;
            }
        }
        throw new IllegalStateException("没有计划 " + planId);
    }

    private static String planBrief(RunResult r, String planId) {
        RunResult.PlanStat p = planStat(r, planId);
        return "有效" + p.effective() + ",录取" + p.admitted() + ",剩余" + p.remaining();
    }

    private static String admittedRemain(RunResult r, String planId) {
        RunResult.PlanStat p = planStat(r, planId);
        return p.admitted() + "/" + p.remaining();
    }

    private static String planDetail(RunResult r, String planId) {
        RunResult.PlanStat p = planStat(r, planId);
        return "有效" + p.effective() + ",录取" + p.admitted() + ",剩余" + p.remaining()
                + ",最低分" + (p.minScore() == null ? "=无" : p.minScore()) + ",末位" + lastText(p);
    }

    private static String plog(RunResult r, String sid, int batch, int order) {
        for (RunResult.PlacementLog g : r.logs()) {
            if (g.studentId().equals(sid) && g.batch() == batch && g.prefOrder() == order) {
                return "admit".equals(g.type()) ? "录取" : "落选(" + g.reason() + ")";
            }
        }
        return "无该投档记录";
    }

    private static String trail(RunResult r, String sid, int batch, int order) {
        RunResult.StudentOutcome o = outcomeOf(r, sid);
        if (o == null) {
            return "无此考生";
        }
        for (RunResult.TrailItem t : o.trail()) {
            if (t.batch() == batch && t.order() == order) {
                return "录取".equals(t.status()) ? "录取" : t.status() + "(" + t.reason() + ")";
            }
        }
        return "无该志愿";
    }

    private static String planLine(RunResult r, String planId) {
        RunResult.PlanStat p = planStat(r, planId);
        return planId + "{最低分" + (p.minScore() == null ? "无" : p.minScore()) + ",末位" + lastText(p) + "}";
    }

    private static String lastText(RunResult.PlanStat p) {
        if (p.lastAdmitted() == null) {
            return "无";
        }
        return p.lastAdmitted().studentId() + "(" + p.lastAdmitted().score() + ",志愿"
                + p.lastAdmitted().prefOrder() + ",投档序" + p.lastAdmitted().order() + ")";
    }

    private static String signature(RunResult r) {
        StringBuilder sb = new StringBuilder();
        for (RunResult.Admission a : r.admissions()) {
            sb.append(a.studentId()).append(':').append(a.planId()).append(':').append(a.batch())
                    .append(':').append(a.prefOrder()).append(':').append(a.score()).append('|');
        }
        for (RunResult.Transfer t : r.transfers()) {
            sb.append(t.fromPlanId()).append("->").append(t.toPlanId()).append(':').append(t.amount()).append('|');
        }
        return sb.toString();
    }

    @SuppressWarnings("unchecked")
    private static List<String> errors(Map<String, Object> report) {
        Object v = report.get("errors");
        return v == null ? List.of() : (List<String>) v;
    }

    private static String hit(List<String> errors, String... keywords) {
        List<String> found = new ArrayList<>();
        List<String> miss = new ArrayList<>();
        for (String kw : keywords) {
            if (errors.stream().anyMatch(e -> e.contains(kw))) {
                found.add("[" + kw + "]");
            } else {
                miss.add("[" + kw + "]");
            }
        }
        return miss.isEmpty() ? String.join("", found) : "未命中" + String.join("", miss);
    }

    private static void record(String code, String name, String expected, String actual) {
        String pass = expected.equals(actual) ? "PASS" : "FAIL";
        RESULTS.add(new String[]{code, name, expected, actual, pass});
        line("[" + pass + "] " + code + " " + name);
        line("    预期：" + expected);
        line("    实际：" + actual);
        if (!"PASS".equals(pass)) {
            line("    >>> 预期与实际不一致，需判定是实现缺陷还是人工推演有误");
        }
    }

    private static void line(String s) {
        System.out.println(s);
        LOG.append(s).append(System.lineSeparator());
    }

    /** 测试数据构造器：故意与 SelfTestService 的 Builder 分开，避免共用被测代码。 */
    private static final class B {
        private final List<Dataset.School> juniors = new ArrayList<>();
        private final List<Dataset.School> seniors = new ArrayList<>();
        private final List<Dataset.Student> students = new ArrayList<>();
        private final List<Dataset.Plan> plans = new ArrayList<>();
        private final List<Dataset.Qualification> quals = new ArrayList<>();
        private final List<Dataset.Preference> prefs = new ArrayList<>();
        private int seq = 0;

        void junior(String id) {
            juniors.add(new Dataset.School(id, "初中" + id, "junior", null, null, false, false, 0));
        }

        void senior(String id, int batch, boolean self, boolean quota, int total) {
            seniors.add(new Dataset.School(id, "高中" + id, "senior",
                    batch == 4 ? "non_demonstration" : "demonstration", batch, self, quota, total));
        }

        void student(String id, String juniorId, int score, int tieNo) {
            students.add(new Dataset.Student(id, "考生" + id, juniorId, score, tieNo));
        }

        void plan(String id, String schoolId, int batch, String category, int quota,
                  int controlLine, String quotaJuniorId) {
            plans.add(new Dataset.Plan(id, 2026, schoolId, batch, category, quota, controlLine, quotaJuniorId));
        }

        void qual(String studentId, String schoolId, int rank) {
            qual(studentId, schoolId, rank, true);
        }

        void qual(String studentId, String schoolId, int rank, boolean qualified) {
            quals.add(new Dataset.Qualification("Q-" + studentId + "-" + schoolId, 2026, studentId,
                    schoolId, qualified, rank));
        }

        void pref(String studentId, int batch, int order, String planId) {
            prefs.add(new Dataset.Preference("PF" + (++seq), 2026, studentId, batch, order, planId));
        }

        void removePrefs(String studentId) {
            prefs.removeIf(p -> p.studentId().equals(studentId));
        }

        Dataset build() {
            return new Dataset(new Dataset.Meta(2026, null, "acceptance-test", null, null, null),
                    juniors, seniors, students, plans, quals, prefs);
        }
    }

    private EngineTestHarness() {
    }

    static {
        // 保证控制台与文件编码一致
        try {
            System.setOut(new PrintStream(System.out, true, StandardCharsets.UTF_8));
        } catch (Exception ignored) {
            // 忽略：编码设置失败不影响测试结果
        }
    }
}
