package com.gzadmission.service;

import com.gzadmission.engine.AdmissionEngine;
import com.gzadmission.engine.RunResult;
import com.gzadmission.model.Dataset;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/**
 * 小数据集预测试：13 个必测场景与 5 条硬约束。
 * 所有预期均为人工推演结果，不由系统输出反推。
 */
@Service
public class SelfTestService {

    public static final RunResult.Params PARAMS = new RunResult.Params(2026, 600, 700, 40);

    public record TestResult(String code, String name, boolean pass, String detail) {
    }

    public record FixtureBundle(Dataset dataset, RunResult.Params params,
                                List<Map<String, String>> expectations) {
    }

    public List<TestResult> runAll() {
        List<TestResult> results = new ArrayList<>();
        results.add(check("S01", "梯度优先：高梯度后志愿优先于低梯度前志愿", this::s01));
        results.add(check("S02", "同梯度志愿优先：低分第一志愿优于高分第二志愿", this::s02));
        results.add(check("S03", "分数与同分顺序：总分降序、同分序号升序", this::s03));
        results.add(check("S04", "边界分数：等于控制线与梯度线可进入对应范围", this::s04));
        results.add(check("S05", "自主招生：资格 + 控制线 + 考核排名", this::s05));
        results.add(check("S06", "跨批次排除：前批录取退出，前批落选可继续", this::s06));
        results.add(check("S07", "名额分配隔离：只能竞争所属初中的名额", this::s07));
        results.add(check("S08", "名额结转：余额并入指定统招计划且只结转一次", this::s08));
        results.add(check("S09", "不足额与空结果：不强行录满", this::s09));
        results.add(check("S10", "统计口径差异：末位考生分数与最低录取分分列", this::s10));
        results.add(check("S11", "异常输入：重复考生、非法分数、重复志愿、无效计划", this::s11));
        results.add(check("S12", "可重复运行：同一快照结果一致、不叠加旧录取", this::s12));
        results.add(check("S13", "系统硬约束：5 条同时满足", this::s13));
        return results;
    }

    public FixtureBundle fixtureBundle() {
        return new FixtureBundle(fixture(), PARAMS, fixtureExpectations());
    }

    // ================= 小数据集（2 初中 / 4 高中 / 16 考生） =================

    public Dataset fixture() {
        Builder b = new Builder();
        b.junior("J001", "广州市第一中学");
        b.junior("J002", "广州市第二中学");

        b.senior("H001", "广州市第一高级中学", 3, true, true, 4);
        b.senior("H002", "广州市第二高级中学", 3, false, true, 3);
        b.senior("H003", "广州市第三高级中学", 3, false, false, 4);
        b.senior("H004", "广州市第四高级中学", 4, false, false, 2);

        b.plan("P0001", "H001", 1, "self_admission", 1, 600, null);
        b.plan("P0002", "H001", 2, "quota_allocation", 1, 600, "J001");
        b.plan("P0003", "H001", 2, "quota_allocation", 1, 600, "J002");
        b.plan("P0004", "H001", 3, "unified", 1, 600, null);
        b.plan("P0005", "H002", 2, "quota_allocation", 1, 600, "J001");
        b.plan("P0006", "H002", 2, "quota_allocation", 1, 600, "J002");
        b.plan("P0007", "H002", 3, "unified", 1, 600, null);
        b.plan("P0008", "H003", 3, "unified", 4, 600, null);
        b.plan("P0009", "H004", 4, "unified", 2, 600, null);

        String[][] rows = {
                {"S001", "J001", "752"}, {"S002", "J001", "731"}, {"S003", "J002", "718"},
                {"S004", "J001", "702"}, {"S005", "J002", "699"}, {"S006", "J001", "685"},
                {"S007", "J002", "672"}, {"S008", "J002", "661"}, {"S009", "J001", "658"},
                {"S010", "J002", "640"}, {"S011", "J001", "627"}, {"S012", "J002", "621"},
                {"S013", "J001", "619"}, {"S014", "J002", "602"}, {"S015", "J001", "599"},
                {"S016", "J002", "540"}
        };
        for (String[] row : rows) {
            b.student(row[0], row[1], Integer.parseInt(row[2]), 1);
        }

        b.qual("S001", "H001", 1);
        b.qual("S002", "H001", 2);
        b.qual("S003", "H001", 3);

        b.pref("S001", 1, 1, "P0001");
        b.pref("S002", 1, 1, "P0001");
        b.pref("S003", 1, 1, "P0001");

        b.pref("S002", 2, 1, "P0002");
        b.pref("S003", 2, 1, "P0003");
        b.pref("S004", 2, 1, "P0002");
        b.pref("S005", 2, 1, "P0003");
        b.pref("S006", 2, 1, "P0002");
        b.pref("S007", 2, 1, "P0003");
        b.pref("S007", 2, 2, "P0006");
        b.pref("S008", 2, 1, "P0006");
        b.pref("S009", 2, 1, "P0002");
        b.pref("S009", 2, 2, "P0005");
        b.pref("S010", 2, 1, "P0006");
        b.pref("S010", 2, 2, "P0003");
        b.pref("S011", 2, 1, "P0002");
        b.pref("S011", 2, 2, "P0005");
        b.pref("S012", 2, 1, "P0003");
        b.pref("S012", 2, 2, "P0006");
        b.pref("S013", 2, 1, "P0005");
        b.pref("S014", 2, 1, "P0006");

        b.pref("S001", 3, 1, "P0004");
        b.pref("S001", 3, 2, "P0008");
        b.pref("S004", 3, 1, "P0008");
        b.pref("S004", 3, 2, "P0004");
        b.pref("S004", 3, 3, "P0007");
        b.pref("S005", 3, 1, "P0007");
        b.pref("S005", 3, 2, "P0008");
        b.pref("S006", 3, 1, "P0008");
        b.pref("S006", 3, 2, "P0004");
        b.pref("S007", 3, 1, "P0007");
        b.pref("S008", 3, 1, "P0008");
        b.pref("S008", 3, 2, "P0007");
        b.pref("S010", 3, 1, "P0007");
        b.pref("S011", 3, 1, "P0008");
        b.pref("S012", 3, 1, "P0007");
        b.pref("S012", 3, 2, "P0008");
        b.pref("S013", 3, 1, "P0008");
        b.pref("S014", 3, 1, "P0008");
        b.pref("S015", 3, 1, "P0008");

        b.pref("S013", 4, 1, "P0009");
        b.pref("S014", 4, 1, "P0009");
        b.pref("S015", 4, 1, "P0009");
        b.pref("S016", 4, 1, "P0009");

        return b.build();
    }

    public List<Map<String, String>> fixtureExpectations() {
        List<Map<String, String>> rows = new ArrayList<>();
        rows.add(expect("第一批（自主招生）", "S001 以考核排名 1 被 H001 录取；S002、S003 因名额已满不录取"));
        rows.add(expect("第二批（名额分配）", "S002→H001(J001 名额)、S003→H001(J002 名额)、S009→H002(J001 名额)、S008→H002(J002 名额)"));
        rows.add(expect("同梯度志愿优先", "S007 总分 672，高于 S008 的 661，但 S008 以第一志愿报 H002 名额优先录取，S007 第二志愿落选"));
        rows.add(expect("第三批（统招）", "S004、S006、S011、S012→H003；S005→H002；S007 因 H002 统招计划已满落选"));
        rows.add(expect("第四批（统招）", "S013、S014→H004；S015 599 分、S016 540 分低于 L=600 不参与录取"));
        rows.add(expect("未录取名单", "S007(672)、S010(640)、S015(599)、S016(540)，共 4 人"));
        rows.add(expect("录取总数", "12 / 16 人被录取"));
        rows.add(expect("最低分与末位", "H002 统招 P0007 录取最低分 699、末位考生 S005（699 分，第 1 志愿），二者相同属正常情形"));
        rows.add(expect("硬约束", "5 条硬约束全部通过，违规数 0"));
        return rows;
    }

    // ================= 13 个必测场景 =================

    private String s01() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, false, 3);
        b.plan("PA", "H1", 3, "unified", 1, 600, null);
        b.plan("PB", "H1", 3, "unified", 1, 600, null);
        b.plan("PC", "H1", 3, "unified", 1, 600, null);
        b.student("Z", "J1", 730, 1);
        b.student("X", "J1", 710, 1);
        b.student("Y", "J1", 690, 1);
        b.pref("Z", 3, 1, "PC");
        b.pref("X", 3, 1, "PC");
        b.pref("X", 3, 2, "PA");
        b.pref("Y", 3, 1, "PA");

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        RunResult.Admission a = admissionOf(r, "X");
        assertTrue(a != null && "PA".equals(a.planId()), "X 应被 PA 录取");
        assertTrue(a != null && a.prefOrder() == 2, "X 应通过第 2 志愿录取");
        assertTrue(admissionOf(r, "Y") == null, "Y 不应被录取（低梯度第 1 志愿不能优先于高梯度第 2 志愿）");
        return "X（710，第2志愿）先于 Y（690，第1志愿）录取到 PA，梯度优先生效";
    }

    private String s02() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, false, 3);
        b.plan("PA", "H1", 3, "unified", 2, 600, null);
        b.plan("PB", "H1", 3, "unified", 1, 600, null);
        b.student("A1", "J1", 730, 1);
        b.student("B1", "J1", 710, 1);
        b.student("C1", "J1", 690, 1);
        b.pref("A1", 3, 1, "PB");
        b.pref("B1", 3, 1, "PB");
        b.pref("B1", 3, 2, "PA");
        b.pref("C1", 3, 1, "PA");

        RunResult r = AdmissionEngine.run(b.build(), new RunResult.Params(2026, 600, 720, 40), 4);
        RunResult.Admission c = admissionOf(r, "C1");
        RunResult.Admission bb = admissionOf(r, "B1");
        RunResult.PlanStat pa = planStatOf(r, "PA");
        assertTrue(c != null && "PA".equals(c.planId()), "690 分考生应先被 PA 录取");
        assertTrue(bb != null && "PA".equals(bb.planId()) && bb.prefOrder() == 2, "710 分考生应通过第 2 志愿录取到 PA");
        assertTrue(pa.minScore() != null && pa.minScore() == 690, "PA 最低录取分应为 690，实际 " + pa.minScore());
        assertTrue(pa.lastAdmitted() != null && "B1".equals(pa.lastAdmitted().studentId()), "PA 末位考生应为 B1");
        assertTrue(pa.lastAdmitted() != null && pa.lastAdmitted().score() == 710
                && pa.lastAdmitted().prefOrder() == 2, "末位考生应为 710 分第 2 志愿");
        return "C1(690) 先录取，B1(710) 后录取；最低分 690、末位 B1（710，第2志愿）";
    }

    private String s03() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, false, 2);
        b.plan("PA", "H1", 3, "unified", 1, 600, null);
        b.plan("PB", "H1", 3, "unified", 1, 600, null);
        b.student("T5", "J1", 690, 5);
        b.student("T2", "J1", 690, 2);
        b.student("T9", "J1", 695, 1);
        b.pref("T5", 3, 1, "PA");
        b.pref("T2", 3, 1, "PA");
        b.pref("T9", 3, 1, "PB");

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        assertTrue(admissionOf(r, "T2") != null, "同分时应由同分序号小的 T2 录取");
        assertTrue(admissionOf(r, "T5") == null, "同分序号大的 T5 不应录取");
        assertTrue(admissionOf(r, "T9") != null, "更高分考生 T9 应录取");
        return "T9(695) 先录取；同分 690 时 tieNo=2 的 T2 优先于 tieNo=5 的 T5";
    }

    private String s04() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, false, 4);
        b.plan("PA", "H1", 3, "unified", 4, 600, null);
        b.student("B700", "J1", 700, 1);
        b.student("B699", "J1", 699, 1);
        b.student("B660", "J1", 660, 1);
        b.student("B600", "J1", 600, 1);
        b.student("B599", "J1", 599, 1);
        for (String sid : List.of("B700", "B699", "B660", "B600", "B599")) {
            b.pref(sid, 3, 1, "PA");
        }

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        assertTrue(r.stats().admittedCount() == 4, "应录取 4 人，实际 " + r.stats().admittedCount());
        assertTrue(admissionOf(r, "B700") != null, "等于 G1=700 应进入第一梯度并录取");
        assertTrue(admissionOf(r, "B660") != null, "等于第二梯度线 660 应进入第二梯度并录取");
        assertTrue(admissionOf(r, "B600") != null, "等于 L=600 应可参与录取");
        assertTrue(admissionOf(r, "B599") == null, "低于 L 1 分不应参与录取");
        RunResult.StudentOutcome o = outcomeOf(r, "B599");
        assertTrue(o != null && o.reason().contains("最低控制线"), "B599 应给出低于最低控制线的解释");
        return "700/660/600 边界分数均可录取，599 分不参与，原因可解释";
    }

    private String s05() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, true, false, 1);
        b.plan("PS", "H1", 1, "self_admission", 1, 650, null);
        b.student("Q1", "J1", 700, 1);
        b.student("Q2", "J1", 680, 1);
        b.student("Q3", "J1", 720, 1);
        b.student("Q4", "J1", 640, 1);
        b.qual("Q1", "H1", 1);
        b.qual("Q2", "H1", 2);
        b.qual("Q3", "H1", 3, false);
        b.qual("Q4", "H1", 4);
        for (String sid : List.of("Q1", "Q2", "Q3", "Q4")) {
            b.pref(sid, 1, 1, "PS");
        }

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        assertTrue(admissionOf(r, "Q1") != null && admissionOf(r, "Q2") == null, "应按考核排名录取 Q1");
        assertTrue(admissionOf(r, "Q3") == null, "未获资格者不应录取");
        assertTrue(admissionOf(r, "Q4") == null, "低于计划控制线者不应录取");
        assertTrue(outcomeOf(r, "Q3").trail().get(0).reason().contains("资格"), "Q3 应提示资格不符");
        assertTrue(outcomeOf(r, "Q4").trail().get(0).reason().contains("控制线"), "Q4 应提示低于控制线");
        return "资格 + 控制线 + 考核排名三项条件同时校验，Q1 录取";
    }

    private String s06() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, true, 4);
        b.plan("P2", "H1", 2, "quota_allocation", 1, 600, "J1");
        b.plan("P3", "H1", 3, "unified", 2, 600, null);
        b.student("A", "J1", 700, 1);
        b.student("B", "J1", 710, 1);
        b.student("C", "J1", 690, 1);
        b.pref("A", 2, 1, "P2");
        b.pref("A", 3, 1, "P3");
        b.pref("B", 2, 1, "P2");
        b.pref("B", 3, 1, "P3");
        b.pref("C", 3, 1, "P3");

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        assertTrue(admissionOf(r, "B").batch() == 2, "B 应在前批（第二批）录取");
        assertTrue(admissionOf(r, "A").batch() == 3, "A 前批落选后应继续第三批");
        assertTrue(planStatOf(r, "P3").admitted() == 2, "前批已录取者不应占用第三批名额，P3 应为 2 人");
        return "B 第二批录取后退出；A 前批落选进入第三批，P3 名额未被前批录取者占用";
    }

    private String s07() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.junior("J2", null);
        b.senior("H1", null, 3, false, true, 3);
        b.plan("PQ1", "H1", 2, "quota_allocation", 1, 600, "J1");
        b.plan("PQ2", "H1", 2, "quota_allocation", 1, 600, "J2");
        b.student("X1", "J1", 690, 1);
        b.student("Y1", "J2", 610, 1);
        b.student("Y2", "J2", 600, 1);
        b.pref("X1", 2, 1, "PQ2");
        b.pref("Y1", 2, 1, "PQ2");
        b.pref("Y2", 2, 1, "PQ2");

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        assertTrue(admissionOf(r, "X1") == null, "J1 考生不能竞争 J2 的名额");
        assertTrue(admissionOf(r, "Y1") != null && "PQ2".equals(admissionOf(r, "Y1").planId()), "J2 高分考生应录取到 PQ2");
        assertTrue(planStatOf(r, "PQ1").admitted() == 0, "J1 的名额不应被 J2 考生挤占");
        assertTrue(outcomeOf(r, "X1").trail().get(0).reason().contains("非该初中名额"), "X1 应提示名额隔离");
        return "X1(690) 因非本初中名额落选；PQ1 零录取，名额未被挤占";
    }

    private String s08() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, true, true, 5);
        b.plan("PS", "H1", 1, "self_admission", 2, 600, null);
        b.plan("PQ", "H1", 2, "quota_allocation", 2, 600, "J1");
        b.plan("PU", "H1", 3, "unified", 1, 600, null);
        b.student("S1", "J1", 700, 1);
        b.student("S2", "J1", 650, 1);
        b.qual("S1", "H1", 1);
        b.pref("S1", 1, 1, "PS");
        b.pref("S2", 3, 1, "PU");

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        RunResult.PlanStat pu = planStatOf(r, "PU");
        assertTrue(pu.initial() == 1, "PU 初始名额应为 1");
        assertTrue(pu.transferredIn() == 3, "应转入 3 个名额（自招 1 + 名额分配 2），实际 " + pu.transferredIn());
        assertTrue(pu.effective() == 4, "PU 有效名额应为 4");
        assertTrue(pu.admitted() == 1 && pu.remaining() == 3, "PU 应录取 1 人、剩余 3");
        assertTrue(r.transfers().size() == 2, "结转流水应为 2 条，实际 " + r.transfers().size());

        RunResult r2 = AdmissionEngine.run(b.build(), PARAMS, 4);
        assertTrue(r2.transfers().size() == 2 && planStatOf(r2, "PU").effective() == 4,
                "重复运行不得再次增加名额");
        return "自招剩余 1 + 名额分配剩余 2 单次结转到第三批，有效名额 4；重复运行不叠加";
    }

    private String s09() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, false, 7);
        b.plan("PA", "H1", 3, "unified", 5, 600, null);
        b.plan("PB", "H1", 3, "unified", 2, 600, null);
        b.student("S1", "J1", 650, 1);
        b.pref("S1", 3, 1, "PA");

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        RunResult.PlanStat pa = planStatOf(r, "PA");
        RunResult.PlanStat pb = planStatOf(r, "PB");
        assertTrue(pa.admitted() == 1 && pa.remaining() == 4, "不足额计划不应强行录满");
        assertTrue(pb.admitted() == 0 && pb.remaining() == 2, "无人报考计划应保持零录取");
        assertTrue(pb.minScore() == null, "无人录取时最低分应为空值（界面显示\"无\"）");
        assertTrue(pb.lastAdmitted() == null, "无人录取时末位考生应为空");
        return "PA 录取 1 人剩余 4；PB 零录取、最低分与末位考生均为空值";
    }

    private String s10() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, false, 3);
        b.plan("PA", "H1", 3, "unified", 2, 600, null);
        b.plan("PB", "H1", 3, "unified", 1, 600, null);
        b.student("X", "J1", 700, 1);
        b.student("Y", "J1", 730, 1);
        b.student("Z", "J1", 740, 1);
        b.pref("X", 3, 1, "PA");
        b.pref("Z", 3, 1, "PB");
        b.pref("Y", 3, 1, "PB");
        b.pref("Y", 3, 2, "PA");

        RunResult r = AdmissionEngine.run(b.build(), PARAMS, 4);
        RunResult.PlanStat pa = planStatOf(r, "PA");
        assertTrue(pa.minScore() != null && pa.minScore() == 700, "最低录取分应为 700，实际 " + pa.minScore());
        assertTrue(pa.lastAdmitted() != null && "Y".equals(pa.lastAdmitted().studentId()), "末位考生应为 Y");
        assertTrue(pa.lastAdmitted() != null && pa.lastAdmitted().score() == 730
                && pa.lastAdmitted().prefOrder() == 2, "末位考生应为 730 分第 2 志愿");
        assertTrue(pa.lastAdmitted().score() != pa.minScore(), "末位考生分数不应与最低录取分混算");
        return "最低录取分 700（X），末位考生 Y（730，第2志愿），二者分别计算";
    }

    private String s11() {
        Builder b = new Builder();
        b.junior("J1", null);
        b.senior("H1", null, 3, false, false, 1);
        b.plan("PA", "H1", 3, "unified", 1, 600, null);
        b.student("D1", "J1", 700, 1);
        b.student("D1", "J1", 680, 1);
        b.student("D2", "J1", 1000, 2);
        b.student("D3", "J1", 690, 1);
        b.student("D4", "J1", 700, 1);
        b.pref("D1", 3, 1, "PA");
        b.pref("D1", 3, 2, "PA");
        b.pref("D2", 3, 1, "PX");

        Map<String, Object> v = new ValidationService().validate(b.build());
        assertTrue(!Boolean.TRUE.equals(v.get("ok")), "异常数据应校验失败");
        @SuppressWarnings("unchecked")
        List<String> errors = (List<String>) v.get("errors");
        assertTrue(errors.size() >= 5, "应至少发现 5 类错误，实际 " + errors.size() + "：" + String.join("；", errors));
        String text = String.join("；", errors);
        assertTrue(text.contains("考生编号重复"), "应识别重复考生");
        assertTrue(text.contains("总分非法"), "应识别非法分数");
        assertTrue(text.contains("同分序号重复"), "应识别重复同分序号");
        assertTrue(text.contains("重复填报同一计划"), "应识别重复志愿");
        assertTrue(text.contains("不存在计划"), "应识别无效计划");
        return "发现 " + errors.size() + " 项异常：重复考生、非法分数、重复同分序号、重复志愿、无效计划";
    }

    private String s12() {
        Dataset ds = fixture();
        RunResult r1 = AdmissionEngine.run(ds, PARAMS, 4);
        RunResult r2 = AdmissionEngine.run(ds, PARAMS, 4);
        assertTrue(key(r1).equals(key(r2)), "同一数据快照两次运行结果应完全一致");
        assertTrue(r1.admissions().size() == r2.admissions().size(), "重复运行不应叠加旧录取");
        assertTrue(r1.transfers().size() == r2.transfers().size(), "重复运行不应叠加结转");
        return "同一快照两次运行结果一致，录取 " + r1.admissions().size() + " 条，无叠加";
    }

    private String s13() {
        RunResult r = AdmissionEngine.run(fixture(), PARAMS, 4);
        assertTrue(r.constraints().size() == 5, "应校验 5 条硬约束");
        for (RunResult.ConstraintCheck c : r.constraints()) {
            assertTrue(c.ok(), c.id() + " " + c.name() + " 未通过：" + c.detail());
        }
        assertTrue(r.violations().isEmpty(), "违规数应为 0，实际 " + r.violations().size());
        return "5 条硬约束全部通过，违规数 0";
    }

    // ================= 工具 =================

    private static String key(RunResult r) {
        StringBuilder sb = new StringBuilder();
        for (RunResult.Admission a : r.admissions()) {
            if (sb.length() > 0) {
                sb.append('|');
            }
            sb.append(a.studentId()).append(':').append(a.planId()).append(':').append(a.batch())
                    .append(':').append(a.prefOrder()).append(':').append(a.score());
        }
        return sb.toString();
    }

    private static RunResult.Admission admissionOf(RunResult r, String studentId) {
        for (RunResult.Admission a : r.admissions()) {
            if (a.studentId().equals(studentId)) {
                return a;
            }
        }
        return null;
    }

    private static RunResult.PlanStat planStatOf(RunResult r, String planId) {
        for (RunResult.PlanStat p : r.planStats()) {
            if (p.planId().equals(planId)) {
                return p;
            }
        }
        return null;
    }

    private static RunResult.StudentOutcome outcomeOf(RunResult r, String studentId) {
        return r.studentOutcome().get(studentId);
    }

    private static Map<String, String> expect(String item, String expected) {
        Map<String, String> row = new LinkedHashMap<>();
        row.put("item", item);
        row.put("expected", expected);
        return row;
    }

    private static TestResult check(String code, String name, Supplier<String> fn) {
        try {
            return new TestResult(code, name, true, fn.get());
        } catch (Exception | AssertionError e) {
            return new TestResult(code, name, false, e.getMessage());
        }
    }

    private static void assertTrue(boolean condition, String message) {
        if (!condition) {
            throw new AssertionError(message);
        }
    }

    /** 小数据集构造器，减少测试场景的样板代码。 */
    private static final class Builder {
        private final List<Dataset.School> juniors = new ArrayList<>();
        private final List<Dataset.School> seniors = new ArrayList<>();
        private final List<Dataset.Student> students = new ArrayList<>();
        private final List<Dataset.Plan> plans = new ArrayList<>();
        private final List<Dataset.Qualification> quals = new ArrayList<>();
        private final List<Dataset.Preference> prefs = new ArrayList<>();

        void junior(String id, String name) {
            juniors.add(new Dataset.School(id, name == null ? "初中" + id : name, "junior",
                    null, null, false, false, 0));
        }

        void senior(String id, String name, int batch, boolean self, boolean quota, int total) {
            seniors.add(new Dataset.School(id, name == null ? "高中" + id : name, "senior",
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
            prefs.add(new Dataset.Preference("PF-" + studentId + "-" + batch + "-" + order, 2026,
                    studentId, batch, order, planId));
        }

        Dataset build() {
            return new Dataset(new Dataset.Meta(2026, null, "test", null, null, null),
                    juniors, seniors, students, plans, quals, prefs);
        }
    }
}
