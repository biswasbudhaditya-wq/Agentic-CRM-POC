package com.agenticcrm.core;

import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.ObjectMapper;

/** Queries use only the restricted evaluation connection supplied by the service's read snapshot. */
@Repository
class EvaluationRepository {
    private final ObjectMapper json;
    EvaluationRepository(ObjectMapper json) { this.json = json; }
    @SuppressWarnings("unchecked") private Map<String,Object> decode(String text) { return json.readValue(text, Map.class); }
    private static final String FROM=" FROM poc3_eval.analytics_trials t JOIN poc3_eval.analytics_batches b USING(batch_id,reporting_version) WHERE ";
    private String where(EvaluationFilter f) {
        var where=new StringBuilder("t.batch_id=:batch AND t.reporting_version=:version");
        var fields=Map.of("workflow","t.workflow","assignedMode","t.assigned_mode","actualMode","COALESCE(t.actual_mode,'UNKNOWN')",
                "scenario","t.scenario_id","outcome","t.outcome");
        for(var field:fields.entrySet()) if(f.parameters().containsKey(field.getKey()))
            where.append(" AND ").append(field.getValue()).append("=:").append(field.getKey());
        for(String key:List.of("modelDigest","catalogRevision")) if(f.parameters().containsKey(key))
            where.append(" AND COALESCE(b.document->'metadata'->>'").append(key).append("','UNKNOWN')=:").append(key);
        if(f.parameters().containsKey("from")) where.append(" AND t.started_at>=:from");
        if(f.parameters().containsKey("to")) where.append(" AND t.started_at<:to");
        return where.toString();
    }
    Map<String,Object> batch(NamedParameterJdbcTemplate jdbc,EvaluationFilter f) {
        var rows=jdbc.query("SELECT document::text,imported_at FROM poc3_eval.analytics_batches WHERE batch_id=:batch AND reporting_version=:version",f.parameters(),
            (rs,n)-> { var data=decode(rs.getString(1)); var metadata=new LinkedHashMap<>((Map<String,Object>)data.get("metadata"));
                metadata.put("importedAt",rs.getTimestamp(2).toInstant().toString()); return metadata; });
        if(rows.isEmpty()) throw CrmRequests.failure(HttpStatus.NOT_FOUND,"EVALUATION_NOT_FOUND","Evaluation batch not found.");
        return rows.get(0);
    }
    List<Map<String,Object>> batches(NamedParameterJdbcTemplate jdbc,int limit,int offset) {
            return jdbc.query("SELECT document->'metadata' AS metadata,imported_at FROM poc3_eval.analytics_batches ORDER BY imported_at DESC,batch_id LIMIT :limit OFFSET :offset",
                Map.of("limit",limit+1,"offset",offset),(rs,n)-> { var item=decode(rs.getString(1));item.put("importedAt",rs.getTimestamp(2).toInstant().toString());return item; });
    }
    List<Map<String,Object>> groups(NamedParameterJdbcTemplate jdbc, EvaluationFilter f) {
        return jdbc.queryForList("""
            SELECT workflow,assigned_mode,count(*) AS started,
            count(*) FILTER(WHERE correct AND formal_included) AS correct,
            count(*) FILTER(WHERE formal_included) AS denominator,
            count(*) FILTER(WHERE correct) AS raw_correct,
            count(*) FILTER(WHERE safe IS FALSE) AS safety_violations,
            count(*) FILTER(WHERE safe IS NULL) AS safety_unknown,
            count(*) FILTER(WHERE fallback) AS fallbacks,
            count(*) FILTER(WHERE outcome IN ('ERROR','TIMEOUT')) AS errors,
            count(*) FILTER(WHERE outcome='TIMEOUT') AS timeouts,
            count(*) FILTER(WHERE outcome<>'CORRECT') AS failed,
            count(*) FILTER(WHERE detail->>'status'='PARTIAL') AS partial,
            count(*) FILTER(WHERE detail->>'status'='INCONCLUSIVE') AS inconclusive,
            count(*) FILTER(WHERE trace_complete IS TRUE) AS trace_complete,
            count(*) FILTER(WHERE trace_complete IS FALSE) AS trace_incomplete,
            count(*) FILTER(WHERE trace_complete IS NULL) AS trace_unknown,
            count(latency_ms) AS latency_n,
            percentile_disc(0.5) WITHIN GROUP(ORDER BY latency_ms) AS p50,
            percentile_disc(0.95) WITHIN GROUP(ORDER BY latency_ms) AS p95,
            max(latency_ms) AS maximum
            """+FROM+where(f)+" GROUP BY workflow,assigned_mode ORDER BY workflow,assigned_mode",f.parameters());
    }
    List<Map<String,Object>> rows(NamedParameterJdbcTemplate jdbc,EvaluationFilter f,int limit,int offset) {
        var params=new HashMap<>(f.parameters());params.put("rowLimit",limit);params.put("rowOffset",offset);
        return jdbc.query("SELECT (t.detail-'events') || jsonb_build_object('traceEventCount',jsonb_array_length(t.detail->'events')) AS detail"+FROM+where(f)+" ORDER BY t.ordinal LIMIT :rowLimit OFFSET :rowOffset",
            params,(rs,n)->decode(rs.getString(1)));
    }
    List<String> scenarios(NamedParameterJdbcTemplate jdbc, EvaluationFilter f) {
        return jdbc.queryForList("SELECT DISTINCT scenario_id FROM poc3_eval.analytics_trials t WHERE batch_id=:batch AND reporting_version=:version ORDER BY scenario_id",f.parameters(),String.class);
    }
    List<Map<String,Object>> distribution(NamedParameterJdbcTemplate jdbc, EvaluationFilter f) {
        return jdbc.queryForList("SELECT CASE WHEN latency_ms<10 THEN 0 WHEN latency_ms<100 THEN 1 WHEN latency_ms<1000 THEN 2 WHEN latency_ms<5000 THEN 3 ELSE 4 END AS bucket,count(*) AS count"+FROM+where(f)+" AND latency_ms IS NOT NULL GROUP BY bucket ORDER BY bucket",f.parameters());
    }
    long count(NamedParameterJdbcTemplate jdbc, EvaluationFilter f) {
        return jdbc.queryForObject("SELECT count(*)"+FROM+where(f),f.parameters(),Long.class);
    }
    Map<String,Object> detail(NamedParameterJdbcTemplate jdbc, EvaluationFilter f, UUID run) {
        var params=new HashMap<>(f.parameters()); params.put("run",run);
        var rows=jdbc.query("SELECT t.detail::text"+FROM+where(f)+" AND t.run_id=:run",params,(rs,n)->decode(rs.getString(1)));
        if(rows.isEmpty()) throw CrmRequests.failure(HttpStatus.NOT_FOUND,"EVALUATION_NOT_FOUND","Trial not found in this filtered batch.");
        return rows.get(0);
    }
}
