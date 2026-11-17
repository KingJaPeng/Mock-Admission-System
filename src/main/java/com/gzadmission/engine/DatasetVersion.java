package com.gzadmission.engine;

import com.gzadmission.model.Dataset;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** 输入数据快照版本：FNV-1a 32 位，只覆盖参与投档的核心字段。 */
public final class DatasetVersion {

    private DatasetVersion() {
    }

    public static String of(Dataset dataset) {
        if (dataset == null) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        for (Dataset.School j : dataset.juniors()) {
            parts.add("J:" + n(j.id()) + ":" + n(j.name()));
        }
        for (Dataset.School s : dataset.seniors()) {
            parts.add("H:" + n(s.id()) + ":" + n(s.name()) + ":" + n(s.batch()) + ":"
                    + (s.hasSelf() ? 1 : 0) + ":" + (s.hasQuota() ? 1 : 0) + ":" + n(s.totalPlan()));
        }
        for (Dataset.Student s : dataset.students()) {
            parts.add("S:" + n(s.id()) + ":" + n(s.juniorId()) + ":" + n(s.score()) + ":" + n(s.tieNo()));
        }
        for (Dataset.Plan p : dataset.plans()) {
            parts.add("P:" + n(p.id()) + ":" + n(p.schoolId()) + ":" + n(p.batch()) + ":"
                    + n(p.category()) + ":" + n(p.initialQuota()) + ":" + n(p.controlLine())
                    + ":" + n(p.quotaJuniorId()));
        }
        for (Dataset.Qualification q : dataset.qualifications()) {
            parts.add("Q:" + n(q.studentId()) + ":" + n(q.schoolId()) + ":"
                    + (Boolean.TRUE.equals(q.qualified()) ? 1 : 0) + ":" + n(q.rank()));
        }
        for (Dataset.Preference p : dataset.preferences()) {
            parts.add("F:" + n(p.studentId()) + ":" + n(p.batch()) + ":" + n(p.order()) + ":" + n(p.planId()));
        }
        Collections.sort(parts);
        return fnv(String.join("|", parts));
    }

    private static String n(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private static String fnv(String text) {
        int h = 0x811c9dc5;
        for (int i = 0; i < text.length(); i++) {
            h ^= text.charAt(i);
            h *= 0x01000193;
        }
        return String.format("%08x", h);
    }
}
