package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;
import static com.agenticcrm.core.CrmRequests.uuid;

import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class SubscriptionController {
    private static final String PATH = "/api/customers/{customerId}/accounts/{accountId}/subscriptions";
    private final SubscriptionInventory inventory;
    private final CrmRequests requests;

    SubscriptionController(SubscriptionInventory inventory, CrmRequests requests) {
        this.inventory = inventory;
        this.requests = requests;
    }

    @GetMapping(PATH)
    ResponseEntity<?> list(@PathVariable String customerId, @PathVariable String accountId,
            @RequestParam MultiValueMap<String, String> query,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, ignored -> {
            for (var entry : query.entrySet()) {
                if ((!entry.getKey().equals("limit") && !entry.getKey().equals("cursor"))
                        || entry.getValue().size() != 1) {
                    throw invalidRequest(entry.getKey(), "Supply one supported query value.");
                }
            }
            int limit = 20;
            String raw = query.getFirst("limit");
            if (raw != null) {
                try {
                    limit = Integer.parseInt(raw);
                    if (limit < 1 || limit > 50 || !raw.equals(Integer.toString(limit))) {
                        throw new NumberFormatException();
                    }
                } catch (NumberFormatException error) {
                    throw invalidRequest("limit", "Supply a page size from 1 to 50.");
                }
            }
            String cursor = query.getFirst("cursor");
            if (cursor != null && (cursor.isEmpty() || cursor.length() > 2048
                    || cursor.chars().anyMatch(Character::isISOControl))) {
                throw invalidRequest("cursor", "Supply a valid cursor.");
            }
            return inventory.list(uuid(customerId, "customerId"), uuid(accountId, "accountId"), limit, cursor);
        });
    }

    @GetMapping(PATH + "/{subscriptionId}")
    ResponseEntity<?> get(@PathVariable String customerId, @PathVariable String accountId,
            @PathVariable String subscriptionId,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, ignored ->
                inventory.get(uuid(customerId, "customerId"), uuid(accountId, "accountId"),
                        uuid(subscriptionId, "subscriptionId")));
    }
}
