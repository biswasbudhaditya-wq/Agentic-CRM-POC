package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.*;

import java.util.List;
import java.util.Locale;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.util.MultiValueMap;

record CustomerSearchInput(String name, String mobile, String customerRef) {
    private static final Set<String> FIELDS = Set.of("name", "mobile", "customerRef");

    static CustomerSearchInput parse(MultiValueMap<String, String> parameters) {
        for (String field : parameters.keySet()) {
            if (!FIELDS.contains(field) || parameters.get(field).size() != 1) {
                throw new RequestFailure(HttpStatus.BAD_REQUEST, "INVALID_REQUEST",
                        "Use only name, mobile, or customerRef, each at most once.", List.of());
            }
        }
        if (parameters.isEmpty()) {
            throw validationFailure("name", "SEARCH_CRITERION_REQUIRED",
                    "Provide a name, mobile number, or customer reference.");
        }
        String name = CrmInput.normalizeName(value(parameters, "name", 120));
        String mobile = parameters.containsKey("mobile") ? parameters.getFirst("mobile") : "";
        String customerRef = value(parameters, "customerRef", 64).toUpperCase(Locale.ROOT);
        if (parameters.containsKey("mobile")) {
            if (mobile == null || !mobile.matches("[0-9]{10}")) {
                throw validationFailure("mobile", "INVALID_MOBILE", "Supply exactly 10 digits for mobile search, without spaces or a country code.");
            }
        }
        return new CustomerSearchInput(name, mobile, customerRef);
    }

    private static String value(MultiValueMap<String, String> parameters, String field, int limit) {
        if (!parameters.containsKey(field)) {
            return "";
        }
        String value = parameters.getFirst(field);
        if (value == null || CrmInput.normalizeName(value).isEmpty()) {
            throw validationFailure(field, "SEARCH_VALUE_REQUIRED", "Supply a nonblank search value.");
        }
        if (value.codePointCount(0, value.length()) > limit) {
            throw invalidRequest(field, "Search value exceeds " + limit + " characters.");
        }
        return value.strip();
    }
}
