package com.agenticcrm.core;

import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/** Trusted Core-only claim entry; no gateway or model route is registered. */
@RestController
class FulfillmentController {
    private final CrmRequests requests;
    private final FulfillmentExecutor executor;

    FulfillmentController(CrmRequests requests, FulfillmentExecutor executor) {
        this.requests = requests;
        this.executor = executor;
    }

    @PostMapping("/api/internal/orders/{orderId}/claim-task")
    ResponseEntity<?> claim(@PathVariable String orderId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, true, context ->
                executor.claim(CrmRequests.uuid(orderId, "orderId"), context.session()));
    }
}
