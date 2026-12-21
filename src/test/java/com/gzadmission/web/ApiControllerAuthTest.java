package com.gzadmission.web;

import com.gzadmission.model.Dataset;
import com.gzadmission.repo.DatasetRepository;
import com.gzadmission.service.DatasetGenerator;
import com.gzadmission.service.EditAuthService;
import com.gzadmission.service.ExcelDataService;
import com.gzadmission.service.RunExportService;
import com.gzadmission.service.RunService;
import com.gzadmission.service.SelfTestService;
import com.gzadmission.service.ValidationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ApiControllerAuthTest {

    private MockMvc mvc;
    private DatasetRepository repository;
    private ValidationService validationService;
    private EditAuthService editAuthService;

    @BeforeEach
    void setUp() {
        repository = mock(DatasetRepository.class);
        validationService = mock(ValidationService.class);
        editAuthService = new EditAuthService("123456");
        ApiController controller = new ApiController(
                repository,
                validationService,
                mock(RunService.class),
                mock(SelfTestService.class),
                mock(DatasetGenerator.class),
                mock(JdbcTemplate.class),
                editAuthService,
                new ExcelDataService(),
                mock(RunExportService.class));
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

    @Test
    void saveDatasetStoresEditorNameInMeta() throws Exception {
        when(validationService.validate(any())).thenReturn(Map.of("ok", true));
        when(repository.load()).thenReturn(Dataset.empty(2026));
        String token = (String) editAuthService.login("张三", "123456").get("token");

        mvc.perform(put("/api/dataset")
                        .header("X-Edit-Token", token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"meta\":{\"year\":2026},\"juniors\":[],\"seniors\":[],"
                                + "\"students\":[],\"plans\":[],\"qualifications\":[],\"preferences\":[]}"))
                .andExpect(status().isOk());

        ArgumentCaptor<Dataset> captor = ArgumentCaptor.forClass(Dataset.class);
        verify(repository).replaceAll(captor.capture());
        assertEquals("张三", captor.getValue().meta().editedBy());
    }
}
