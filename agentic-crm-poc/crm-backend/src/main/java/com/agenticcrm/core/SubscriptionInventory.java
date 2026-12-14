package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;
import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

@Service
class SubscriptionInventory {
    private static final String PRODUCT_SELECT = """
            SELECT p.id,p.product_ref,p.role,p.customer_id,p.billing_account_id,p.catalog_revision,
                p.status,p.version,p.active_from,p.active_to,o.offering_ref
            FROM product_inventory p JOIN product_offerings o ON o.id=p.offering_id
            """;
    private final NamedParameterJdbcTemplate jdbc;

    SubscriptionInventory(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Page list(UUID customer, UUID account, int limit, String token) {
        requireScope(customer, account);
        Cursor cursor = decode(customer, account, token);
        var params = new MapSqlParameterSource().addValue("customer", customer).addValue("account", account)
                .addValue("limit", limit + 1);
        String filter = " WHERE p.customer_id=:customer AND p.billing_account_id=:account "
                + "AND p.role='SUBSCRIPTION' ";
        if (cursor != null) {
            filter += "AND (p.product_ref,p.id) > (:ref,:id) ";
            params.addValue("ref", cursor.ref()).addValue("id", cursor.id());
        }
        List<ProductRow> rows = jdbc.query(PRODUCT_SELECT + filter + "ORDER BY p.product_ref,p.id LIMIT :limit",
                params, (row, ignored) -> product(row));
        boolean more = rows.size() > limit;
        List<ProductRow> selected = more ? rows.subList(0, limit) : rows;
        List<Subscription> items = new ArrayList<>();
        for (ProductRow row : selected) items.add(assemble(row));
        ProductRow last = more ? selected.get(selected.size() - 1) : null;
        return new Page(List.copyOf(items), last == null ? null : encode(customer, account, last));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Subscription get(UUID customer, UUID account, UUID id) {
        requireScope(customer, account);
        ProductRow row = jdbc.query(PRODUCT_SELECT + """
                WHERE p.customer_id=:customer AND p.billing_account_id=:account
                    AND p.id=:id AND p.role='SUBSCRIPTION'
                """, Map.of("customer", customer, "account", account, "id", id),
                (result, ignored) -> product(result)).stream().findFirst().orElseThrow(() ->
                failure(HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", "Subscription not found in this account."));
        return assemble(row);
    }

    private void requireScope(UUID customer, UUID account) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM billing_accounts b
                  WHERE b.id=:account AND b.customer_id=:customer)
                """, Map.of("customer", customer, "account", account), Boolean.class))) {
            throw failure(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "Account not found for this customer.");
        }
    }

    private Subscription assemble(ProductRow parent) {
        List<ProductRow> children = jdbc.query(PRODUCT_SELECT + """
                JOIN product_relationships r ON r.child_id=p.id
                WHERE r.parent_id=:parent AND r.customer_id=:customer AND r.billing_account_id=:account
                ORDER BY p.active_from NULLS FIRST,p.product_ref,p.id
                """, Map.of("parent", parent.id(), "customer", parent.customerId(),
                "account", parent.accountId()), (row, ignored) -> product(row));
        List<AssignedProduct> products = new ArrayList<>();
        AssignedProduct base = null;
        for (ProductRow child : children) {
            AssignedProduct item = assigned(child);
            products.add(item);
            if ("BASE_PLAN".equals(child.role()) && "ACTIVE".equals(child.status())) base = item;
        }
        Group group = jdbc.query("""
                SELECT o.offering_ref,m.member_role FROM subscription_group_members m
                JOIN subscription_groups g ON g.id=m.group_id
                JOIN product_offerings o ON o.id=g.group_offering_id
                WHERE m.subscription_id=:id
                """, Map.of("id", parent.id()), (row, ignored) -> new Group(
                    row.getString("offering_ref"), row.getString("member_role")))
                .stream().findFirst().orElse(null);
        String accountRef = jdbc.queryForObject("SELECT account_ref FROM billing_accounts WHERE id=:id",
                Map.of("id", parent.accountId()), String.class);
        return new Subscription(parent.id(), parent.productRef(), parent.customerId(), parent.accountId(),
                accountRef, parent.status(), parent.version(), parent.activeFrom(), parent.activeTo(),
                parent.offeringRef(), parent.catalogRevision(), group == null ? null : group.ref(),
                group == null ? null : group.role(), prices(parent.id()), base, List.copyOf(products));
    }

    private AssignedProduct assigned(ProductRow row) {
        return new AssignedProduct(row.id(), row.productRef(), row.role(), row.offeringRef(),
                row.catalogRevision(), row.status(), row.activeFrom(), row.activeTo(), prices(row.id()));
    }

    private List<AgreedPrice> prices(UUID product) {
        return List.copyOf(jdbc.query("""
                SELECT charge_code,kind,net_amount,tax_amount,gross_amount,currency,period,tax_rate_bps
                FROM product_prices WHERE product_id=:id ORDER BY charge_code
                """, Map.of("id", product), (row, ignored) -> new AgreedPrice(row.getString("charge_code"),
                row.getString("kind"), row.getBigDecimal("net_amount").toPlainString(),
                row.getBigDecimal("tax_amount").toPlainString(),
                row.getBigDecimal("gross_amount").toPlainString(), row.getString("currency"),
                row.getString("period"), row.getInt("tax_rate_bps"))));
    }

    private static ProductRow product(ResultSet row) throws SQLException {
        return new ProductRow(row.getObject("id", UUID.class), row.getString("product_ref"),
                row.getString("role"), row.getObject("customer_id", UUID.class),
                row.getObject("billing_account_id", UUID.class), row.getString("offering_ref"),
                row.getString("catalog_revision"), row.getString("status"), row.getLong("version"),
                timestamp(row, "active_from"), timestamp(row, "active_to"));
    }
    private static Instant timestamp(ResultSet row, String column) throws SQLException {
        var value = row.getTimestamp(column); return value == null ? null : value.toInstant();
    }
    private static String encode(UUID customer, UUID account, ProductRow last) {
        String raw = customer + "\0" + account + "\0" + last.productRef() + "\0" + last.id();
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }
    private static Cursor decode(UUID customer, UUID account, String token) {
        if (token == null) return null;
        try {
            String[] parts = new String(Base64.getUrlDecoder().decode(token), StandardCharsets.UTF_8).split("\0", -1);
            if (parts.length == 4 && customer.toString().equals(parts[0])
                    && account.toString().equals(parts[1]) && parts[2].matches("PRD-[0-9]{6,}")) {
                return new Cursor(parts[2], UUID.fromString(parts[3]));
            }
        } catch (IllegalArgumentException ignored) { /* Same error for invalid and foreign cursors. */ }
        throw invalidRequest("cursor", "Supply a valid cursor for this customer and account.");
    }

    record AgreedPrice(String chargeCode, String kind, String netAmount, String taxAmount,
            String grossAmount, String currency, String period, int taxRateBps) {}
    record AssignedProduct(UUID id, String productRef, String role, String offeringRef,
            String catalogRevision, String status, Instant activeFrom, Instant activeTo,
            List<AgreedPrice> agreedPrices) {}
    record Subscription(UUID id, String productRef, UUID customerId, UUID accountId,
            String accountRef, String status, long version, Instant activeFrom, Instant activeTo,
            String offeringRef, String catalogRevision, String familyGroupRef, String familyMemberRole,
            List<AgreedPrice> agreedPrices, AssignedProduct basePlan, List<AssignedProduct> products) {}
    record Page(List<Subscription> items, String nextCursor) {}
    private record ProductRow(UUID id, String productRef, String role, UUID customerId, UUID accountId,
            String offeringRef, String catalogRevision, String status, long version,
            Instant activeFrom, Instant activeTo) {}
    private record Cursor(String ref, UUID id) {}
    private record Group(String ref, String role) {}
}
