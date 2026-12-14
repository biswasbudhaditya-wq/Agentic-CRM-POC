package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import tools.jackson.databind.JsonNode;

final class MatchInput {
    private MatchInput() {}

    static Request parse(JsonNode body) {
        DraftInput.object(body, Set.of("customerId", "accountId", "catalogRevision", "needs"), "body");
        UUID customer = CrmRequests.uuid(string(body, "customerId", true), "customerId");
        UUID account = CrmRequests.uuid(string(body, "accountId", true), "accountId");
        String revision = string(body, "catalogRevision", true);
        if (revision.length() > 64) throw invalidRequest("catalogRevision", "Supply a valid revision.");
        JsonNode needs = body.get("needs");
        DraftInput.object(needs, Set.of("version", "connectionType", "budget", "allowSharedData",
                "guaranteedLineQuotaRequired", "lines"), "needs");
        int version = requiredInt(needs, "version", 1, Integer.MAX_VALUE);
        String type = string(needs, "connectionType", false);
        if (type != null && !Set.of("POSTPAID", "PREPAID").contains(type)) {
            throw invalidRequest("connectionType", "Supply POSTPAID or PREPAID.");
        }
        JsonNode budgetNode = needs.get("budget");
        Budget budget = budgetNode == null || budgetNode.isNull() ? null : budget(budgetNode, "budget");
        Boolean shared = booleanValue(needs, "allowSharedData", false);
        Boolean quota = booleanValue(needs, "guaranteedLineQuotaRequired", false);
        JsonNode linesNode = needs.get("lines");
        if (linesNode == null || !linesNode.isArray() || linesNode.size() < 1 || linesNode.size() > 4) {
            throw invalidRequest("lines", "Supply one to four lines.");
        }
        List<Line> lines = new ArrayList<>();
        Set<String> keys = new HashSet<>();
        for (JsonNode item : linesNode) {
            DraftInput.object(item, Set.of("lineKey", "dataGb", "ott", "roaming", "voice", "budget"), "line");
            String key = string(item, "lineKey", true);
            if (!key.matches("[A-Za-z0-9_-]{1,32}") || !keys.add(key)) {
                throw invalidRequest("lineKey", "Supply distinct simple line keys.");
            }
            Criterion<Integer> data = numberCriterion(item.get("dataGb"), "dataGb", 0, 1000);
            Criterion<String> ott = textCriterion(item.get("ott"), "ott", Set.of("NONE", "BASIC", "PREMIUM"));
            Criterion<String> voice = textCriterion(item.get("voice"), "voice", Set.of("DOMESTIC_UNLIMITED"));
            Roaming roaming = roaming(item.get("roaming"));
            JsonNode lineBudget = item.get("budget");
            Budget perLine = lineBudget == null || lineBudget.isNull() ? null : budget(lineBudget, "line.budget");
            lines.add(new Line(key, data, ott, roaming, voice, perLine));
        }
        return new Request(customer, account, revision, new Needs(version, type, budget, shared, quota,
                List.copyOf(lines)));
    }

    static String clarification(Needs needs) {
        if (needs.connectionType() == null) return "Confirm whether the account needs postpaid or prepaid service.";
        if (needs.budget() == null) return "Confirm a gross budget and whether it covers recurring or first-period cost.";
        for (Line line : needs.lines()) {
            if (line.dataGb() == null) return "Confirm required data GB for line " + line.lineKey() + ".";
            if (line.roaming() != null && line.roaming().required()
                    && (line.roaming().zone() == null || line.roaming().days() == null
                        || line.roaming().dataGb() == null)) {
                return "Confirm roaming zone, days and data GB for line " + line.lineKey() + ".";
            }
        }
        return null;
    }

    private static Budget budget(JsonNode node, String field) {
        DraftInput.object(node, Set.of("amount", "basis", "hard"), field);
        String raw = string(node, "amount", true);
        if (!raw.matches("(?:0|[1-9][0-9]{0,8})\\.[0-9]{2}")) {
            throw invalidRequest(field + ".amount", "Supply a fixed-two-decimal INR amount.");
        }
        String basis = string(node, "basis", true);
        if (!Set.of("RECURRING", "FIRST_PERIOD").contains(basis)) {
            throw invalidRequest(field + ".basis", "Supply RECURRING or FIRST_PERIOD.");
        }
        Boolean hard = booleanValue(node, "hard", true);
        return new Budget(new BigDecimal(raw), basis, hard);
    }

    private static Criterion<Integer> numberCriterion(JsonNode node, String field, int min, int max) {
        if (node == null || node.isNull()) return null;
        DraftInput.object(node, Set.of("value", "hard"), field);
            return new Criterion<>(requiredInt(node, "value", min, max), booleanValue(node, "hard", true));
    }

    private static Criterion<String> textCriterion(JsonNode node, String field, Set<String> allowed) {
        if (node == null || node.isNull()) return null;
        DraftInput.object(node, Set.of("value", "hard"), field);
        String value = string(node, "value", true);
        if (!allowed.contains(value)) throw invalidRequest(field, "Supply a supported value.");
        return new Criterion<>(value, booleanValue(node, "hard", true));
    }

    private static Roaming roaming(JsonNode node) {
        if (node == null || node.isNull()) return null;
        DraftInput.object(node, Set.of("required", "zone", "days", "dataGb", "hard"), "roaming");
        Boolean required = booleanValue(node, "required", true);
        String zone = string(node, "zone", false);
        if (zone != null && !"DEMO_A".equals(zone)) throw invalidRequest("roaming.zone", "Only DEMO_A is supported.");
        Integer days = optionalInt(node, "days", 1, 365);
        Integer data = optionalInt(node, "dataGb", 1, 1000);
        Boolean hard = booleanValue(node, "hard", false);
        return new Roaming(required, zone, days, data, hard == null || hard);
    }

    private static String string(JsonNode node, String field, boolean required) {
        JsonNode value = node.get(field);
        if ((value == null || value.isNull()) && !required) return null;
        if (value == null || !value.isString() || value.stringValue().isBlank()
                || value.stringValue().length() > 128 || value.stringValue().chars().anyMatch(Character::isISOControl)) {
            throw invalidRequest(field, "Supply a valid string.");
        }
        return value.stringValue();
    }

    private static int requiredInt(JsonNode node, String field, int min, int max) {
        Integer value = optionalInt(node, field, min, max);
        if (value == null) throw invalidRequest(field, "Supply an integer in range.");
        return value;
    }

    private static Integer optionalInt(JsonNode node, String field, int min, int max) {
        JsonNode value = node.get(field);
        if (value == null || value.isNull()) return null;
        if (!value.isInt() || value.intValue() < min || value.intValue() > max) {
            throw invalidRequest(field, "Supply an integer in range.");
        }
        return value.intValue();
    }

    private static Boolean booleanValue(JsonNode node, String field, boolean required) {
        JsonNode value = node.get(field);
        if ((value == null || value.isNull()) && !required) return null;
        if (value == null || !value.isBoolean()) throw invalidRequest(field, "Supply true or false.");
        return value.booleanValue();
    }

    record Request(UUID customerId, UUID accountId, String catalogRevision, Needs needs) {}
    record Needs(int version, String connectionType, Budget budget, Boolean allowSharedData,
            Boolean guaranteedLineQuotaRequired, List<Line> lines) {}
    record Budget(BigDecimal amount, String basis, boolean hard) {}
    record Criterion<T>(T value, boolean hard) {}
    record Roaming(boolean required, String zone, Integer days, Integer dataGb, boolean hard) {}
    record Line(String lineKey, Criterion<Integer> dataGb, Criterion<String> ott, Roaming roaming,
            Criterion<String> voice, Budget budget) {}
}
