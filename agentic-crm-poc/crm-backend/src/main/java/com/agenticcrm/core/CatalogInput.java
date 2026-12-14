package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import tools.jackson.databind.JsonNode;

final class CatalogInput {
    private CatalogInput() {}

    static Request parse(JsonNode body) {
        return parse(body, Set.of());
    }

    static Request parse(JsonNode body, Set<String> additionalFields) {
        Set<String> fields = new HashSet<>(Set.of("customerId", "accountId", "catalogRevision", "configuration"));
        fields.addAll(additionalFields);
        DraftInput.object(body, fields, "body");
        UUID customer = uuid(body, "customerId");
        UUID account = uuid(body, "accountId");
        String revision = string(body, "catalogRevision", 64);
        JsonNode configuration = body.get("configuration");
        DraftInput.object(configuration, Set.of("lines", "familyGroupRef", "sharedDataAccepted",
                "guaranteedLineQuotaRequired"), "configuration");
        String family = optionalString(configuration, "familyGroupRef", 64);
        Boolean shared = optionalBoolean(configuration, "sharedDataAccepted");
        Boolean quota = optionalBoolean(configuration, "guaranteedLineQuotaRequired");
        JsonNode linesNode = configuration.get("lines");
        if (linesNode == null || !linesNode.isArray() || linesNode.size() < 1 || linesNode.size() > 4) {
            throw invalidRequest("configuration.lines", "Supply one to four lines.");
        }
        List<Line> lines = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        for (JsonNode item : linesNode) {
            DraftInput.object(item, Set.of("lineKey", "parentOfferingId", "baseOfferingId", "addons"), "line");
            String key = string(item, "lineKey", 32);
            if (!key.matches("[A-Za-z0-9_-]{1,32}") || !keys.add(key)) {
                throw invalidRequest("lineKey", "Supply distinct simple line keys.");
            }
            JsonNode addonsNode = item.get("addons");
            if (addonsNode == null || !addonsNode.isArray() || addonsNode.size() > 3) {
                throw invalidRequest("addons", "Supply up to three add-on entries.");
            }
            List<Addon> addons = new ArrayList<>();
            for (JsonNode addon : addonsNode) {
                DraftInput.object(addon, Set.of("offeringId", "quantity"), "addon");
                JsonNode count = addon.get("quantity");
                if (count == null || !count.isInt() || count.intValue() < 1 || count.intValue() > 4) {
                    throw invalidRequest("quantity", "Supply an add-on quantity from one to four.");
                }
                addons.add(new Addon(uuid(addon, "offeringId"), count.intValue()));
            }
            lines.add(new Line(key, uuid(item, "parentOfferingId"), uuid(item, "baseOfferingId"),
                    List.copyOf(addons)));
        }
        if (family != null && (shared == null || quota == null)) {
            throw invalidRequest("configuration", "Supply explicit family shared-data and line-quota answers.");
        }
        return new Request(customer, account, revision, List.copyOf(lines), family, shared, quota);
    }

    private static UUID uuid(JsonNode body, String field) {
        JsonNode value = body.get(field);
        return CrmRequests.uuid(value != null && value.isString() ? value.stringValue() : null, field);
    }

    private static String string(JsonNode body, String field, int maximum) {
        String value = optionalString(body, field, maximum);
        if (value == null) throw invalidRequest(field, "Supply a nonempty string.");
        return value;
    }

    private static String optionalString(JsonNode body, String field, int maximum) {
        JsonNode value = body.get(field);
        if (value == null || value.isNull()) return null;
        if (!value.isString() || value.stringValue().isBlank() || value.stringValue().length() > maximum
                || value.stringValue().chars().anyMatch(Character::isISOControl)) {
            throw invalidRequest(field, "Supply a valid string.");
        }
        return value.stringValue();
    }

    private static Boolean optionalBoolean(JsonNode body, String field) {
        JsonNode value = body.get(field);
        if (value == null || value.isNull()) return null;
        if (!value.isBoolean()) throw invalidRequest(field, "Supply true or false.");
        return value.booleanValue();
    }

    record Request(UUID customerId, UUID accountId, String catalogRevision, List<Line> lines,
            String familyGroupRef, Boolean sharedDataAccepted, Boolean guaranteedLineQuotaRequired) {}
    record Line(String lineKey, UUID parentOfferingId, UUID baseOfferingId, List<Addon> addons) {}
    record Addon(UUID offeringId, int quantity) {}
}
