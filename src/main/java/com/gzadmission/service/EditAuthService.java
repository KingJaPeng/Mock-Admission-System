package com.gzadmission.service;

import com.gzadmission.web.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 基础数据编辑授权：姓名 + 当前数据库密码。
 * 校验通过后发放短期令牌，写接口凭 X-Edit-Token 访问。
 */
@Service
public class EditAuthService {

    private static final long TTL_MILLIS = 30 * 60 * 1000L;

    private final String dbPassword;
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    public EditAuthService(@Value("${spring.datasource.password:}") String dbPassword) {
        this.dbPassword = dbPassword == null ? "" : dbPassword;
    }

    public Map<String, Object> login(String name, String password) {
        String operator = name == null ? "" : name.trim();
        if (operator.isEmpty()) {
            throw ApiException.badRequest("请输入姓名");
        }
        if (operator.length() > 50) {
            throw ApiException.badRequest("姓名不能超过 50 个字符");
        }
        String provided = password == null ? "" : password;
        if (!constantTimeEquals(provided, dbPassword)) {
            throw ApiException.unauthorized("姓名或数据库密码不正确");
        }
        cleanupExpired();
        String token = UUID.randomUUID().toString().replace("-", "");
        long expiresAt = System.currentTimeMillis() + TTL_MILLIS;
        sessions.put(token, new Session(operator, expiresAt));
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("token", token);
        body.put("name", operator);
        body.put("expiresAt", expiresAt);
        return body;
    }

    public Session require(String token) {
        if (token == null || token.isBlank()) {
            throw ApiException.unauthorized("请先输入姓名和数据库密码完成编辑授权");
        }
        Session session = sessions.get(token);
        if (session == null || session.expiresAt() < System.currentTimeMillis()) {
            sessions.remove(token);
            throw ApiException.unauthorized("编辑授权已过期，请重新输入姓名和数据库密码");
        }
        return session;
    }

    private void cleanupExpired() {
        long now = System.currentTimeMillis();
        sessions.entrySet().removeIf(entry -> entry.getValue().expiresAt() < now);
    }

    private static boolean constantTimeEquals(String left, String right) {
        return MessageDigest.isEqual(
                left.getBytes(StandardCharsets.UTF_8),
                right.getBytes(StandardCharsets.UTF_8));
    }

    public record Session(String name, long expiresAt) {
    }
}
