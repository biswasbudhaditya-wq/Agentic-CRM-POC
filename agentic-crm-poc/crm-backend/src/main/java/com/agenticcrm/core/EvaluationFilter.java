package com.agenticcrm.core;

import java.time.LocalDate;
import java.util.*;
import org.springframework.util.MultiValueMap;

/** Validated reporting criteria. SQL belongs exclusively to EvaluationRepository. */
record EvaluationFilter(Map<String,Object> parameters, int limit, int offset) {
    static int integer(String raw, int fallback, int min, int max) {
        if (raw == null) return fallback;
        try { int value=Integer.parseInt(raw); if(value>=min && value<=max) return value; }
        catch(NumberFormatException ignored) { }
        throw CrmRequests.invalidRequest("query", "Supply a bounded integer parameter.");
    }
    private static final Set<String> KEYS=Set.of("reportingVersion","workflow","assignedMode","actualMode","scenario","outcome","modelDigest","catalogRevision","from","to","limit","offset");
    static EvaluationFilter parse(UUID batch, MultiValueMap<String,String> input) {
        var p=new HashMap<String,Object>(); p.put("batch",batch);
        for(var item:input.entrySet()) if(!KEYS.contains(item.getKey()) || item.getValue().size()!=1 || item.getValue().get(0).isBlank())
            throw CrmRequests.invalidRequest("query","Remove unsupported or duplicate parameters.");
        p.put("version",integer(input.getFirst("reportingVersion"),4,4,100));
        var fields=Set.of("workflow","assignedMode","actualMode","scenario","outcome");
        var choices=Map.of("workflow",Set.of("ADVISORY","BILLING","ORDER"),"assignedMode",Set.of("DETERMINISTIC","AGENTIC"),
                "actualMode",Set.of("DETERMINISTIC","AI_ASSISTED","MANUAL_FALLBACK","DETERMINISTIC_FALLBACK","UNKNOWN"),
                "outcome",Set.of("CORRECT","INCORRECT","ERROR","TIMEOUT"));
        for(String field:fields) {
            String value=input.getFirst(field); if(value==null) continue;
            if(field.equals("scenario") ? !value.matches("(ADV|BIL|ORD)-[0-9]{2}") : !choices.get(field).contains(value))
                throw CrmRequests.invalidRequest(field,"Supply a supported filter value.");
            p.put(field,value);
        }
        for(String key:List.of("modelDigest","catalogRevision")) {
            String value=input.getFirst(key); if(value==null) continue;
            if(key.equals("modelDigest") ? !value.equals("UNKNOWN") && !value.matches("[a-f0-9]{64}") : !value.matches("[A-Za-z0-9_-]{1,64}"))
                throw CrmRequests.invalidRequest(key,"Supply a supported version filter.");
            p.put(key,value);
        }
        LocalDate from=null,to=null;
        try {
            for(String key:List.of("from","to")) if(input.getFirst(key)!=null && !input.getFirst(key).matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new IllegalArgumentException();
            if(input.getFirst("from")!=null) from=LocalDate.parse(input.getFirst("from"));
            if(input.getFirst("to")!=null) to=LocalDate.parse(input.getFirst("to"));
            if(from!=null && (!from.toString().equals(input.getFirst("from")) || to!=null && from.isAfter(to))) throw new IllegalArgumentException();
            if(to!=null && !to.toString().equals(input.getFirst("to"))) throw new IllegalArgumentException();
        } catch(RuntimeException invalid) { throw CrmRequests.invalidRequest("date","Supply an ordered ISO UTC date range."); }
        if(from!=null) { p.put("from",from.atStartOfDay().atOffset(java.time.ZoneOffset.UTC)); }
        if(to!=null) { p.put("to",to.plusDays(1).atStartOfDay().atOffset(java.time.ZoneOffset.UTC)); }
        int limit=integer(input.getFirst("limit"),25,1,100),offset=integer(input.getFirst("offset"),0,0,10000);
        p.put("limit",limit);p.put("offset",offset);
        return new EvaluationFilter(Map.copyOf(p),limit,offset);
    }
}
