package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.net.URI;
import java.util.Set;
import java.util.UUID;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import tools.jackson.databind.JsonNode;

@RestController
class ProductOrderController {
    private final CrmRequests requests;
    private final ProductOrderService orders;
    private final OrderDiagnosticService diagnostics;

    ProductOrderController(CrmRequests requests, ProductOrderService orders, OrderDiagnosticService diagnostics) {
        this.requests = requests;
        this.orders = orders;
        this.diagnostics = diagnostics;
    }

    @PostMapping("/api/quotes/{quoteId}/order-review")
    ResponseEntity<?> authorizeReview(@PathVariable String quoteId,
            @RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true, context -> {
            DraftInput.object(body, Set.of("needsVersion", "advisoryRunId", "advisoryVersion"), "body");
            JsonNode needs = body.get("needsVersion");
            if (needs == null || !needs.isInt() || needs.intValue() < 1) {
                throw invalidRequest("needsVersion", "Supply a positive needs version.");
            }
            JsonNode run = body.get("advisoryRunId");
            JsonNode version = body.get("advisoryVersion");
            if ((run == null) != (version == null) || version != null &&
                    (!version.isInt() || version.intValue() < 1)) {
                throw invalidRequest("advisoryRunId", "Supply both valid advisory binding fields.");
            }
            UUID runId = run == null ? null : CrmRequests.uuid(run.isString() ? run.stringValue() : null,
                    "advisoryRunId");
            return orders.authorizeReview(CrmRequests.uuid(quoteId, "quoteId"), context.session(),
                    needs.intValue(), runId, version == null ? null : version.intValue());
        });
    }

    @PostMapping("/api/quotes/{quoteId}/order-review/revoke")
    ResponseEntity<?> revokeReview(@PathVariable String quoteId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true,
                context -> orders.revokeReview(CrmRequests.uuid(quoteId, "quoteId"), context.session()));
    }

    @GetMapping("/api/order-transactions/{transactionId}")
    ResponseEntity<?> transaction(@PathVariable String transactionId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false,
                context -> orders.transaction(CrmRequests.uuid(transactionId, "transactionId"), context.session()));
    }

    @GetMapping("/api/product-orders/{orderId}")
    ResponseEntity<?> ownedOrder(@PathVariable String orderId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false,
                context -> orders.detailOwned(CrmRequests.uuid(orderId, "orderId"), context.session()));
    }

    @GetMapping("/api/customers/{customerId}/accounts/{accountId}/orders/{orderId}/diagnostic-snapshot")
    ResponseEntity<?> diagnosticSnapshot(@PathVariable String customerId, @PathVariable String accountId,
            @PathVariable String orderId,
            @RequestParam(name = "revision") long revision,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, context -> {
            if (revision < 1) throw invalidRequest("revision", "Supply a positive order revision.");
            return diagnostics.snapshot(CrmRequests.uuid(customerId, "customerId"),
                    CrmRequests.uuid(accountId, "accountId"), CrmRequests.uuid(orderId, "orderId"), revision);
        });
    }

    @GetMapping("/api/customers/{customerId}/accounts/{accountId}/orders")
    ResponseEntity<?> list(@PathVariable String customerId, @PathVariable String accountId,
            @RequestParam(name = "limit", defaultValue = "20") int limit,
            @RequestParam(name = "cursor", required = false) String cursor,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, context -> {
            if (limit < 1 || limit > 50 || cursor != null && !cursor.matches("ORD-[0-9]{6,}")) {
                throw invalidRequest("limit/cursor", "Supply a valid order page size and cursor.");
            }
            return orders.list(CrmRequests.uuid(customerId, "customerId"),
                    CrmRequests.uuid(accountId, "accountId"), limit, cursor);
        });
    }

    @GetMapping("/api/customers/{customerId}/orders/{orderId}")
    ResponseEntity<?> customerOrder(@PathVariable String customerId, @PathVariable String orderId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, context ->
                orders.detailForCustomer(CrmRequests.uuid(customerId, "customerId"),
                    CrmRequests.uuid(orderId, "orderId")));
    }

    @PostMapping("/api/product-orders/confirm")
    ResponseEntity<?> confirm(@RequestBody(required = false) JsonNode body,
            @RequestHeader(name = "Idempotency-Key", required = false) String key,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true, context -> {
            DraftInput.object(body, Set.of("quoteId", "quoteVersion", "transactionId"), "body");
            JsonNode version = body.get("quoteVersion");
            if (version == null || !version.isInt() || version.intValue() < 1) {
                throw invalidRequest("quoteVersion", "Supply a positive quote version.");
            }
            UUID quote = field(body, "quoteId");
            UUID transaction = field(body, "transactionId");
            JsonNode result = orders.confirm(context, quote, version.intValue(), transaction,
                    CrmRequests.uuid(key, "Idempotency-Key"));
            return ResponseEntity.status(HttpStatus.CREATED)
                    .location(URI.create("/api/product-orders/" + result.get("orderId").stringValue()))
                    .body(result);
        });
    }

    private static UUID field(JsonNode body, String name) {
        JsonNode value = body.get(name);
        return CrmRequests.uuid(value != null && value.isString() ? value.stringValue() : null, name);
    }
}
