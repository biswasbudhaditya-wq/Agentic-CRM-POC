package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.*;

import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class CustomerController {
    private final CustomerQueries customers;
    private final CrmRequests requests;

    CustomerController(CustomerQueries customers, CrmRequests requests) {
        this.customers = customers;
        this.requests = requests;
    }

    @GetMapping("/api/customers")
    ResponseEntity<?> search(
            @RequestParam MultiValueMap<String, String> parameters,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String requestCorrelationId) {
        return requests.handle(authorization, session, requestCorrelationId, false, context -> {
            CustomerQueries.SearchResult result = customers.search(CustomerSearchInput.parse(parameters));
            customers.recordLookup(context, "CUSTOMER_SEARCH", result.items().isEmpty() ? "NO_MATCH" : "FOUND");
            return result;
        });
    }

    @GetMapping("/api/customers/{id}")
    ResponseEntity<?> detail(
            @PathVariable String id,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String requestCorrelationId) {
        return requests.handle(authorization, session, requestCorrelationId, false, context -> {
            UUID customerId = uuid(id, "id");
            var result = customers.detail(customerId);
            customers.recordLookup(context, "CUSTOMER_DETAIL", result.isPresent() ? "FOUND" : "NOT_FOUND");
            return result.orElseThrow(() ->
                    new RequestFailure(HttpStatus.NOT_FOUND, "CUSTOMER_NOT_FOUND", "Customer not found.", List.of()));
        });
    }

}
