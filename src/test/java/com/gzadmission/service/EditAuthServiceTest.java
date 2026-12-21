package com.gzadmission.service;

import com.gzadmission.web.ApiException;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class EditAuthServiceTest {

    @Test
    void loginRequiresNameAndDatabasePassword() {
        EditAuthService service = new EditAuthService("123456");

        assertThrows(ApiException.class, () -> service.login("", "123456"));
        assertThrows(ApiException.class, () -> service.login("张三", "wrong"));
        assertThrows(ApiException.class, () -> service.require(null));

        Map<String, Object> body = service.login("张三", "123456");
        EditAuthService.Session session = service.require((String) body.get("token"));
        assertEquals("张三", session.name());
        assertEquals("张三", body.get("name"));
    }
}
