package com.agenticcrm.core;

import java.net.URI;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

import jakarta.servlet.http.HttpServletRequest;
import tools.jackson.databind.JsonNode;

@RestController
class ConfirmationController {
    private static final String IDEMPOTENCY_HEADER = "Idempotency-Key";
    private final CrmRequests requests;
    private final ConfirmationService confirmations;

    ConfirmationController(CrmRequests requests, ConfirmationService confirmations) {
        this.requests = requests;
        this.confirmations = confirmations;
    }

    @PostMapping("/api/customers")
    ResponseEntity<?> confirm(@RequestBody(required = false) JsonNode body,
            @RequestHeader(name = IDEMPOTENCY_HEADER, required = false) String key,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true, context -> {
            DraftInput.object(body, Set.of("draftId", "version", "transactionId"), "body");
            ConfirmationService.CreationResult result = confirmations.confirm(context, uuidField(body, "draftId"),
                    DraftInput.version(body), uuidField(body, "transactionId"),
                    CrmRequests.uuid(key, IDEMPOTENCY_HEADER));
            return ResponseEntity.created(URI.create("/api/customers/" + result.customerId())).body(result);
        });
    }

    @GetMapping("/api/transactions/{id}")
    ResponseEntity<?> status(@PathVariable String id,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false,
                context -> confirmations.status(context, CrmRequests.uuid(id, "id")));
    }

    private static UUID uuidField(JsonNode body, String field) {
        JsonNode value = body.get(field);
        return CrmRequests.uuid(value != null && value.isString() ? value.stringValue() : null, field);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<?> malformed(HttpServletRequest request) {
        return CrmRequests.error(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Supply valid JSON.",
                CorrelationIds.resolve(request.getHeader(CorrelationIds.HEADER)), List.of());
    }
}
