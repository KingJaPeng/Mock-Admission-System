package com.gzadmission.service;

import com.gzadmission.engine.AdmissionEngine;
import com.gzadmission.engine.RunResult;
import com.gzadmission.model.Dataset;
import com.gzadmission.repo.DatasetRepository;
import com.gzadmission.web.ApiException;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;

/** 投档运行编排：运行前校验 → 异步执行 → 保存运行快照与结果。 */
@Service
public class RunService {

    private final DatasetRepository repository;
    private final ValidationService validationService;
    private final ExecutorService executor;

    public RunService(DatasetRepository repository, ValidationService validationService,
                      @Qualifier("admissionExecutor") ExecutorService executor) {
        this.repository = repository;
        this.validationService = validationService;
        this.executor = executor;
    }

    /**
     * 启动一次后台投档。立即返回 runId 与 running 状态，
     * 前端通过 /api/runs/{runId}/status 轮询，完成后读取 /result。
     */
    public Map<String, Object> start(RunResult.Params params, int maxBatch) {
        Dataset dataset = repository.load();
        prepare(dataset, params);

        RunResult.Params p = AdmissionEngine.normalize(params);
        int batch = Math.min(4, Math.max(1, maxBatch));
        String runId = AdmissionEngine.newRunId();
        repository.insertRunningRun(runId, p, batch, dataset);

        executor.submit(() -> {
            try {
                RunResult result = AdmissionEngine.run(dataset, p, batch, runId);
                repository.completeRun(result);
            } catch (Throwable error) {
                repository.failRun(runId, error.getMessage());
            }
        });

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("runId", runId);
        body.put("status", "running");
        body.put("maxBatch", batch);
        return body;
    }

    /** 案例对照使用：对传入的数据集运行，但不写入运行历史。 */
    public RunResult preview(Dataset dataset, RunResult.Params params, int maxBatch) {
        prepare(dataset, params);
        return AdmissionEngine.run(dataset, AdmissionEngine.normalize(params), maxBatch);
    }

    private void prepare(Dataset dataset, RunResult.Params params) {
        Map<String, Object> report = validationService.validate(dataset);
        if (!Boolean.TRUE.equals(report.get("ok"))) {
            throw ApiException.badRequest(joinErrors(report));
        }

        RunResult.Params p = AdmissionEngine.normalize(params);
        if (p.G1() < p.L()) {
            throw ApiException.badRequest("规则参数非法：需满足 G1 ≥ L");
        }
        if (p.delta() <= 0) {
            throw ApiException.badRequest("规则参数非法：需满足 Δ > 0");
        }
        List<String> badPlans = dataset.plans().stream()
                .filter(pl -> pl.controlLine() != null && pl.controlLine() < p.L())
                .map(Dataset.Plan::id)
                .toList();
        if (!badPlans.isEmpty()) {
            throw ApiException.badRequest("有 " + badPlans.size()
                    + " 条计划控制线低于 L，请调整计划或降低 L：" + String.join("、", badPlans));
        }
    }

    @SuppressWarnings("unchecked")
    private String joinErrors(Map<String, Object> report) {
        List<String> errors = (List<String>) report.getOrDefault("errors", List.of());
        if (errors.isEmpty()) {
            return "数据校验未通过";
        }
        int limit = Math.min(5, errors.size());
        String message = String.join("；", errors.subList(0, limit));
        if (errors.size() > limit) {
            message += "；等共 " + errors.size() + " 项";
        }
        return "数据校验未通过：" + message;
    }
}
