package com.agenticcrm.core;

import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Function;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.util.MultiValueMap;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
class BillingController {
    private static final String CUSTOMERS = "/api/billing/customers";
    private static final String ACCOUNTS = CUSTOMERS + "/{customerId}/accounts";
    private static final String ACCOUNT = ACCOUNTS + "/{accountId}";
    private static final String CHANGE = ACCOUNT + "/invoices/{currentInvoiceId}/changes/{componentId}";
    private final BillingRequests requests;
    private final BillingDatabase database;

    BillingController(BillingRequests requests, BillingDatabase database) {
        this.requests = requests;
        this.database = database;
    }

    @GetMapping(CUSTOMERS)
    ResponseEntity<?> customers(HttpServletRequest request, @RequestParam MultiValueMap<String, String> parameters) {
        return requests.handle(request, "BILLING_CUSTOMER_SEARCH", () -> {
            for (var values : parameters.values()) {
                for (String value : values) {
                    if (value.chars().anyMatch(Character::isISOControl)) {
                        throw CrmRequests.invalidRequest("query", "Search values cannot contain control characters.");
                    }
                }
            }
            var criteria = CustomerSearchInput.parse(parameters);
            return database.read(jdbc -> new BillingQueries(jdbc).search(criteria));
        });
    }

    @GetMapping(ACCOUNTS)
    ResponseEntity<?> accounts(HttpServletRequest request, @PathVariable String customerId) {
        return read(request, "BILLING_ACCOUNTS", jdbc -> new BillingQueries(jdbc).accounts(CrmRequests.uuid(customerId, "customerId")));
    }

    @GetMapping(ACCOUNT + "/invoices/latest")
    ResponseEntity<?> latestInvoice(HttpServletRequest request, @PathVariable Map<String, String> ids) {
        return read(request, "BILLING_LATEST_INVOICE", jdbc -> new BillingQueries(jdbc).latestInvoice(scope(ids)));
    }

    @GetMapping(ACCOUNT + "/comparison")
    ResponseEntity<?> comparison(HttpServletRequest request, @PathVariable Map<String, String> ids) {
        return read(request, "BILLING_COMPARISON", jdbc -> new BillingQueries(jdbc).comparison(scope(ids)));
    }

    @GetMapping(CHANGE + "/usage")
    ResponseEntity<?> usage(HttpServletRequest request, @PathVariable Map<String, String> ids) {
        return followUp(request, ids, "BILLING_USAGE", "ROAMING_USAGE", BillingEvidence::usage);
    }

    @GetMapping(CHANGE + "/discount")
    ResponseEntity<?> discount(HttpServletRequest request, @PathVariable Map<String, String> ids) {
        return followUp(request, ids, "BILLING_DISCOUNT", "DISCOUNT", BillingEvidence::discount);
    }

    @GetMapping(CHANGE + "/subscriptions")
    ResponseEntity<?> subscriptions(HttpServletRequest request, @PathVariable Map<String, String> ids) {
        return followUp(request, ids, "BILLING_SUBSCRIPTIONS", "RECURRING", BillingEvidence::subscriptions);
    }

    @GetMapping(CHANGE + "/orders/{orderChangeId}")
    ResponseEntity<?> order(HttpServletRequest request, @PathVariable Map<String, String> ids) {
        return followUp(request, ids, "BILLING_ORDER", "RECURRING", (evidence, scope) ->
                evidence.order(scope, CrmRequests.uuid(ids.get("orderChangeId"), "orderChangeId")));
    }

    private ResponseEntity<?> followUp(HttpServletRequest request, Map<String, String> ids, String operation, String category,
            BiFunction<BillingEvidence, BillingQueries.FollowUp, Object> query) {
        return read(request, operation, jdbc -> {
            var context = new BillingQueries(jdbc).followUp(scope(ids), CrmRequests.uuid(ids.get("currentInvoiceId"), "currentInvoiceId"),
                    CrmRequests.uuid(ids.get("componentId"), "componentId"), category);
            return query.apply(new BillingEvidence(jdbc), context);
        });
    }

    private ResponseEntity<?> read(HttpServletRequest request, String operation, Function<NamedParameterJdbcTemplate, ?> query) {
        return requests.handle(request, operation, () -> {
            if (!request.getParameterMap().isEmpty()) {
                throw CrmRequests.invalidRequest("query", "This billing route takes no query parameters.");
            }
            return database.read(query);
        });
    }

    private static BillingQueries.Scope scope(Map<String, String> ids) {
        return new BillingQueries.Scope(CrmRequests.uuid(ids.get("customerId"), "customerId"),
                CrmRequests.uuid(ids.get("accountId"), "accountId"));
    }
}
