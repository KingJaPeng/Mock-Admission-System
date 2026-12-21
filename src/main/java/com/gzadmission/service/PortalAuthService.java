package com.gzadmission.service;

import com.gzadmission.web.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.LinkedHashMap;
import java.util.Map;

/** 索引页管理员登录：默认账号 admin / 123456，可通过配置覆盖。 */
@Service
public class PortalAuthService {

    private final String adminUsername;
    private final String adminPassword;

    public PortalAuthService(@Value("${portal.admin.username:admin}") String adminUsername,
                             @Value("${portal.admin.password:123456}") String adminPassword) {
        this.adminUsername = adminUsername;
        this.adminPassword = adminPassword;
    }

    public Map<String, Object> login(String username, String password) {
        if (!adminUsername.equals(username) || !adminPassword.equals(password)) {
            throw ApiException.unauthorized("管理员账号或密码不正确");
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("ok", true);
        result.put("role", "admin");
        return result;
    }
}
