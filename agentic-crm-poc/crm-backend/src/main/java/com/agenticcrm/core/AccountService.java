package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;
import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class AccountService {
    private static final String ACCOUNT_COLUMNS = "id, account_ref, account_type, status, is_default, version";
    private static final String TRANSACTION_RESULT = """
            SELECT request_fingerprint, billing_account_id AS id, account_ref, account_type,
                   account_status AS status, is_default, account_version AS version
            FROM account_creation_transactions
            WHERE owner_ref = :owner AND idempotency_key = :key
            """;
    private final NamedParameterJdbcTemplate jdbc;

    AccountService(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public Page list(UUID customerId, int limit, String cursorToken) {
        requireCustomer(customerId);
        Cursor cursor = decodeCursor(customerId, cursorToken);
        String statement = "SELECT " + ACCOUNT_COLUMNS + " FROM billing_accounts WHERE customer_id = :customer "
                + (cursor == null ? "" : "AND (account_ref, id) > (:ref, :id) ")
                + "ORDER BY account_ref, id LIMIT :limit";
        var parameters = new MapSqlParameterSource().addValue("customer", customerId).addValue("limit", limit + 1);
        if (cursor != null) parameters.addValue("ref", cursor.accountRef()).addValue("id", cursor.id());
        List<AccountSummary> rows = jdbc.query(statement, parameters, (row, index) -> summary(row));
        boolean hasMore = rows.size() > limit;
        List<AccountSummary> items = List.copyOf(hasMore ? rows.subList(0, limit) : rows);
        AccountSummary last = hasMore ? items.get(items.size() - 1) : null;
        return new Page(items, last == null ? null : encodeCursor(customerId, last));
    }

    @Transactional
    public AccountSummary create(CrmRequests.Context context, UUID customerId, String type,
            UUID transactionId, UUID idempotencyKey) {
        lockKeys(context.session(), transactionId, idempotencyKey);
        String fingerprint = fingerprint(context.session(), customerId, type, transactionId);
        Optional<StoredResult> prior = jdbc.query(TRANSACTION_RESULT,
                Map.of("owner", context.session(), "key", idempotencyKey.toString()),
                (row, index) -> new StoredResult(row.getString("request_fingerprint"), summary(row)))
                .stream().findFirst();
        if (prior.isPresent()) {
            if (prior.get().fingerprint().equals(fingerprint)) return prior.get().account();
            throw failure(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT",
                    "The idempotency key was already used for another account request.");
        }
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM account_creation_transactions WHERE transaction_id = :id)
                """, Map.of("id", transactionId), Boolean.class))) {
            throw failure(HttpStatus.CONFLICT, "TRANSACTION_ID_CONFLICT",
                    "The transaction ID was already used for another account request.");
        }

        String customerStatus = jdbc.query("SELECT status FROM customers WHERE id = :id",
                Map.of("id", customerId), (row, index) -> row.getString("status"))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                        "CUSTOMER_NOT_FOUND", "Customer not found."));
        if (!"ACTIVE".equals(customerStatus)) {
            throw failure(HttpStatus.CONFLICT, "CUSTOMER_NOT_ACTIVE", "Customer is not active.");
        }
        UUID addressId = jdbc.query("""
                SELECT billing_address_id FROM billing_accounts
                WHERE customer_id = :customer AND is_default AND status = 'ACTIVE'
                """, Map.of("customer", customerId), (row, index) -> row.getObject("billing_address_id", UUID.class))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.CONFLICT,
                        "DEFAULT_ACCOUNT_UNAVAILABLE", "A default billing account is unavailable."));

        UUID accountId = UUID.randomUUID();
        Long accountNumber = jdbc.queryForObject("SELECT nextval('public.account_public_ref_seq')", Map.of(), Long.class);
        String accountRef = "BA-" + String.format(Locale.ROOT, "%06d", accountNumber);
        jdbc.update("""
                INSERT INTO billing_accounts
                    (id, account_ref, customer_id, billing_address_id, account_type, is_default)
                VALUES (:id, :ref, :customer, :address, :type, false)
                """, Map.of("id", accountId, "ref", accountRef, "customer", customerId,
                        "address", addressId, "type", type));
        jdbc.update("""
                INSERT INTO account_creation_transactions
                    (transaction_id, owner_ref, idempotency_key, request_fingerprint, customer_id,
                     billing_account_id, account_ref, account_type, account_status, is_default,
                     account_version, correlation_id)
                VALUES (:transaction, :owner, :key, :fingerprint, :customer,
                        :account, :ref, :type, 'ACTIVE', false, 1, :correlation)
                """, new MapSqlParameterSource().addValue("transaction", transactionId)
                        .addValue("owner", context.session()).addValue("key", idempotencyKey.toString())
                        .addValue("fingerprint", fingerprint).addValue("customer", customerId)
                        .addValue("account", accountId).addValue("ref", accountRef).addValue("type", type)
                        .addValue("correlation", context.correlationId()));
        jdbc.update("""
                INSERT INTO audit_events
                    (id, correlation_id, actor_ref, operation, outcome, account_creation_transaction_id)
                VALUES (:id, :correlation, :actor, 'ACCOUNT_CREATE', 'SUCCEEDED', :transaction)
                """, Map.of("id", UUID.randomUUID(), "correlation", context.correlationId(),
                        "actor", context.session(), "transaction", transactionId));
        return new AccountSummary(accountId, accountRef, type, "ACTIVE", false, 1);
    }

    private void requireCustomer(UUID customerId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM customers WHERE id = :customer)
                """, Map.of("customer", customerId), Boolean.class))) {
            throw failure(HttpStatus.NOT_FOUND, "CUSTOMER_NOT_FOUND", "Customer not found.");
        }
    }

    private void lockKeys(String owner, UUID transactionId, UUID idempotencyKey) {
        List<Long> locks = jdbc.queryForList("""
                SELECT DISTINCT hashtextextended(value, 0) AS lock_id
                FROM unnest(ARRAY[
                    'crm:account:key:' || :owner || ':' || :key,
                    'crm:account:transaction:' || :transaction
                ]) AS keys(value)
                ORDER BY lock_id
                """, Map.of("owner", owner, "key", idempotencyKey.toString(),
                        "transaction", transactionId.toString()), Long.class);
        for (Long lock : locks) {
            jdbc.query("SELECT pg_advisory_xact_lock(:lockId)", Map.of("lockId", lock), rows -> {
                rows.next();
                return null;
            });
        }
    }

    private static AccountSummary summary(ResultSet row) throws SQLException {
        return new AccountSummary(row.getObject("id", UUID.class), row.getString("account_ref"),
                row.getString("account_type"), row.getString("status"), row.getBoolean("is_default"),
                row.getLong("version"));
    }

    private static String fingerprint(String owner, UUID customerId, String type, UUID transactionId) {
        String canonical = owner.length() + ":" + owner + ":" + customerId + ":" + type + ":" + transactionId;
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable.", impossible);
        }
    }

    private static String encodeCursor(UUID customerId, AccountSummary account) {
        String value = customerId + "\0" + account.accountRef() + "\0" + account.id();
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    private static Cursor decodeCursor(UUID customerId, String token) {
        if (token == null) return null;
        try {
            String value = new String(Base64.getUrlDecoder().decode(token), StandardCharsets.UTF_8);
            String[] parts = value.split("\0", -1);
            if (parts.length == 3 && customerId.toString().equals(parts[0]) && !parts[1].isEmpty()) {
                return new Cursor(parts[1], UUID.fromString(parts[2]));
            }
        } catch (IllegalArgumentException ignored) {
            // Invalid or foreign cursors share the same structured request error.
        }
        throw invalidRequest("cursor", "Supply a valid cursor for this customer.");
    }

    record AccountSummary(UUID id, String accountRef, String type, String status, boolean isDefault, long version) {}

    record Page(List<AccountSummary> items, String nextCursor) {}

    private record Cursor(String accountRef, UUID id) {}

    private record StoredResult(String fingerprint, AccountSummary account) {}
}
