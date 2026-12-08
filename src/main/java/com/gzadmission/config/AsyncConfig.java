package com.gzadmission.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 投档任务线程池：HTTP 请求只负责启动任务，执行与落库在后台完成。 */
@Configuration
public class AsyncConfig {

    @Bean(name = "admissionExecutor", destroyMethod = "shutdown")
    public ExecutorService admissionExecutor() {
        return Executors.newFixedThreadPool(2, runnable -> {
            Thread thread = new Thread(runnable, "admission-run");
            thread.setDaemon(true);
            return thread;
        });
    }
}
