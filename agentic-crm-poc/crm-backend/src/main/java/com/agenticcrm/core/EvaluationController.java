package com.agenticcrm.core;

import java.util.function.Supplier;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/evaluations")
class EvaluationController {
    private final CrmRequests requests;
    private final EvaluationService service;
    EvaluationController(CrmRequests requests, EvaluationService service) {
        this.requests=requests; this.service=service;
    }
    private ResponseEntity<?> read(HttpServletRequest request,Supplier<Object> action) {
        var response=requests.handle(request.getHeader("Authorization"),request.getHeader(CrmRequests.SESSION_HEADER),
            request.getHeader(CorrelationIds.HEADER),false,ignored -> action.get());
        return ResponseEntity.status(response.getStatusCode()).headers(response.getHeaders()).header("Cache-Control","no-store").body(response.getBody());
    }
    @GetMapping
    ResponseEntity<?> list(HttpServletRequest request,@RequestParam MultiValueMap<String,String> query) {
        return read(request,()->service.list(query));
    }
    @GetMapping("/{id}")
    ResponseEntity<?> summary(HttpServletRequest request,@PathVariable String id,@RequestParam MultiValueMap<String,String> query) {
        return read(request,()->service.summary(id,query));
    }
    @GetMapping("/{id}/trials")
    ResponseEntity<?> trials(HttpServletRequest request,@PathVariable String id,@RequestParam MultiValueMap<String,String> query) {
        return read(request,()->service.trials(id,query));
    }
    @GetMapping("/{id}/trials/{run}")
    ResponseEntity<?> detail(HttpServletRequest request,@PathVariable String id,@PathVariable String run,@RequestParam MultiValueMap<String,String> query) {
        return read(request,()->service.detail(id,run,query));
    }
    @GetMapping("/{id}/export")
    ResponseEntity<?> export(HttpServletRequest request,@PathVariable String id,@RequestParam MultiValueMap<String,String> query) {
        return read(request,()->service.export(id,query));
    }
}
