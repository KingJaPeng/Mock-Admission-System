package com.gzadmission.web;

import com.gzadmission.repo.DatasetRepository;
import com.gzadmission.service.DatasetGenerator;
import com.gzadmission.service.EditAuthService;
import com.gzadmission.service.ExcelDataService;
import com.gzadmission.service.RunService;
import com.gzadmission.service.SelfTestService;
import com.gzadmission.service.ValidationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ApiControllerAuthTest {

    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        ApiController controller = new ApiController(
                mock(DatasetRepository.class),
                mock(ValidationService.class),
                mock(RunService.class),
                mock(SelfTestService.class),
                mock(DatasetGenerator.class),
                mock(JdbcTemplate.class),
                new EditAuthService("123456"),
                new ExcelDataService());
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    void datasetWriteRequiresEditToken() throws Exception {
        mvc.perform(put("/api/dataset")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void generateRequiresEditToken() throws Exception {
        mvc.perform(post("/api/dataset/generate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void importRequiresEditToken() throws Exception {
        MockMultipartFile file = new MockMultipartFile("file", "data.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", new byte[]{1});
        mvc.perform(multipart("/api/dataset/import.xlsx").file(file))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void loginWithCorrectPasswordReturnsToken() throws Exception {
        mvc.perform(post("/api/auth/edit")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"张三\",\"password\":\"123456\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andExpect(jsonPath("$.name").value("张三"));
    }

    @Test
    void loginWithWrongPasswordReturnsUnauthorized() throws Exception {
        mvc.perform(post("/api/auth/edit")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"张三\",\"password\":\"wrong\"}"))
                .andExpect(status().isUnauthorized());
    }
}
