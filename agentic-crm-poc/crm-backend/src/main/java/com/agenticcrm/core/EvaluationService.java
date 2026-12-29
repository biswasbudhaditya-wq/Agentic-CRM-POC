package com.agenticcrm.core;

import java.util.*;
import java.util.function.Function;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.TransactionException;
import org.springframework.util.MultiValueMap;

@Service
class EvaluationService {
    private final EvaluationDatabase database;
    private final EvaluationRepository repository;
    EvaluationService(EvaluationDatabase database, EvaluationRepository repository) {
        this.database=database; this.repository=repository;
    }
    private Object read(Function<NamedParameterJdbcTemplate,Object> action) {
        try { return database.read(action); }
        catch(DataAccessException | TransactionException error) { throw EvaluationDatabase.unavailable(); }
    }
    private static Map<String,Object> obj(Object... pairs) {
        var result=new LinkedHashMap<String,Object>();
        for(int i=0;i<pairs.length;i+=2) result.put((String)pairs[i],pairs[i+1]);
        return result;
    }
    Object list(MultiValueMap<String,String> query) {
        return read(jdbc -> {
            for(var key:query.keySet()) if(!Set.of("limit","offset").contains(key) || query.get(key).size()!=1)
                throw CrmRequests.invalidRequest("query","Supply only limit and offset once.");
            int limit=EvaluationFilter.integer(query.getFirst("limit"),20,1,50),offset=EvaluationFilter.integer(query.getFirst("offset"),0,0,10000);
            var items=repository.batches(jdbc,limit,offset);
            return obj("items",items.subList(0,Math.min(limit,items.size())),"nextOffset",items.size()>limit?offset+limit:null);
        });
    }
    private List<Map<String,Object>> groups(NamedParameterJdbcTemplate jdbc, EvaluationFilter f) {
        var rows=repository.groups(jdbc,f);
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
    private Object summary(NamedParameterJdbcTemplate jdbc, EvaluationFilter f) {
        return obj("batch",repository.batch(jdbc,f),"filters",f.parameters(),"groups",groups(jdbc,f),
            "scenarios",repository.scenarios(jdbc,f),"latencyDistribution",repository.distribution(jdbc,f),
            "measurements",obj("humanHandlingTime",null,"navigationReduction",null,"costPerInteraction",null,"roi",null,
                "reason","No human trial or measured cost study was performed."));
    }
    Object summary(String id,MultiValueMap<String,String> query) {
        return read(jdbc -> summary(jdbc,EvaluationFilter.parse(CrmRequests.uuid(id,"batchId"),query)));
    }
    Object trials(String id,MultiValueMap<String,String> query) {
        return read(jdbc -> {
            var f=EvaluationFilter.parse(CrmRequests.uuid(id,"batchId"),query);repository.batch(jdbc,f);
            var values=repository.rows(jdbc,f,f.limit()+1,f.offset());
            long total=repository.count(jdbc,f);
            return obj("items",values.subList(0,Math.min(values.size(),f.limit())),"total",total,"nextOffset",values.size()>f.limit()?f.offset()+f.limit():null);
        });
    }
    Object detail(String id,String run,MultiValueMap<String,String> query) {
        return read(jdbc -> {
            var f=EvaluationFilter.parse(CrmRequests.uuid(id,"batchId"),query);repository.batch(jdbc,f);
            return repository.detail(jdbc,f,CrmRequests.uuid(run,"runId"));
        });
    }
    Object export(String id,MultiValueMap<String,String> query) {
        return read(jdbc -> {
            var f=EvaluationFilter.parse(CrmRequests.uuid(id,"batchId"),query);
            var summary=summary(jdbc,f);var rows=repository.rows(jdbc,f,501,0);
            if(rows.size()>500) throw CrmRequests.failure(HttpStatus.UNPROCESSABLE_ENTITY,"EVALUATION_EXPORT_LIMIT","Narrow filters to at most 500 trials for one export.");
            return obj("summary",summary,"trials",rows,"exportVersion",1);
        });
    }
}
