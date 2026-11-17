package com.gzadmission;

import com.gzadmission.engine.AdmissionEngine;
import com.gzadmission.engine.RunResult;
import com.gzadmission.service.SelfTestService;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 13 个必测场景与人工预期小数据集。 */
class AdmissionEngineTest {

    private final SelfTestService service = new SelfTestService();

    @Test
    void allThirteenScenariosPass() {
        List<SelfTestService.TestResult> results = service.runAll();
        assertEquals(13, results.size(), "应包含 13 个必测场景");
        List<String> failed = results.stream()
                .filter(r -> !r.pass())
                .map(r -> r.code() + " " + r.name() + "：" + r.detail())
                .toList();
        assertTrue(failed.isEmpty(), "未通过的场景：" + String.join("；", failed));
    }

    @Test
    void fixtureMatchesManualExpectations() {
        RunResult result = AdmissionEngine.run(service.fixture(), SelfTestService.PARAMS, 4);
        assertEquals(12, result.stats().admittedCount(), "小数据集应录取 12 / 16 人");
        assertTrue(result.violations().isEmpty(), "小数据集不应有硬约束违规");
        assertEquals(0, result.transfers().size(), "小数据集中第一、二批计划均已录满，不应产生结转");
        assertTrue(result.admissions().stream().noneMatch(a -> a.studentId().equals("S007")),
                "S007(672) 应因同梯度志愿优先落选");
        assertTrue(result.admissions().stream().anyMatch(a -> a.studentId().equals("S005")),
                "S005(699) 应被 H002 统招录取");
    }
}
