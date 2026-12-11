package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Set;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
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
class CatalogController {
    private static final String PATH = "/api/catalog/offerings";
    private static final Set<String> LIST_FILTERS = Set.of("connectionType", "role", "lifecycle", "asOf",
            "catalogRevision", "offeringRef", "limit", "cursor");
    private final CrmRequests requests;
    private final CatalogService catalog;

    CatalogController(CrmRequests requests, CatalogService catalog) {
        this.requests = requests;
        this.catalog = catalog;
    }

    @GetMapping(PATH)
    ResponseEntity<?> list(@RequestParam MultiValueMap<String, String> parameters,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, ignored -> {
            for (String key : parameters.keySet()) {
                if (!LIST_FILTERS.contains(key)) throw invalidRequest(key, "Remove unsupported filters.");
            }
            String type = one(parameters, "connectionType");
            select(type, "connectionType", Set.of("POSTPAID", "PREPAID"));
            String role = one(parameters, "role");
            select(role, "role", Set.of("SUBSCRIPTION", "BASE_PLAN", "ADDON"));
            String lifecycle = one(parameters, "lifecycle");
            if (lifecycle == null) lifecycle = "ACTIVE";
            select(lifecycle, "lifecycle", Set.of("ACTIVE", "RETIRED", "ALL"));
            String rawDate = one(parameters, "asOf");
            LocalDate asOf = null;
            if (rawDate != null) {
                try {
                    asOf = LocalDate.parse(rawDate);
                    if (!asOf.toString().equals(rawDate)) throw new DateTimeParseException("noncanonical", rawDate, 0);
                } catch (DateTimeParseException invalid) {
                    throw invalidRequest("asOf", "Supply a canonical YYYY-MM-DD date.");
                }
            }
            String revision = bounded(one(parameters, "catalogRevision"), "catalogRevision", 64);
            String ref = bounded(one(parameters, "offeringRef"), "offeringRef", 64);
            String rawLimit = one(parameters, "limit");
            int limit = 20;
            if (rawLimit != null) {
                try {
                    limit = Integer.parseInt(rawLimit);
                    if (limit < 1 || limit > 50 || !rawLimit.equals(Integer.toString(limit))) {
                        throw new NumberFormatException();
                    }
                } catch (NumberFormatException invalid) {
                    throw invalidRequest("limit", "Supply a page size from one to 50.");
                }
            }
            String cursor = bounded(one(parameters, "cursor"), "cursor", 2048);
            return catalog.list(new CatalogService.Filter(type, role, lifecycle, asOf, revision, ref, limit, cursor));
        });
    }

    @GetMapping(PATH + "/{offeringId}")
    ResponseEntity<?> detail(@PathVariable String offeringId, @RequestParam MultiValueMap<String, String> parameters,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, ignored ->
                catalog.detail(CrmRequests.uuid(offeringId, "offeringId"), revision(parameters)));
    }

    @GetMapping(PATH + "/{offeringId}/addons")
    ResponseEntity<?> addons(@PathVariable String offeringId, @RequestParam MultiValueMap<String, String> parameters,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, ignored ->
                catalog.addons(CrmRequests.uuid(offeringId, "offeringId"), revision(parameters)));
    }

    @PostMapping("/api/catalog/validate-configuration")
    ResponseEntity<?> validate(@RequestBody(required = false) JsonNode body,
            @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization,
            @RequestHeader(name = CrmRequests.SESSION_HEADER, required = false) String session,
            @RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return requests.handle(authorization, session, correlationId, false, ignored ->
                catalog.validate(CatalogInput.parse(body)));
    }

    private static String revision(MultiValueMap<String, String> parameters) {
        for (String key : parameters.keySet()) {
            if (!"catalogRevision".equals(key)) throw invalidRequest(key, "Remove unsupported filters.");
        }
        return bounded(one(parameters, "catalogRevision"), "catalogRevision", 64);
    }

    private static String one(MultiValueMap<String, String> parameters, String field) {
        var values = parameters.get(field);
        if (values == null) return null;
        if (values.size() != 1) throw invalidRequest(field, "Supply this parameter once.");
        return values.get(0);
    }

    private static String bounded(String value, String field, int maximum) {
        if (value != null && (value.isBlank() || value.length() > maximum
                || value.chars().anyMatch(Character::isISOControl))) {
            throw invalidRequest(field, "Supply a valid value.");
        }
        return value;
    }

    private static void select(String value, String field, Set<String> choices) {
        if (value != null && !choices.contains(value)) throw invalidRequest(field, "Supply a supported value.");
    }

    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    ResponseEntity<?> malformed(@RequestHeader(name = CorrelationIds.HEADER, required = false) String correlationId) {
        return CrmRequests.error(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "Supply valid JSON.",
                CorrelationIds.resolve(correlationId), java.util.List.of());
    }
}
