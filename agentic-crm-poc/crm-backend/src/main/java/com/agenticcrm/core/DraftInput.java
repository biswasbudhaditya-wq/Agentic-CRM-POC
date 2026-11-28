package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import tools.jackson.databind.JsonNode;

final class DraftInput {
    static final Attributes EMPTY = new Attributes(null, null, null, null, null);
    private static final Set<String> FIELDS = Set.of("fullName", "mobile", "email", "identityRef", "address");
    private static final Set<String> ADDRESS_FIELDS = Set.of("line1", "line2", "city", "region", "postalCode", "countryCode");
    private static final Pattern IDENTITY = Pattern.compile("DEMO-[A-Z0-9]{1,24}");
    private static final Pattern COUNTRY = Pattern.compile("[A-Za-z]{2}");
    private static final Pattern EMAIL = Pattern.compile(
            "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*"
                    + "@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
                    + "(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+");

    private DraftInput() {}

    static void object(JsonNode value, Set<String> allowed, String field) {
        if (value == null || !value.isObject()) {
            throw invalidRequest(field, "Supply a JSON object.");
        }
        for (var entry : value.properties()) {
            if (!allowed.contains(entry.getKey())) {
                throw invalidRequest(field, "Remove unsupported fields.");
            }
        }
    }

    static Attributes attributes(JsonNode value, Attributes previous, boolean patch) {
        object(value, FIELDS, "attributes");
        if (patch && value.isEmpty()) {
            throw invalidRequest("attributes", "Supply at least one attribute to update.");
        }
        String name = read(value, "fullName", 120, previous.fullName(), "");
        if (name != null) {
            name = CrmInput.normalizeName(name);
            if (name.isEmpty()) name = null;
        }
        String mobile = read(value, "mobile", 32, previous.mobile(), "");
        String canonicalMobile = mobile == null ? null : CrmInput.mobileDigits(mobile);
        String identity = read(value, "identityRef", 40, previous.identityRef(), "");
        if (identity != null) identity = identity.toUpperCase(Locale.ROOT);
        return new Attributes(name, canonicalMobile == null ? mobile : canonicalMobile, identity,
                read(value, "email", 254, previous.email(), ""), address(value.get("address"), previous.address()));
    }

    private static CustomerQueries.Address address(JsonNode value, CustomerQueries.Address previous) {
        if (value == null) return previous;
        if (value.isNull()) return null;
        object(value, ADDRESS_FIELDS, "address");
        String country = read(value, "countryCode", 2, null, "address.");
        if (country != null && COUNTRY.matcher(country).matches()) country = country.toUpperCase(Locale.ROOT);
        return new CustomerQueries.Address(
                read(value, "line1", 120, null, "address."), read(value, "line2", 120, null, "address."),
                read(value, "city", 80, null, "address."), read(value, "region", 80, null, "address."),
                read(value, "postalCode", 20, null, "address."), country);
    }

    private static String read(JsonNode object, String field, int max, String fallback, String prefix) {
        JsonNode value = object.get(field);
        if (value == null) return fallback;
        if (value.isNull()) return null;
        if (!value.isString()) throw invalidRequest(prefix + field, "Supply a string or null.");
        String raw = value.stringValue();
        if (raw.codePointCount(0, raw.length()) > max || raw.indexOf(0) >= 0) {
            throw invalidRequest(prefix + field, "Supply at most " + max + " characters without null characters.");
        }
        String trimmed = raw.strip();
        return trimmed.isEmpty() ? null : trimmed;
    }

    static Fields validate(Attributes attributes) {
        List<String> missing = new ArrayList<>();
        List<CrmRequests.FieldError> errors = new ArrayList<>();
        required(missing, "fullName", attributes.fullName());
        required(missing, "mobile", attributes.mobile());
        required(missing, "identityRef", attributes.identityRef());
        String validMobile = attributes.mobile() == null ? null : CrmInput.mobileDigits(attributes.mobile());
        if (attributes.mobile() != null && validMobile == null) {
            errors.add(new CrmRequests.FieldError("mobile", "INVALID_MOBILE", "Supply a mobile number with 7 to 15 digits."));
        }
        String identity = attributes.identityRef();
        if (identity != null && !IDENTITY.matcher(identity).matches()) {
            errors.add(new CrmRequests.FieldError("identityRef", "INVALID_IDENTITY_REF", "Supply a synthetic DEMO- identity reference."));
            identity = null;
        }
        if (attributes.email() != null && !EMAIL.matcher(attributes.email()).matches()) {
            errors.add(new CrmRequests.FieldError("email", "INVALID_EMAIL", "Supply a single valid email address."));
        }
        CustomerQueries.Address address = attributes.address();
        required(missing, "address.line1", address == null ? null : address.line1());
        required(missing, "address.city", address == null ? null : address.city());
        String country = address == null ? null : address.countryCode();
        required(missing, "address.countryCode", country);
        if (country != null && !COUNTRY.matcher(country).matches()) {
            errors.add(new CrmRequests.FieldError("address.countryCode", "INVALID_COUNTRY_CODE", "Supply two ASCII letters."));
        }
        return new Fields(List.copyOf(missing), List.copyOf(errors), validMobile, identity);
    }

    private static void required(List<String> missing, String field, String value) {
        if (value == null) missing.add(field);
    }

    static int version(JsonNode body) {
        JsonNode value = body.get("version");
        if (value == null || !value.isInt() || value.intValue() < 1) {
            throw invalidRequest("version", "Supply a positive integer draft version.");
        }
        return value.intValue();
    }

    static Set<UUID> candidates(JsonNode body) {
        JsonNode decision = body.get("decision");
        if (decision == null || !decision.isString() || !"DISTINCT_CUSTOMER".equals(decision.stringValue())) {
            throw invalidRequest("decision", "Supply DISTINCT_CUSTOMER.");
        }
        JsonNode values = body.get("candidateIds");
        if (values == null || !values.isArray() || values.isEmpty()) {
            throw invalidRequest("candidateIds", "Supply a nonempty list of distinct customer UUIDs.");
        }
        Set<UUID> ids = new java.util.HashSet<>();
        for (JsonNode value : values) {
            if (!value.isString() || !ids.add(CrmRequests.uuid(value.stringValue(), "candidateIds"))) {
                throw invalidRequest("candidateIds", "Supply distinct customer UUIDs.");
            }
        }
        return ids;
    }

    record Attributes(String fullName, String mobile, String identityRef, String email, CustomerQueries.Address address) {}

    record Fields(List<String> missing, List<CrmRequests.FieldError> errors, String validMobile, String validIdentity) {}
}
