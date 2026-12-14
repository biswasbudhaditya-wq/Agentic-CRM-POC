package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.util.Set;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class ResourceController {
    private final CrmRequests requests;
    private final ResourceInventory inventory;
    ResourceController(CrmRequests requests, ResourceInventory inventory) {
        this.requests = requests; this.inventory = inventory;
    }

    @GetMapping("/api/resources")
    ResponseEntity<?> list(@RequestParam(defaultValue = "ALL") String type,
            @RequestParam(defaultValue = "ALL") String status,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "20") int limit,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlation) {
        return requests.handle(authorization, session, correlation, false, context -> {
            if (!Set.of("ALL", "SIM", "MSISDN").contains(type) ||
                    !Set.of("ALL", "AVAILABLE", "RESERVED", "ASSIGNED").contains(status) ||
                    limit < 1 || limit > 50 || cursor != null && !cursor.matches("(SIM|MSISDN)-[0-9]{6}"))
                throw invalidRequest("filters", "Supply valid resource filters and page size.");
            return inventory.list(type, status, cursor, limit);
        });
    }

    @PostMapping("/api/internal/orders/{orderId}/lines/{lineKey}/reserve-resources")
    ResponseEntity<?> reserve(@PathVariable String orderId, @PathVariable String lineKey,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlation) {
        return requests.handle(authorization, session, correlation, true, context -> {
            if (!lineKey.matches("[A-Za-z0-9_-]{1,32}")) throw invalidRequest("lineKey", "Supply a valid line key.");
            return inventory.reserve(CrmRequests.uuid(orderId, "orderId"), lineKey, context.session());
        });
    }

    @PostMapping("/api/internal/orders/{orderId}/release-resources")
    ResponseEntity<?> release(@PathVariable String orderId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlation) {
        return requests.handle(authorization, session, correlation, true, context ->
                inventory.release(CrmRequests.uuid(orderId, "orderId"), context.session()));
    }

    @PostMapping("/api/internal/orders/{orderId}/expire-resources")
    ResponseEntity<?> expire(@PathVariable String orderId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlation) {
        return requests.handle(authorization, session, correlation, true, context ->
                inventory.expire(CrmRequests.uuid(orderId, "orderId"), context.session()));
    }
}
