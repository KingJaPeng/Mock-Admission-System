package com.gzadmission.engine;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;
import java.util.Map;

/**
 * 一次投档运行的完整结果，字段名与前端渲染层约定一致。
 */
public record RunResult(
        String runId,
        String createdAt,
        int year,
        Params params,
        String dataVersion,
        int maxBatch,
        List<TierLine> tierLines,
        List<Admission> admissions,
        List<PlacementLog> logs,
        List<Transfer> transfers,
        @JsonIgnore Map<String, PlanState> planState,
        List<PlanStat> planStats,
        @JsonIgnore Map<String, StudentOutcome> studentOutcome,
        Stats stats,
        List<StudentOutcome> studentOutcomeList,
        List<ConstraintCheck> constraints,
        List<String> violations) {

    public record Params(int year,
                         @JsonProperty("L") int L,
                         @JsonProperty("G1") int G1,
                         int delta) {
    }

    public record TierLine(int tier, int min, int max, String label) {
    }

    public record Admission(String studentId, String studentName, String juniorId, String planId,
                            String schoolId, String schoolName, int batch, String category,
                            String quotaJuniorId, int prefOrder, int order, int score, int tieNo) {
    }

    public record PlacementLog(int order, String studentId, String planId, int batch, int prefOrder,
                               String type, String reason, int quotaBefore, int quotaAfter) {
    }

    public record Transfer(int seq, int batch, String fromPlanId, String fromSchoolId,
                           String toPlanId, int amount, String schoolId, Integer schoolRemaining,
                           Boolean aggregated) {
    }

    public record PlanState(int initial, int transferredIn, int transferredOut,
                            int admitted, int remaining) {
    }

    public record LastAdmitted(String studentId, String studentName, int score,
                               int prefOrder, int tieNo, int order) {
    }

    public record PlanStat(String planId, String schoolId, String schoolName, int batch,
                           String category, String quotaJuniorId, String quotaJuniorName,
                           int initial, int transferredIn, int transferredOut, int effective,
                           int admitted, int remaining, Integer minScore, LastAdmitted lastAdmitted) {
    }

    public record TrailItem(int batch, int order, String planId, String schoolId,
                            String schoolName, String status, String reason) {
    }

    public record StudentOutcome(String studentId, String studentName, String juniorId,
                                 int score, int tieNo, Integer tier, boolean admitted,
                                 String planId, String schoolId, Integer batch, Integer prefOrder,
                                 Integer placementOrder, String reason, List<TrailItem> trail) {
    }

    public record Band(int min, int max, String label, int count) {
    }

    public record BatchStat(int batch, int planCount, int effective, int admitted,
                            int remaining, double completionRate) {
    }

    public record Stats(int studentCount, int admittedCount, int unadmittedCount, int planCount,
                        int effectiveTotal, int admittedTotal, int remainingTotal,
                        double completionRate, Integer minScore, Integer maxScore,
                        List<Band> distribution, List<BatchStat> batchStats) {
    }

    public record ConstraintCheck(String id, String name, boolean ok, String detail) {
    }
}
