package com.gzadmission.web;

import com.gzadmission.engine.RunResult;
import com.gzadmission.model.Dataset;
import com.gzadmission.repo.DatasetRepository;
import com.gzadmission.service.DatasetGenerator;
import com.gzadmission.service.EditAuthService;
import com.gzadmission.service.ExcelDataService;
import com.gzadmission.service.RunExportService;
import com.gzadmission.service.RunService;
import com.gzadmission.service.SelfTestService;
import com.gzadmission.service.ValidationService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class ApiController {

    private static final Logger log = LoggerFactory.getLogger(ApiController.class);
    private static final String EDIT_TOKEN_HEADER = "X-Edit-Token";
    private static final MediaType XLSX = MediaType.parseMediaType(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    private final DatasetRepository repository;
    private final ValidationService validationService;
    private final RunService runService;
    private final SelfTestService selfTestService;
    private final DatasetGenerator generator;
    private final JdbcTemplate jdbc;
    private final EditAuthService editAuthService;
    private final ExcelDataService excelDataService;
    private final RunExportService runExportService;

    public ApiController(DatasetRepository repository, ValidationService validationService,
                         RunService runService, SelfTestService selfTestService,
                         DatasetGenerator generator, JdbcTemplate jdbc,
                         EditAuthService editAuthService, ExcelDataService excelDataService,
                         RunExportService runExportService) {
        this.repository = repository;
        this.validationService = validationService;
        this.runService = runService;
        this.selfTestService = selfTestService;
        this.generator = generator;
        this.jdbc = jdbc;
        this.editAuthService = editAuthService;
        this.excelDataService = excelDataService;
        this.runExportService = runExportService;
    }

    /** 编辑授权：姓名 + 当前数据库密码，返回 30 分钟有效的短期令牌。 */
    @PostMapping("/auth/edit")
    public Map<String, Object> editAuth(@RequestBody EditAuthRequest request) {
        return editAuthService.login(request.name(), request.password());
    }

    @GetMapping("/dataset")
    public Dataset dataset() {
        return repository.load();
    }

    @PutMapping("/dataset")
    public Dataset saveDataset(@RequestBody Dataset dataset,
                               @RequestHeader(value = EDIT_TOKEN_HEADER, required = false) String token) {
        EditAuthService.Session session = editAuthService.require(token);
        Dataset edited = withEditor(dataset, session.name());
        Map<String, Object> report = validationService.validate(edited);
        if (!Boolean.TRUE.equals(report.get("ok"))) {
            throw ApiException.badRequest(errorText(report));
        }
        repository.replaceAll(edited);
        log.info("保存基础数据：操作人={}，考生={}，计划={}，志愿={}",
                session.name(), edited.students().size(), edited.plans().size(),
                edited.preferences().size());
        return repository.load();
    }

    /** 服务端生成大规模模拟数据，返回摘要而不是全量数据。 */
    @PostMapping("/dataset/generate")
    public DatasetGenerator.Summary generate(
            @RequestBody(required = false) GenerateRequest request,
            @RequestHeader(value = EDIT_TOKEN_HEADER, required = false) String token) {
        EditAuthService.Session session = editAuthService.require(token);
        GenerateRequest req = request == null ? new GenerateRequest() : request;
        DatasetGenerator.Options options = new DatasetGenerator.Options(
                value(req.year(), 2026),
                req.seed() == null ? 20261117L : req.seed(),
                value(req.juniorCount(), 500),
                value(req.seniorCount(), 150),
                value(req.studentCount(), 20000),
                value(req.planEach(), 0),
                req.withSelf() == null || req.withSelf(),
                req.withQuota() == null || req.withQuota(),
                value(req.controlLine(), 492),
                value(req.firstTier(), 712),
                value(req.delta(), 40));
        long start = System.currentTimeMillis();
        Dataset dataset = withEditor(generator.generate(options), session.name());
        repository.replaceAll(dataset);
        log.info("生成模拟数据：操作人={}，种子={}，考生={}",
                session.name(), options.seed(), dataset.students().size());
        int planEach = dataset.seniors().isEmpty() || dataset.seniors().get(0).totalPlan() == null
                ? 0 : dataset.seniors().get(0).totalPlan();
        return generator.summarize(dataset, planEach, System.currentTimeMillis() - start);
    }

    /** 导出当前基础数据为 Excel，多工作表结构，可再次导入。 */
    @GetMapping("/dataset/export.xlsx")
    public ResponseEntity<byte[]> exportExcel() {
        Dataset dataset = repository.load();
        byte[] body = excelDataService.export(dataset);
        String version = dataset.meta() == null || dataset.meta().version() == null
                ? "current" : dataset.meta().version();
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"admission-data-" + version + ".xlsx\"")
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .contentType(XLSX)
                .body(body);
    }

    /** 导入 Excel 并整体替换基础数据；导入前同样要求姓名和数据库密码授权。 */
    @PostMapping(value = "/dataset/import.xlsx", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> importExcel(
            @RequestParam("file") MultipartFile file,
            @RequestHeader(value = EDIT_TOKEN_HEADER, required = false) String token) {
        EditAuthService.Session session = editAuthService.require(token);
        Dataset dataset = withEditor(excelDataService.read(file), session.name());
        Map<String, Object> report = validationService.validate(dataset);
        if (!Boolean.TRUE.equals(report.get("ok"))) {
            throw ApiException.badRequest(errorText(report));
        }
        repository.replaceAll(dataset);
        log.info("导入 Excel：操作人={}，考生={}，计划={}，志愿={}",
                session.name(), dataset.students().size(), dataset.plans().size(),
                dataset.preferences().size());
        Map<String, Object> summary = excelDataService.summary(dataset);
        summary.put("operator", session.name());
        return summary;
    }

    @PostMapping("/dataset/validate")
    public Map<String, Object> validate(@RequestBody(required = false) Dataset dataset) {
        return validationService.validate(dataset == null ? repository.load() : dataset);
    }

    @PostMapping("/runs")
    public Map<String, Object> run(@RequestBody RunRequest request) {
        return runService.start(request.params(), request.maxBatch() == null ? 4 : request.maxBatch());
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

    @GetMapping("/runs/{runId}/status")
    public Map<String, Object> runStatus(@PathVariable String runId) {
        Map<String, Object> status = repository.findRunStatus(runId);
        if (status == null) {
            throw ApiException.notFound("运行记录不存在：" + runId);
        }
        return status;
    }

    /** 返回完整 RunResult（仅 finished 可用），供前端渲染统计、查询与硬约束结果。 */
    @GetMapping(value = "/runs/{runId}/result", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> runResult(@PathVariable String runId) {
        String json = repository.findResultJson(runId);
        if (json == null) {
            Map<String, Object> status = repository.findRunStatus(runId);
            if (status == null) {
                throw ApiException.notFound("运行记录不存在：" + runId);
            }
            throw ApiException.badRequest("运行尚未完成，当前状态：" + status.get("status"));
        }
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(json);
    }

    /** 导出分计划统计 Excel，数据取自该次运行的完整结果快照。 */
    @GetMapping("/runs/{runId}/export/plan-stats.xlsx")
    public ResponseEntity<byte[]> exportPlanStats(@PathVariable String runId) {
        return xlsx("plan-stats-" + runId + ".xlsx", runExportService.planStats(runId));
    }

    /** 导出录取明细 Excel，数据取自该次运行的完整结果快照。 */
    @GetMapping("/runs/{runId}/export/admissions.xlsx")
    public ResponseEntity<byte[]> exportAdmissions(@PathVariable String runId) {
        return xlsx("admissions-" + runId + ".xlsx", runExportService.admissions(runId));
    }

    private static ResponseEntity<byte[]> xlsx(String filename, byte[] body) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\"")
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .contentType(XLSX)
                .body(body);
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

    private static int value(Integer value, int fallback) {
        return value == null ? fallback : value;
    }

    /** 将授权姓名写入数据集元信息，随 dataset_snapshot 一起保存。 */
    private static Dataset withEditor(Dataset dataset, String editor) {
        Dataset.Meta meta = dataset.meta();
        Dataset.Meta updated = new Dataset.Meta(
                meta == null ? null : meta.year(),
                meta == null ? null : meta.seed(),
                meta == null ? null : meta.source(),
                meta == null ? null : meta.createdAt(),
                meta == null ? null : meta.version(),
                editor);
        return new Dataset(updated, dataset.juniors(), dataset.seniors(), dataset.students(),
                dataset.plans(), dataset.qualifications(), dataset.preferences());
    }

    public record GenerateRequest(Long seed, Integer year, Integer juniorCount, Integer seniorCount,
                                  Integer studentCount, Integer planEach, Boolean withSelf,
                                  Boolean withQuota, Integer controlLine, Integer firstTier,
                                  Integer delta) {
        public GenerateRequest() {
            this(null, null, null, null, null, null, null, null, null, null, null);
        }
    }

    public record RunRequest(RunResult.Params params, Integer maxBatch) {
    }

    public record PreviewRequest(Dataset dataset, RunResult.Params params, Integer maxBatch) {
    }

    public record EditAuthRequest(String name, String password) {
    }
}
