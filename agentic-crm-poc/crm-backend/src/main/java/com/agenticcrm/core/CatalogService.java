package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;
import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
class CatalogService {
    private static final String DEFINITION_SQL = """
            SELECT o.id, o.offering_ref, o.revision, o.name, o.connection_type, o.lifecycle,
                   o.bundle_kind, o.characteristics::text AS characteristics,
                   o.valid_from, o.valid_to, s.spec_ref, s.revision AS spec_revision,
                   s.role, s.valid_from AS spec_from, s.valid_to AS spec_to
            FROM catalog_revision_offerings m
            JOIN product_offerings o ON o.id=m.offering_id
            JOIN product_specifications s ON s.id=o.specification_id
            WHERE m.catalog_revision=:catalog
            """;
    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper json;

    CatalogService(NamedParameterJdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    @Transactional(readOnly = true)
    public Page list(Filter filter) {
        String revision = revision(filter.revision());
        LocalDate asOf = filter.asOf() == null && "ACTIVE".equals(filter.lifecycle())
                ? LocalDate.now(ZoneOffset.UTC) : filter.asOf();
        String fingerprint = digest(String.join("|", revision, nullText(filter.connectionType()),
                nullText(filter.role()), filter.lifecycle(), nullText(asOf), nullText(filter.offeringRef()),
                Integer.toString(filter.limit())));
        Cursor cursor = decodeCursor(filter.cursor(), fingerprint);
        StringBuilder statement = new StringBuilder(DEFINITION_SQL);
        var args = new MapSqlParameterSource().addValue("catalog", revision).addValue("limit", filter.limit() + 1);
        if (!"ALL".equals(filter.lifecycle())) {
            statement.append(" AND o.lifecycle=:lifecycle");
            args.addValue("lifecycle", filter.lifecycle());
        }
        if (filter.connectionType() != null) {
            statement.append(" AND o.connection_type IN (:connectionType,'BOTH')");
            args.addValue("connectionType", filter.connectionType());
        }
        if (filter.role() != null) {
            statement.append(" AND s.role=:role");
            args.addValue("role", filter.role());
        }
        if (filter.offeringRef() != null) {
            statement.append(" AND o.offering_ref=:offeringRef");
            args.addValue("offeringRef", filter.offeringRef());
        }
        if (asOf != null) {
            statement.append(" AND o.valid_from<=:asOf AND (o.valid_to IS NULL OR o.valid_to>:asOf)");
            statement.append(" AND s.valid_from<=:asOf AND (s.valid_to IS NULL OR s.valid_to>:asOf)");
            statement.append(" AND (o.bundle_kind='FAMILY_GROUP' OR EXISTS (");
            statement.append("SELECT 1 FROM product_offering_prices p WHERE p.offering_id=o.id");
            if (filter.connectionType() != null) {
                statement.append(" AND p.applicable_connection_type=:connectionType");
            }
            statement.append(" AND p.valid_from<=:asOf AND (p.valid_to IS NULL OR p.valid_to>:asOf)))");
            args.addValue("asOf", asOf);
        }
        if (cursor != null) {
            statement.append(" AND (o.offering_ref,o.revision,o.id)>(:lastRef,:lastRevision,:lastId)");
            args.addValue("lastRef", cursor.ref()).addValue("lastRevision", cursor.revision())
                    .addValue("lastId", cursor.id());
        }
        statement.append(" ORDER BY o.offering_ref,o.revision,o.id LIMIT :limit");
        List<Definition> rows = jdbc.query(statement.toString(), args, (row, index) -> definition(row));
        boolean more = rows.size() > filter.limit();
        List<Definition> selected = more ? rows.subList(0, filter.limit()) : rows;
        List<Offering> items = selected.stream().map(item -> offering(item, revision, asOf)).toList();
        Definition last = more ? selected.get(selected.size() - 1) : null;
        return new Page(revision, items, last == null ? null : encodeCursor(fingerprint, last));
    }

    @Transactional(readOnly = true)
    public Offering detail(UUID id, String requestedRevision) {
        String revision = revision(requestedRevision);
        return offering(requireDefinition(id, revision), revision, null);
    }

    @Transactional(readOnly = true)
    public AddonPage addons(UUID baseId, String requestedRevision) {
        String revision = revision(requestedRevision);
        Definition base = requireDefinition(baseId, revision);
        if (!"BASE_PLAN".equals(base.role())) {
            throw invalidRequest("offeringId", "Supply a base-plan offering ID.");
        }
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        if (!effective(base, today) || !"ACTIVE".equals(base.lifecycle())) {
            return new AddonPage(revision, baseId, List.of());
        }
        List<Addon> rows = jdbc.query("""
                SELECT c.addon_offering_id, c.max_quantity FROM product_compatibility_rules c
                JOIN catalog_revision_offerings m ON m.offering_id=c.addon_offering_id
                WHERE m.catalog_revision=:catalog AND c.base_offering_id=:base
                ORDER BY m.offering_ref,c.addon_offering_id
                """, Map.of("catalog", revision, "base", baseId), (row, index) ->
                new Addon(row.getObject("addon_offering_id", UUID.class), row.getInt("max_quantity")));
        List<CompatibleAddon> items = new ArrayList<>();
        for (Addon row : rows) {
            Definition addon = requireDefinition(row.id(), revision);
            if ("ADDON".equals(addon.role()) && "ACTIVE".equals(addon.lifecycle()) && effective(addon, today)) {
                items.add(new CompatibleAddon(offering(addon, revision, today), row.maxQuantity()));
            }
        }
        return new AddonPage(revision, baseId, List.copyOf(items));
    }

    @Transactional(readOnly = true)
    public Qualification validate(CatalogInput.Request request) {
        String current = revision(null);
        if (!current.equals(request.catalogRevision())) {
            revision(request.catalogRevision());
            throw failure(HttpStatus.CONFLICT, "CATALOG_CHANGED", "The catalog revision has changed.");
        }
        Account account = jdbc.query("""
                SELECT c.status AS customer_status,b.status AS account_status,b.account_type
                FROM customers c JOIN billing_accounts b ON b.customer_id=c.id
                WHERE c.id=:customer AND b.id=:account
                """, Map.of("customer", request.customerId(), "account", request.accountId()),
                (row, index) -> new Account(row.getString("customer_status"),
                        row.getString("account_status"), row.getString("account_type")))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                        "ACCOUNT_NOT_FOUND", "The customer and billing account were not found together."));
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        List<Violation> violations = new ArrayList<>();
        if (!"ACTIVE".equals(account.customerStatus()) || !"ACTIVE".equals(account.accountStatus())) {
            violations.add(new Violation("ACCOUNT_INACTIVE", null, "accountId", "Customer and account must be active."));
        }
        boolean family = request.familyGroupRef() != null;
        Definition group = family ? definitionByRef(request.familyGroupRef(), current) : null;
        if (family && (group == null || !"FAMILY_GROUP".equals(group.bundleKind()))) {
            violations.add(new Violation("FAMILY_GROUP_INVALID", null, "familyGroupRef", "Unknown family group."));
        }
        if (family) {
            Map<String, JsonNode> groupRules = group == null ? Map.of() : rules(group.id());
            JsonNode countRule = groupRules.get("FAMILY_LINE_COUNT");
            JsonNode sharedRule = groupRules.get("SHARED_DATA_ACCEPTED");
            JsonNode quotaRule = groupRules.get("NO_GUARANTEED_LINE_QUOTA");
            if (countRule == null || sharedRule == null || quotaRule == null
                    || integer(countRule, "count") != integer(group.characteristics(), "familyLineCount")
                    || !Boolean.TRUE.equals(booleanField(sharedRule, "required"))
                    || !Boolean.TRUE.equals(booleanField(quotaRule, "required"))) {
                violations.add(new Violation("FAMILY_RULE_MISSING", null, "familyGroupRef",
                        "The selected family rule set is incomplete."));
            }
            if (!Boolean.TRUE.equals(request.sharedDataAccepted())) {
                violations.add(new Violation("SHARED_DATA_REQUIRED", null, "sharedDataAccepted", "Shared data must be accepted."));
            }
            if (Boolean.TRUE.equals(request.guaranteedLineQuotaRequired())) {
                violations.add(new Violation("LINE_QUOTA_UNSUPPORTED", null, "guaranteedLineQuotaRequired",
                        "A guaranteed per-line quota is unavailable."));
            }
            if (!"POSTPAID".equals(account.type()) || group != null &&
                    (!effective(group, today) || !"ACTIVE".equals(group.lifecycle()))) {
                violations.add(new Violation("FAMILY_NOT_AVAILABLE", null, "familyGroupRef",
                        "Family groups require an active postpaid offer and account."));
            }
            if (group != null && request.lines().size() != integer(group.characteristics(), "familyLineCount")) {
                violations.add(new Violation("FAMILY_LINE_COUNT", null, "lines", "The family line count is incorrect."));
            }
        }
        int primaries = 0;
        for (CatalogInput.Line line : request.lines()) {
            Definition parent = requireDefinition(line.parentOfferingId(), current);
            Definition base = requireDefinition(line.baseOfferingId(), current);
            checkOffer(parent, "SUBSCRIPTION", account.type(), today, line.lineKey(), violations);
            checkOffer(base, "BASE_PLAN", account.type(), today, line.lineKey(), violations);
            JsonNode accountRule = rules(parent.id()).get("ACCOUNT_TYPE");
            if (accountRule == null || !account.type().equals(text(accountRule, "type"))) {
                violations.add(new Violation("ACCOUNT_RULE", line.lineKey(), "parentOfferingId",
                        "The parent offering does not permit this account type."));
            }
            if (!parent.connectionType().equals(base.connectionType())) {
                violations.add(new Violation("PARENT_BASE_TYPE", line.lineKey(), "baseOfferingId",
                        "Parent and base plan types must match."));
            }
            if (family) {
                String groupRef = text(base.characteristics(), "familyGroupRef");
                String role = text(base.characteristics(), "familyMemberRole");
                if (!request.familyGroupRef().equals(groupRef) || role == null ||
                        !"MOB-POST".equals(parent.ref()) || !line.addons().isEmpty()) {
                    violations.add(new Violation("FAMILY_STRUCTURE", line.lineKey(), "baseOfferingId",
                            "Use the selected group's primary/member plans without add-ons."));
                }
                if ("PRIMARY".equals(role)) primaries++;
            } else if (parent.bundleKind() != null || base.bundleKind() != null) {
                violations.add(new Violation("FAMILY_GROUP_REQUIRED", line.lineKey(), "baseOfferingId",
                        "Family offerings require a family group."));
            }
            Set<UUID> seen = new HashSet<>();
            boolean hasDataAddon = false;
            for (CatalogInput.Addon item : line.addons()) {
                Definition addon = requireDefinition(item.offeringId(), current);
                checkOffer(addon, "ADDON", account.type(), today, line.lineKey(), violations);
                if (!seen.add(item.offeringId())) {
                    violations.add(new Violation("DUPLICATE_ADDON", line.lineKey(), "addons",
                            "The same add-on is repeated."));
                }
                String category = text(addon.characteristics(), "addonCategory");
                if ("DATA".equals(category) && hasDataAddon) {
                    violations.add(new Violation("DATA_ADDON_EXCLUSIVE", line.lineKey(), "addons",
                            "Only one data add-on is allowed."));
                }
                if ("DATA".equals(category)) hasDataAddon = true;
                Integer cap = jdbc.query("""
                        SELECT max_quantity FROM product_compatibility_rules
                        WHERE base_offering_id=:base AND addon_offering_id=:addon
                        """, Map.of("base", base.id(), "addon", addon.id()),
                        (row, index) -> row.getInt("max_quantity")).stream().findFirst().orElse(null);
                if (cap == null) {
                    violations.add(new Violation("ADDON_INCOMPATIBLE", line.lineKey(), "addons",
                            "The add-on is not explicitly compatible with this base plan."));
                } else if (item.quantity() > cap) {
                    violations.add(new Violation("ADDON_QUANTITY", line.lineKey(), "addons",
                            "The add-on quantity exceeds its limit."));
                }
            }
        }
        if (family && primaries != 1) {
            violations.add(new Violation("FAMILY_PRIMARY_COUNT", null, "lines",
                    "Exactly one family primary line is required."));
        }
        String digest = violations.isEmpty() ? digest(canonical(request)) : null;
        return new Qualification(violations.isEmpty(), List.copyOf(violations), current, digest);
    }

    private void checkOffer(Definition offer, String role, String type, LocalDate today,
            String lineKey, List<Violation> errors) {
        if (!role.equals(offer.role())) errors.add(new Violation("OFFERING_ROLE", lineKey, "offeringId", "Wrong offering role."));
        if (!type.equals(offer.connectionType()) && !"BOTH".equals(offer.connectionType())) {
            errors.add(new Violation("ACCOUNT_TYPE", lineKey, "offeringId", "Offering and account types differ."));
        }
        if (!"ACTIVE".equals(offer.lifecycle()) || !effective(offer, today)) {
            errors.add(new Violation("OFFERING_UNAVAILABLE", lineKey, "offeringId", "Offering is retired or outside validity."));
        }
        if (!"FAMILY_GROUP".equals(offer.bundleKind())) {
            List<String> requiredCharges = switch (role) {
                case "SUBSCRIPTION" -> List.of("RENTAL", "ACTIVATION");
                case "BASE_PLAN" -> List.of("RENTAL");
                default -> "ROAM".equals(text(offer.characteristics(), "addonCategory"))
                        ? List.of("PACK") : List.of("RENTAL");
            };
            for (String code : requiredCharges) {
                Integer count = jdbc.queryForObject("""
                        SELECT count(*) FROM product_offering_prices WHERE offering_id=:id
                          AND charge_code=:code AND applicable_connection_type=:type
                          AND valid_from<=:today AND (valid_to IS NULL OR valid_to>:today)
                        """, new MapSqlParameterSource().addValue("id", offer.id()).addValue("code", code)
                                .addValue("type", type).addValue("today", today), Integer.class);
                if (count == null || count == 0) {
                    errors.add(new Violation("PRICE_UNAVAILABLE", lineKey, "offeringId",
                            "A required current charge definition is missing."));
                }
            }
        }
    }

    private Map<String, JsonNode> rules(UUID offeringId) {
        Map<String, JsonNode> result = new java.util.HashMap<>();
        jdbc.query("SELECT rule_code,parameters::text FROM product_eligibility_rules WHERE offering_id=:id",
                Map.of("id", offeringId), (row, index) -> {
                    result.put(row.getString("rule_code"), json.readTree(row.getString("parameters")));
                    return null;
                });
        return result;
    }

    private static String canonical(CatalogInput.Request request) {
        StringBuilder value = new StringBuilder(request.customerId() + "|" + request.accountId() + "|"
                + request.catalogRevision() + "|" + nullText(request.familyGroupRef()) + "|"
                + request.sharedDataAccepted() + "|" + request.guaranteedLineQuotaRequired());
        request.lines().stream().sorted(Comparator.comparing(CatalogInput.Line::lineKey)).forEach(line -> {
            value.append('|').append(line.lineKey()).append(':').append(line.parentOfferingId())
                    .append(':').append(line.baseOfferingId());
            line.addons().stream().sorted(Comparator.comparing(item -> item.offeringId().toString()))
                    .forEach(addon -> value.append(':').append(addon.offeringId()).append('x').append(addon.quantity()));
        });
        return value.toString();
    }

    private String revision(String requested) {
        String selected = requested == null ? jdbc.query("""
                SELECT revision FROM catalog_revisions WHERE published_at IS NOT NULL
                ORDER BY published_at DESC,revision DESC LIMIT 1
                """, (row, index) -> row.getString(1)).stream().findFirst().orElse(null) : requested;
        if (selected == null || !Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM catalog_revisions WHERE revision=:revision AND published_at IS NOT NULL)
                """, Map.of("revision", selected), Boolean.class))) {
            throw failure(HttpStatus.NOT_FOUND, "CATALOG_NOT_FOUND", "Published catalog revision not found.");
        }
        return selected;
    }

    private Definition requireDefinition(UUID id, String revision) {
        return jdbc.query(DEFINITION_SQL + " AND o.id=:id", Map.of("catalog", revision, "id", id),
                (row, index) -> definition(row)).stream().findFirst().orElseThrow(() ->
                failure(HttpStatus.NOT_FOUND, "OFFERING_NOT_FOUND", "Offering not found in this catalog revision."));
    }

    private Definition definitionByRef(String ref, String revision) {
        return jdbc.query(DEFINITION_SQL + " AND o.offering_ref=:ref", Map.of("catalog", revision, "ref", ref),
                (row, index) -> definition(row)).stream().findFirst().orElse(null);
    }

    private Definition definition(ResultSet row) throws SQLException {
        return new Definition(row.getObject("id", UUID.class), row.getString("offering_ref"), row.getInt("revision"),
                row.getString("name"), row.getString("connection_type"), row.getString("lifecycle"),
                row.getString("bundle_kind"), json.readTree(row.getString("characteristics")),
                row.getObject("valid_from", LocalDate.class), row.getObject("valid_to", LocalDate.class),
                row.getString("spec_ref"), row.getInt("spec_revision"), row.getString("role"),
                row.getObject("spec_from", LocalDate.class), row.getObject("spec_to", LocalDate.class));
    }

    private Offering offering(Definition definition, String revision, LocalDate asOf) {
        String statement = """
                SELECT charge_code,kind,applicable_connection_type,amount,currency,period,tax_rate_bps,
                       valid_from,valid_to FROM product_offering_prices WHERE offering_id=:id
                """ + (asOf == null ? "" : " AND valid_from<=:asOf AND (valid_to IS NULL OR valid_to>:asOf)")
                + " ORDER BY charge_code,applicable_connection_type";
        var args = new MapSqlParameterSource().addValue("id", definition.id()).addValue("asOf", asOf);
        List<Charge> charges = jdbc.query(statement, args, (row, index) -> new Charge(
                row.getString("charge_code"), row.getString("kind"), row.getString("applicable_connection_type"),
                row.getBigDecimal("amount").setScale(2).toPlainString(), row.getString("currency"),
                row.getString("period"), row.getInt("tax_rate_bps"),
                row.getObject("valid_from", LocalDate.class), row.getObject("valid_to", LocalDate.class)));
        return new Offering(definition.id(), definition.ref(), definition.revision(), definition.name(), revision,
                definition.specRef(), definition.specRevision(), definition.specFrom(), definition.specTo(),
                definition.role(), definition.connectionType(), definition.lifecycle(), definition.validFrom(),
                definition.validTo(), definition.characteristics(), charges);
    }

    private static boolean effective(Definition value, LocalDate date) {
        return !value.validFrom().isAfter(date) && (value.validTo() == null || value.validTo().isAfter(date))
                && !value.specFrom().isAfter(date) && (value.specTo() == null || value.specTo().isAfter(date));
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value != null && value.isString() ? value.stringValue() : null;
    }

    private static int integer(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value == null || !value.isInt() ? -1 : value.intValue();
    }

    private static Boolean booleanField(JsonNode node, String field) {
        JsonNode value = node.get(field);
        return value != null && value.isBoolean() ? value.booleanValue() : null;
    }

    private static String nullText(Object value) { return value == null ? "" : value.toString(); }

    private static String digest(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static String encodeCursor(String fingerprint, Definition last) {
        String value = fingerprint + "\0" + last.ref() + "\0" + last.revision() + "\0" + last.id();
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    private static Cursor decodeCursor(String token, String fingerprint) {
        if (token == null) return null;
        try {
            String[] parts = new String(Base64.getUrlDecoder().decode(token), StandardCharsets.UTF_8).split("\0", -1);
            if (parts.length == 4 && fingerprint.equals(parts[0]) && !parts[1].isEmpty()) {
                return new Cursor(parts[1], Integer.parseInt(parts[2]), UUID.fromString(parts[3]));
            }
        } catch (IllegalArgumentException ignored) {
            // Invalid, changed-filter and changed-revision cursors share one response.
        }
        throw invalidRequest("cursor", "Supply a cursor for these filters and catalog revision.");
    }

    record Filter(String connectionType, String role, String lifecycle, LocalDate asOf,
            String revision, String offeringRef, int limit, String cursor) {}
    record Page(String catalogRevision, List<Offering> items, String nextCursor) {}
    record Offering(UUID id, String offeringRef, int revision, String name, String catalogRevision,
            String specificationRef, int specificationRevision, LocalDate specificationValidFrom,
            LocalDate specificationValidTo, String role, String connectionType, String lifecycle,
            LocalDate validFrom, LocalDate validTo, JsonNode characteristics, List<Charge> charges) {}
    record Charge(String chargeCode, String kind, String applicableConnectionType, String netAmount,
            String currency, String period, int taxRateBps, LocalDate validFrom, LocalDate validTo) {}
    record AddonPage(String catalogRevision, UUID baseOfferingId, List<CompatibleAddon> items) {}
    record CompatibleAddon(Offering offering, int maxQuantity) {}
    record Qualification(boolean eligible, List<Violation> violations, String catalogRevision, String configurationDigest) {}
    record Violation(String code, String lineKey, String field, String message) {}
    private record Definition(UUID id, String ref, int revision, String name, String connectionType,
            String lifecycle, String bundleKind, JsonNode characteristics, LocalDate validFrom, LocalDate validTo,
            String specRef, int specRevision, String role, LocalDate specFrom, LocalDate specTo) {}
    private record Cursor(String ref, int revision, UUID id) {}
    private record Addon(UUID id, int maxQuantity) {}
    private record Account(String customerStatus, String accountStatus, String type) {}
}
