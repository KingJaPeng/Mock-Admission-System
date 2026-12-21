package com.gzadmission.web;

import com.gzadmission.service.StudentPortalService;
import com.gzadmission.service.StudentPortalService.LoginRequest;
import com.gzadmission.service.StudentPortalService.PreferenceInput;
import com.gzadmission.service.StudentPortalService.RegisterRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/** 学生端接口：注册、登录、分数、志愿、录取结果。 */
@RestController
@RequestMapping("/api/student")
public class StudentPortalController {

    private final StudentPortalService service;

    public StudentPortalController(StudentPortalService service) {
        this.service = service;
    }

    public record PreferenceRequest(List<PreferenceInput> preferences) {
    }

    @PostMapping("/register")
    public Map<String, Object> register(@RequestBody RegisterRequest request) {
        return service.register(request);
    }

    @PostMapping("/login")
    public Map<String, Object> login(@RequestBody LoginRequest request) {
        return service.login(request);
    }

    @GetMapping("/context")
    public Map<String, Object> context(
            @RequestHeader(value = "X-Student-Token", required = false) String token) {
        return service.context(token);
    }

    @PostMapping("/score")
    public Map<String, Object> score(
            @RequestHeader(value = "X-Student-Token", required = false) String token) {
        return service.ensureScore(token);
    }

    @PostMapping("/preferences")
    public List<Map<String, Object>> savePreferences(
            @RequestHeader(value = "X-Student-Token", required = false) String token,
            @RequestBody PreferenceRequest request) {
        return service.savePreferences(token, request == null ? null : request.preferences());
    }

    @GetMapping("/preferences")
    public List<Map<String, Object>> preferences(
            @RequestHeader(value = "X-Student-Token", required = false) String token) {
        return service.preferences(token);
    }

    @GetMapping("/result")
    public Map<String, Object> result(
            @RequestHeader(value = "X-Student-Token", required = false) String token) {
        return service.result(token);
    }
}
