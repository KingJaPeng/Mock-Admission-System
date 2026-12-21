package com.gzadmission.service;

import com.gzadmission.model.Dataset;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ExcelDataServiceTest {

    private final ExcelDataService service = new ExcelDataService();

    @Test
    void exportThenImportPreservesCoreData() throws Exception {
        Dataset source = sample();
        byte[] bytes = service.export(source);
        MockMultipartFile file = new MockMultipartFile("file", "data.xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes);

        Dataset parsed = service.read(file);

        assertEquals(2026, parsed.meta().year().intValue());
        assertEquals(1, parsed.juniors().size());
        assertEquals(1, parsed.seniors().size());
        assertEquals(2, parsed.students().size());
        assertEquals(3, parsed.plans().size());
        assertEquals(1, parsed.qualifications().size());
        assertEquals(2, parsed.preferences().size());

        assertEquals("junior", parsed.juniors().get(0).kind());
        assertEquals("senior", parsed.seniors().get(0).kind());
        assertEquals("demonstration", parsed.seniors().get(0).type());
        assertEquals("self_admission", parsed.plans().get(0).category());
        assertEquals("quota_allocation", parsed.plans().get(1).category());
        assertEquals("unified", parsed.plans().get(2).category());
        assertTrue(parsed.qualifications().get(0).qualified());
        assertEquals("P001", parsed.preferences().get(0).planId());
    }

    private static Dataset sample() {
        Dataset.School junior = new Dataset.School("J001", "示例初中", "junior",
                null, null, false, false, 0);
        Dataset.School senior = new Dataset.School("H001", "示例高中", "senior",
                "demonstration", 3, true, true, 100);
        List<Dataset.Student> students = List.of(
                new Dataset.Student("S001", "张三", "J001", 680, 1),
                new Dataset.Student("S002", "李四", "J001", 650, 2));
        List<Dataset.Plan> plans = List.of(
                new Dataset.Plan("P001", 2026, "H001", 1, "self_admission", 10, 600, null),
                new Dataset.Plan("P002", 2026, "H001", 2, "quota_allocation", 50, 600, "J001"),
                new Dataset.Plan("P003", 2026, "H001", 3, "unified", 40, 600, null));
        List<Dataset.Qualification> qualifications = List.of(
                new Dataset.Qualification("Q001", 2026, "S001", "H001", true, 1));
        List<Dataset.Preference> preferences = List.of(
                new Dataset.Preference("PF001", 2026, "S001", 1, 1, "P001"),
                new Dataset.Preference("PF002", 2026, "S002", 2, 1, "P002"));
        return new Dataset(new Dataset.Meta(2026, 20261117L, "test", "2026-12-21 10:00:00", "abc12345", null),
                List.of(junior), List.of(senior), students, plans, qualifications, preferences);
    }
}
