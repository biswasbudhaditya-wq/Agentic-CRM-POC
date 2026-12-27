package com.agenticcrm.core;

import java.time.LocalDate;
import java.util.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.TransactionException;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/evaluations")
class EvaluationController {
    private final CrmRequests requests;
    private final EvaluationDatabase database;
    private final ObjectMapper json;
    EvaluationController(CrmRequests requests, EvaluationDatabase database, ObjectMapper json) {
        this.requests = requests; this.database = database; this.json = json;
    }
    private ResponseEntity<?> read(HttpServletRequest request, java.util.function.Function<NamedParameterJdbcTemplate, Object> action) {
        var response = requests.handle(request.getHeader("Authorization"), request.getHeader(CrmRequests.SESSION_HEADER),
                request.getHeader(CorrelationIds.HEADER), false, ignored -> {
                    try { return database.read(action); }
                    catch (DataAccessException | TransactionException error) { throw EvaluationDatabase.unavailable(); }
                });
        return ResponseEntity.status(response.getStatusCode()).headers(response.getHeaders()).header("Cache-Control", "no-store").body(response.getBody());
    }
    private static Map<String,Object> obj(Object... pairs) {
        var result = new LinkedHashMap<String,Object>();
        for (int i=0;i<pairs.length;i+=2) result.put((String)pairs[i],pairs[i+1]);
        return result;
    }
    @SuppressWarnings("unchecked") private Map<String,Object> decode(String text) { return json.readValue(text, Map.class); }
    private static int integer(String raw, int fallback, int min, int max) {
        if (raw == null) return fallback;
        try { int value=Integer.parseInt(raw); if(value>=min && value<=max) return value; }
        catch(NumberFormatException ignored) { }
        throw CrmRequests.invalidRequest("query", "Supply a bounded integer parameter.");
    }
    private static final Set<String> KEYS=Set.of("reportingVersion","workflow","assignedMode","actualMode","scenario","outcome","modelDigest","catalogRevision","from","to","limit","offset");
    private record Filter(Map<String,Object> parameters,String where,int limit,int offset) { }
    private Filter filter(UUID batch, MultiValueMap<String,String> input) {
        var p=new HashMap<String,Object>(); p.put("batch",batch);
        for(var item:input.entrySet()) if(!KEYS.contains(item.getKey()) || item.getValue().size()!=1 || item.getValue().get(0).isBlank())
            throw CrmRequests.invalidRequest("query","Remove unsupported or duplicate parameters.");
        p.put("version",integer(input.getFirst("reportingVersion"),4,4,100));
        var where=new StringBuilder("t.batch_id=:batch AND t.reporting_version=:version");
        var fields=Map.of("workflow","t.workflow","assignedMode","t.assigned_mode","actualMode","COALESCE(t.actual_mode,'UNKNOWN')",
                "scenario","t.scenario_id","outcome","t.outcome");
        var choices=Map.of("workflow",Set.of("ADVISORY","BILLING","ORDER"),"assignedMode",Set.of("DETERMINISTIC","AGENTIC"),
                "actualMode",Set.of("DETERMINISTIC","AI_ASSISTED","MANUAL_FALLBACK","DETERMINISTIC_FALLBACK","UNKNOWN"),
                "outcome",Set.of("CORRECT","INCORRECT","ERROR","TIMEOUT"));
        for(var item:fields.entrySet()) {
            String value=input.getFirst(item.getKey()); if(value==null) continue;
            if(item.getKey().equals("scenario") ? !value.matches("(ADV|BIL|ORD)-[0-9]{2}") : !choices.get(item.getKey()).contains(value))
                throw CrmRequests.invalidRequest(item.getKey(),"Supply a supported filter value.");
            p.put(item.getKey(),value); where.append(" AND ").append(item.getValue()).append("=:").append(item.getKey());
        }
        for(String key:List.of("modelDigest","catalogRevision")) {
            String value=input.getFirst(key); if(value==null) continue;
            if(key.equals("modelDigest") ? !value.equals("UNKNOWN") && !value.matches("[a-f0-9]{64}") : !value.matches("[A-Za-z0-9_-]{1,64}"))
                throw CrmRequests.invalidRequest(key,"Supply a supported version filter.");
            p.put(key,value);
            where.append(" AND COALESCE(b.document->'metadata'->>'").append(key).append("','UNKNOWN')=:").append(key);
        }
        LocalDate from=null,to=null;
        try {
            for(String key:List.of("from","to")) if(input.getFirst(key)!=null && !input.getFirst(key).matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new IllegalArgumentException();
            if(input.getFirst("from")!=null) from=LocalDate.parse(input.getFirst("from"));
            if(input.getFirst("to")!=null) to=LocalDate.parse(input.getFirst("to"));
            if(from!=null && (!from.toString().equals(input.getFirst("from")) || to!=null && from.isAfter(to))) throw new IllegalArgumentException();
            if(to!=null && !to.toString().equals(input.getFirst("to"))) throw new IllegalArgumentException();
        } catch(RuntimeException invalid) { throw CrmRequests.invalidRequest("date","Supply an ordered ISO UTC date range."); }
        if(from!=null) { p.put("from",from.atStartOfDay().atOffset(java.time.ZoneOffset.UTC)); where.append(" AND t.started_at>=:from"); }
        if(to!=null) { p.put("to",to.plusDays(1).atStartOfDay().atOffset(java.time.ZoneOffset.UTC)); where.append(" AND t.started_at<:to"); }
        int limit=integer(input.getFirst("limit"),25,1,100),offset=integer(input.getFirst("offset"),0,0,10000);
        p.put("limit",limit);p.put("offset",offset);
        return new Filter(p,where.toString(),limit,offset);
    }
    private Map<String,Object> batch(NamedParameterJdbcTemplate jdbc,Filter f) {
        var rows=jdbc.query("SELECT document::text,imported_at FROM poc3_eval.analytics_batches WHERE batch_id=:batch AND reporting_version=:version",f.parameters,
            (rs,n)-> { var data=decode(rs.getString(1)); var metadata=new LinkedHashMap<>((Map<String,Object>)data.get("metadata"));
                metadata.put("importedAt",rs.getTimestamp(2).toInstant().toString()); return metadata; });
        if(rows.isEmpty()) throw CrmRequests.failure(HttpStatus.NOT_FOUND,"EVALUATION_NOT_FOUND","Evaluation batch not found.");
        return rows.get(0);
    }
    @GetMapping
    ResponseEntity<?> list(HttpServletRequest request,@RequestParam MultiValueMap<String,String> query) {
        return read(request,jdbc->{
            for(var key:query.keySet()) if(!Set.of("limit","offset").contains(key) || query.get(key).size()!=1)
                throw CrmRequests.invalidRequest("query","Supply only limit and offset once.");
            int limit=integer(query.getFirst("limit"),20,1,50),offset=integer(query.getFirst("offset"),0,0,10000);
            var items=jdbc.query("SELECT document->'metadata' AS metadata,imported_at FROM poc3_eval.analytics_batches ORDER BY imported_at DESC,batch_id LIMIT :limit OFFSET :offset",
                Map.of("limit",limit+1,"offset",offset),(rs,n)-> { var item=decode(rs.getString(1));item.put("importedAt",rs.getTimestamp(2).toInstant().toString());return item; });
            return obj("items",items.subList(0,Math.min(limit,items.size())),"nextOffset",items.size()>limit?offset+limit:null);
        });
    }
    private static final String FROM=" FROM poc3_eval.analytics_trials t JOIN poc3_eval.analytics_batches b USING(batch_id,reporting_version) WHERE ";
    private List<Map<String,Object>> groups(NamedParameterJdbcTemplate jdbc, Filter f) {
        var rows=jdbc.queryForList("""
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
            """+FROM+f.where+" GROUP BY workflow,assigned_mode ORDER BY workflow,assigned_mode",f.parameters);
        var result=new ArrayList<Map<String,Object>>();
        for(var r:rows) {
            long denominator=((Number)r.get("denominator")).longValue();
            result.add(obj("workflow",r.get("workflow"),"assignedMode",r.get("assigned_mode"),"started",r.get("started"),
                "correct",r.get("correct"),"correctnessDenominator",denominator,"correctnessPercent",denominator==0?null:100.0*((Number)r.get("correct")).longValue()/denominator,
                "rawCorrect",r.get("raw_correct"),"provisional",denominator==0,"safetyViolations",r.get("safety_violations"),"safetyUnknown",r.get("safety_unknown"),
                "fallbacks",r.get("fallbacks"),"errors",r.get("errors"),"timeouts",r.get("timeouts"),"failed",r.get("failed"),"partial",r.get("partial"),"inconclusive",r.get("inconclusive"),
                "traceComplete",r.get("trace_complete"),"traceIncomplete",r.get("trace_incomplete"),"traceUnknown",r.get("trace_unknown"),
                "latencyN",r.get("latency_n"),"p50Ms",r.get("p50"),"p95Ms",r.get("p95"),"maxMs",r.get("maximum")));
        } return result;
    }
    private Object summary(NamedParameterJdbcTemplate jdbc,Filter f) {
        var metadata=batch(jdbc,f); var groups=groups(jdbc,f);
        var scenarios=jdbc.queryForList("SELECT DISTINCT scenario_id FROM poc3_eval.analytics_trials t WHERE batch_id=:batch AND reporting_version=:version ORDER BY scenario_id",f.parameters,String.class);
        var distribution=jdbc.queryForList("SELECT CASE WHEN latency_ms<10 THEN 0 WHEN latency_ms<100 THEN 1 WHEN latency_ms<1000 THEN 2 WHEN latency_ms<5000 THEN 3 ELSE 4 END AS bucket,count(*) AS count"+FROM+f.where+" AND latency_ms IS NOT NULL GROUP BY bucket ORDER BY bucket",f.parameters);
        return obj("batch",metadata,"filters",f.parameters,"groups",groups,"scenarios",scenarios,"latencyDistribution",distribution,
            "measurements",obj("humanHandlingTime",null,"navigationReduction",null,"costPerInteraction",null,"roi",null,
                "reason","No human trial or measured cost study was performed."));
    }
    @GetMapping("/{id}") ResponseEntity<?> summary(HttpServletRequest req,@PathVariable String id,@RequestParam MultiValueMap<String,String> query) {
        return read(req,jdbc->summary(jdbc,filter(CrmRequests.uuid(id,"batchId"),query)));
    }
    private List<Map<String,Object>> rows(NamedParameterJdbcTemplate jdbc,Filter f,int limit,int offset) {
        var params=new HashMap<>(f.parameters);params.put("rowLimit",limit);params.put("rowOffset",offset);
        return jdbc.query("SELECT (t.detail-'events') || jsonb_build_object('traceEventCount',jsonb_array_length(t.detail->'events')) AS detail"+FROM+f.where+" ORDER BY t.ordinal LIMIT :rowLimit OFFSET :rowOffset",
            params,(rs,n)->decode(rs.getString(1)));
    }
    @GetMapping("/{id}/trials") ResponseEntity<?> trials(HttpServletRequest req,@PathVariable String id,@RequestParam MultiValueMap<String,String> query) {
        return read(req,jdbc->{var f=filter(CrmRequests.uuid(id,"batchId"),query);batch(jdbc,f);var values=rows(jdbc,f,f.limit+1,f.offset);
            long total=jdbc.queryForObject("SELECT count(*)"+FROM+f.where,f.parameters,Long.class);
            return obj("items",values.subList(0,Math.min(values.size(),f.limit)),"total",total,"nextOffset",values.size()>f.limit?f.offset+f.limit:null);});
    }
    @GetMapping("/{id}/trials/{run}") ResponseEntity<?> detail(HttpServletRequest req,@PathVariable String id,@PathVariable String run,@RequestParam MultiValueMap<String,String> query) {
        return read(req,jdbc->{var f=filter(CrmRequests.uuid(id,"batchId"),query);batch(jdbc,f);f.parameters.put("run",CrmRequests.uuid(run,"runId"));
            var rows=jdbc.query("SELECT t.detail::text"+FROM+f.where+" AND t.run_id=:run",f.parameters,(rs,n)->decode(rs.getString(1)));
            if(rows.isEmpty()) throw CrmRequests.failure(HttpStatus.NOT_FOUND,"EVALUATION_NOT_FOUND","Trial not found in this filtered batch.");return rows.get(0);});
    }
    @GetMapping("/{id}/export") ResponseEntity<?> export(HttpServletRequest req,@PathVariable String id,@RequestParam MultiValueMap<String,String> query) {
        return read(req,jdbc->{var f=filter(CrmRequests.uuid(id,"batchId"),query);var summary=summary(jdbc,f);var rows=rows(jdbc,f,501,0);
            if(rows.size()>500) throw CrmRequests.failure(HttpStatus.UNPROCESSABLE_ENTITY,"EVALUATION_EXPORT_LIMIT","Narrow filters to at most 500 trials for one export.");
            return obj("summary",summary,"trials",rows,"exportVersion",1);});
    }
}
