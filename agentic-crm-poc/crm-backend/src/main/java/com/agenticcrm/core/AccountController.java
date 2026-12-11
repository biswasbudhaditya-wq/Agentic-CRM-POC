package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;
import static com.agenticcrm.core.CrmRequests.uuid;

import java.util.List;
import java.util.Set;
import java.util.UUID;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
class AccountController {
    private static final String PATH = "/api/customers/{customerId}/accounts";
    private static final String IDEMPOTENCY_HEADER = "Idempotency-Key";
    private final AccountService accounts;
    private final CustomerQueries customers;
    private final CrmRequests requests;

    AccountController(AccountService accounts, CustomerQueries customers, CrmRequests requests) {
        this.accounts = accounts;
        this.customers = customers;
        this.requests = requests;
    }

    @GetMapping(PATH)
    ResponseEntity<?> list(@PathVariable String customerId,
            @RequestParam MultiValueMap<String, String> parameters,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, context -> {
            UUID id = uuid(customerId, "customerId");
            int limit = pageLimit(parameters);
            String cursor = single(parameters, "cursor");
            if (cursor != null && (cursor.isEmpty() || cursor.length() > 2048
                    || cursor.chars().anyMatch(Character::isISOControl))) {
                throw invalidRequest("cursor", "Supply a valid cursor.");
            }
            AccountService.Page page = accounts.list(id, limit, cursor);
            customers.recordLookup(context, "ACCOUNT_LIST", page.items().isEmpty() ? "NO_MATCH" : "FOUND");
            return page;
        });
    }

    @PostMapping(PATH)
    ResponseEntity<?> create(@PathVariable String customerId,
            @RequestBody(required = false) JsonNode body,
            @RequestHeader(name = IDEMPOTENCY_HEADER, required = false) String key,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true, context -> {
            UUID id = uuid(customerId, "customerId");
            DraftInput.object(body, Set.of("type", "transactionId"), "body");
            JsonNode value = body.get("type");
            String type = value != null && value.isString() ? value.stringValue() : null;
            if (!"POSTPAID".equals(type) && !"PREPAID".equals(type)) {
                throw invalidRequest("type", "Supply POSTPAID or PREPAID.");
            }
            JsonNode transaction = body.get("transactionId");
            UUID transactionId = uuid(transaction != null && transaction.isString()
                    ? transaction.stringValue() : null, "transactionId");
            AccountService.AccountSummary result = accounts.create(context, id, type, transactionId,
                    uuid(key, IDEMPOTENCY_HEADER));
            return ResponseEntity.status(HttpStatus.CREATED).body(result);
        });
    }

    private static int pageLimit(MultiValueMap<String, String> parameters) {
        String raw = single(parameters, "limit");
        if (raw == null) return 20;
        try {
            int limit = Integer.parseInt(raw);
            if (limit >= 1 && limit <= 50 && raw.equals(Integer.toString(limit))) return limit;
        } catch (NumberFormatException ignored) {
            // Report malformed and out-of-range limits alike.
        }
        throw invalidRequest("limit", "Supply a page size from 1 to 50.");
    }

    private static String single(MultiValueMap<String, String> parameters, String field) {
        for (var entry : parameters.entrySet()) {
            if (!entry.getKey().equals("limit") && !entry.getKey().equals("cursor")) {
                throw invalidRequest(entry.getKey(), "Remove unsupported query parameters.");
            }
            if (entry.getValue() == null || entry.getValue().size() != 1) {
                throw invalidRequest(entry.getKey(), "Supply one value per parameter.");
            }
        }
        return parameters.getFirst(field);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<?> malformed(HttpServletRequest request) {
        return CrmRequests.error(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Supply valid JSON.",
                CorrelationIds.resolve(request.getHeader(CorrelationIds.HEADER)), List.of());
    }
}
