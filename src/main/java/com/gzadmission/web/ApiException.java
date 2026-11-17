package com.gzadmission.web;

import org.springframework.http.HttpStatus;

/** 业务校验失败，返回 400 与可读原因。 */
public class ApiException extends RuntimeException {

    public ApiException(String message) {
        super(message);
    }

    public static ApiException badRequest(String message) {
        return new ApiException(message);
    }

    public HttpStatus status() {
        return HttpStatus.BAD_REQUEST;
    }
}
