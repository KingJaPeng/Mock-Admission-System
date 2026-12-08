package com.gzadmission.web;

import com.gzadmission.engine.RunResult;
import com.gzadmission.model.Dataset;
import com.gzadmission.repo.DatasetRepository;
import com.gzadmission.service.RunService;
import com.gzadmission.service.SelfTestService;
import com.gzadmission.service.ValidationService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class ApiController {

    private final DatasetRepository repository;
    private final ValidationService validationService;
    private final RunService runService;
    private final SelfTestService selfTestService;
    private final JdbcTemplate jdbc;

    public ApiController(DatasetRepository repository, ValidationService validationService,
                         RunService runService, SelfTestService selfTestService, JdbcTemplate jdbc) {
        this.repository = repository;
        this.validationService = validationService;
        this.runService = runService;
        this.selfTestService = selfTestService;
        this.jdbc = jdbc;
    }

    @GetMapping("/dataset")
    public Dataset dataset() {
        return repository.load();
    }

    @PutMapping("/dataset")
    public Dataset saveDataset(@RequestBody Dataset dataset) {
        Map<String, Object> report = validationService.validate(dataset);
        if (!Boolean.TRUE.equals(report.get("ok"))) {
            throw ApiException.badRequest(errorText(report));
        }
        return repository.replaceAll(dataset);
    }

    @PostMapping("/dataset/validate")
    public Map<String, Object> validate(@RequestBody(required = false) Dataset dataset) {
        return validationService.validate(dataset == null ? repository.load() : dataset);
    }

    @PostMapping("/runs")
    public RunResult run(@RequestBody RunRequest request) {
        return runService.run(request.params(), request.maxBatch() == null ? 4 : request.maxBatch());
    }

    @PostMapping("/runs/preview")
    public RunResult preview(@RequestBody PreviewRequest request) {
        return runService.preview(request.dataset(), request.params(),
                request.maxBatch() == null ? 4 : request.maxBatch());
    }

    @GetMapping("/runs")
    public List<Map<String, Object>> runs() {
        return repository.listRuns();
    }

    @GetMapping("/runs/{runId}")
    public Map<String, Object> runDetail(@PathVariable String runId) {
        Map<String, Object> detail = repository.findRunDetail(runId);
        if (detail == null) {
            throw ApiException.notFound("运行记录不存在：" + runId);
        }
        return detail;
    }

    @GetMapping("/tests")
    public Map<String, Object> tests() {
        List<SelfTestService.TestResult> results = selfTestService.runAll();
        long passed = results.stream().filter(SelfTestService.TestResult::pass).count();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("results", results);
        body.put("passed", passed);
        body.put("total", results.size());
        return body;
    }

    @GetMapping("/tests/fixture")
    public SelfTestService.FixtureBundle fixture() {
        return selfTestService.fixtureBundle();
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", "UP");
        body.put("database", jdbc.queryForObject("SELECT 1", Integer.class) == 1 ? "UP" : "DOWN");
        body.put("runCount", repository.countRuns());
        return body;
    }

    @SuppressWarnings("unchecked")
    private String errorText(Map<String, Object> report) {
        List<String> errors = (List<String>) report.getOrDefault("errors", List.of());
        return errors.isEmpty() ? "数据校验未通过" : "数据校验未通过：" + String.join("；", errors);
    }

    public record RunRequest(RunResult.Params params, Integer maxBatch) {
    }

    public record PreviewRequest(Dataset dataset, RunResult.Params params, Integer maxBatch) {
    }
}
