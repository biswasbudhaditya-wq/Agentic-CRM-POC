package com.agenticcrm.core;

import java.util.List;
import java.util.Set;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import jakarta.servlet.http.HttpServletRequest;
import tools.jackson.databind.JsonNode;

@RestController
class DraftController {
    private final CrmRequests requests;
    private final DraftService drafts;

    DraftController(CrmRequests requests, DraftService drafts) {
        this.requests = requests;
        this.drafts = drafts;
    }

    @PostMapping("/api/customers/validate")
    ResponseEntity<?> create(@RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, context -> {
            DraftInput.object(body, Set.of("attributes"), "body");
            return drafts.create(context, DraftInput.attributes(body.get("attributes"), DraftInput.EMPTY, false));
        });
    }

    @GetMapping("/api/drafts/{id}")
    ResponseEntity<?> read(@PathVariable String id,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false,
                context -> drafts.read(context, CrmRequests.uuid(id, "id")));
    }

    @PatchMapping("/api/drafts/{id}")
    ResponseEntity<?> edit(@PathVariable String id, @RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, context -> {
            DraftInput.object(body, Set.of("version", "attributes"), "body");
            return drafts.edit(context, CrmRequests.uuid(id, "id"), DraftInput.version(body), body.get("attributes"));
        });
    }

    @PostMapping("/api/drafts/{id}/duplicate-review")
    ResponseEntity<?> review(@PathVariable String id, @RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true, context -> {
            DraftInput.object(body, Set.of("version", "decision", "candidateIds"), "body");
            return drafts.review(context, CrmRequests.uuid(id, "id"), DraftInput.version(body), DraftInput.candidates(body));
        });
    }

    @PostMapping("/api/drafts/{id}/discard")
    ResponseEntity<?> discard(@PathVariable String id, @RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true, context -> {
            DraftInput.object(body, Set.of("version"), "body");
            return drafts.discard(context, CrmRequests.uuid(id, "id"), DraftInput.version(body));
        });
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<?> malformed(HttpServletRequest request) {
        return CrmRequests.error(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Supply valid JSON.",
                CorrelationIds.resolve(request.getHeader(CorrelationIds.HEADER)), List.of());
    }
}
