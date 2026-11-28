package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.*;

import java.util.List;
import java.util.Locale;
import java.util.Set;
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
    private static final Set<String> SEARCH_FIELDS = Set.of("name", "mobile", "customerRef");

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
            CustomerQueries.SearchResult result = searchCustomers(parameters);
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

    private CustomerQueries.SearchResult searchCustomers(MultiValueMap<String, String> parameters) {
        for (String field : parameters.keySet()) {
            if (!SEARCH_FIELDS.contains(field) || parameters.get(field).size() != 1) {
                throw new RequestFailure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST",
                        "Use only name, mobile, or customerRef, each at most once.", List.of());
            }
        }
        if (parameters.isEmpty()) {
            throw validationFailure("name", "SEARCH_CRITERION_REQUIRED",
                    "Provide a name, mobile number, or customer reference.");
        }
        String name = CrmInput.normalizeName(searchValue(parameters, "name", 120));
        String mobile = searchValue(parameters, "mobile", 32);
        String customerRef = searchValue(parameters, "customerRef", 64).toUpperCase(Locale.ROOT);
        if (parameters.containsKey("mobile")) {
            mobile = CrmInput.mobileDigits(mobile);
            if (mobile == null) {
                throw validationFailure("mobile", "INVALID_MOBILE", "Supply a mobile number with 7 to 15 digits.");
            }
        }
        return customers.search(name, mobile, customerRef);
    }

    private static String searchValue(MultiValueMap<String, String> parameters, String field, int limit) {
        String value = parameters.getFirst(field);
        if (!parameters.containsKey(field)) {
            return "";
        }
        if (value == null || CrmInput.normalizeName(value).isEmpty()) {
            throw validationFailure(field, "SEARCH_VALUE_REQUIRED", "Supply a nonblank search value.");
        }
        if (value.codePointCount(0, value.length()) > limit) {
            throw invalidRequest(field, "Search value exceeds " + limit + " characters.");
        }
        return value.strip();
    }

}
