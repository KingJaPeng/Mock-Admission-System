package com.gzadmission.web;

import com.gzadmission.service.PortalAuthService;
import com.gzadmission.service.StudentPortalService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/** 索引页公共接口：初中列表、管理员登录。 */
@RestController
@RequestMapping("/api/portal")
public class PortalController {

    private final StudentPortalService studentPortalService;
    private final PortalAuthService portalAuthService;

    public PortalController(StudentPortalService studentPortalService, PortalAuthService portalAuthService) {
        this.studentPortalService = studentPortalService;
        this.portalAuthService = portalAuthService;
    }

    public record AdminLoginRequest(String username, String password) {
    }

    @GetMapping("/schools")
    public List<Map<String, Object>> schools() {
        return studentPortalService.juniorSchools();
    }

    @PostMapping("/admin/login")
    public Map<String, Object> adminLogin(@RequestBody AdminLoginRequest request) {
        if (request == null) {
            throw ApiException.badRequest("请输入管理员账号和密码");
        }
        return portalAuthService.login(request.username(), request.password());
    }
}
