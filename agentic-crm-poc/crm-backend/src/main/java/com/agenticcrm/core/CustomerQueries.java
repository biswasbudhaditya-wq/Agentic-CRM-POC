package com.agenticcrm.core;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
class CustomerQueries {
    private static final int SEARCH_LIMIT = 10;
    private static final String SEARCH_SQL = """
            SELECT id, customer_ref, full_name, mobile
            FROM customers
            WHERE (:name = '' OR strpos(lower(btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))),
                                       lower(:name)) > 0)
              AND (:mobile = '' OR mobile = :mobile)
              AND (:customerRef = '' OR customer_ref = :customerRef OR id IN (
                  SELECT resource_id FROM reference_reassignments
                  WHERE kind = 'CUSTOMER' AND old_ref = :customerRef))
            ORDER BY lower(btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))), customer_ref
            LIMIT :limit
            """;
    private static final String DETAIL_SQL = """
            SELECT c.id, c.customer_ref, c.full_name, c.mobile, c.status, c.email,
                   a.id AS address_id, a.line1, a.line2, a.city, a.region, a.postal_code, a.country_code,
                   b.id AS billing_id, b.account_ref, b.status AS billing_status
            FROM customers c
            LEFT JOIN customer_addresses a ON a.customer_id = c.id
            LEFT JOIN billing_accounts b ON b.customer_id = c.id AND b.is_default
            WHERE c.id = :id
            """;
    private static final String DUPLICATE_SQL = """
            SELECT id, customer_ref, full_name, mobile,
                   identity_ref = :identityRef AS same_identity,
                   mobile = :mobile AS same_mobile,
                   (:name <> '' AND lower(btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))) = lower(:name)) AS same_name
            FROM customers
            WHERE identity_ref = :identityRef OR mobile = :mobile
               OR (:name <> '' AND lower(btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))) = lower(:name))
            ORDER BY id
            """;

    private final NamedParameterJdbcTemplate jdbc;

    CustomerQueries(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    SearchResult search(CustomerSearchInput criteria) {
        return search(jdbc, criteria);
    }

    static SearchResult search(NamedParameterJdbcTemplate jdbc, CustomerSearchInput criteria) {
        List<Summary> matches = jdbc.query(SEARCH_SQL,
                Map.of("name", criteria.name(), "mobile", criteria.mobile(), "customerRef", criteria.customerRef(),
                        "limit", SEARCH_LIMIT + 1),
                (row, rowNumber) -> summary(row));
        boolean hasMore = matches.size() > SEARCH_LIMIT;
        return new SearchResult(hasMore ? List.copyOf(matches.subList(0, SEARCH_LIMIT)) : matches, hasMore);
    }

    Optional<Detail> detail(UUID id) {
        return jdbc.query(DETAIL_SQL, Map.of("id", id), (row, rowNumber) -> {
            Summary customer = summary(row);
            Address address = row.getObject("address_id") == null ? null : new Address(
                    row.getString("line1"), row.getString("line2"), row.getString("city"),
                    row.getString("region"), row.getString("postal_code"), row.getString("country_code"));
            UUID billingId = row.getObject("billing_id", UUID.class);
            BillingAccount account = billingId == null ? null : new BillingAccount(
                    billingId, row.getString("account_ref"), row.getString("billing_status"));
            return new Detail(customer.id(), customer.customerRef(), customer.fullName(), customer.mobileMasked(),
                    row.getString("status"), row.getString("email"), address, account);
        }).stream().findFirst();
    }

    void recordLookup(CrmRequests.Context context, String operation, String outcome) {
        jdbc.update("""
                INSERT INTO audit_events (id, correlation_id, actor_ref, operation, outcome)
                VALUES (:id, :correlation, :actor, :operation, :outcome)
                """, Map.of("id", UUID.randomUUID(), "correlation", context.correlationId(),
                        "actor", context.session(), "operation", operation, "outcome", outcome));
    }

    List<DuplicateMatch> duplicates(String name, String mobile, String identityRef) {
        return jdbc.query(DUPLICATE_SQL, Map.of("name", name, "mobile", mobile, "identityRef", identityRef),
                (row, rowNumber) -> {
                    List<String> matchedBy = new ArrayList<>(3);
                    if (row.getBoolean("same_identity")) matchedBy.add("IDENTITY_REF");
                    if (row.getBoolean("same_mobile")) matchedBy.add("MOBILE");
                    if (row.getBoolean("same_name")) matchedBy.add("FULL_NAME");
                    return new DuplicateMatch(summary(row), List.copyOf(matchedBy));
                });
    }

    private static Summary summary(ResultSet row) throws SQLException {
        String mobile = row.getString("mobile");
        int hiddenDigits = mobile.length() - 4;
        return new Summary(row.getObject("id", UUID.class), row.getString("customer_ref"),
                row.getString("full_name"), "*".repeat(hiddenDigits) + mobile.substring(hiddenDigits));
    }

    record Summary(UUID id, String customerRef, String fullName, String mobileMasked) {}

    record Address(String line1, String line2, String city, String region, String postalCode, String countryCode) {}

    record BillingAccount(UUID id, String accountRef, String status) {}

    record Detail(UUID id, String customerRef, String fullName, String mobileMasked, String status, String email,
            Address address, BillingAccount defaultBillingAccount) {}

    record SearchResult(List<Summary> items, boolean hasMore) {}

    record DuplicateMatch(Summary customer, List<String> matchedBy) {}
}
