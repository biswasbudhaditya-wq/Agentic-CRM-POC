package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class ConfirmationService {
    private static final String RESULT_SQL = """
            SELECT t.id AS transaction_id, t.draft_id, t.draft_version, t.status, t.customer_id,
                   c.customer_ref, t.billing_account_id, b.account_ref, t.completed_at,
                   t.request_fingerprint, d.owner_ref
            FROM creation_transactions t
            JOIN registration_drafts d ON d.id = t.draft_id
            JOIN customers c ON c.id = t.customer_id
            JOIN billing_accounts b ON b.id = t.billing_account_id
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final DraftService drafts;

    ConfirmationService(NamedParameterJdbcTemplate jdbc, DraftService drafts) {
        this.jdbc = jdbc;
        this.drafts = drafts;
    }

    @Transactional
    public CreationResult confirm(CrmRequests.Context context, UUID draftId, int version, UUID transactionId,
            UUID idempotencyKey) {
        DraftService.Draft draft = drafts.lockOwnedDraft(context, draftId);
        lockConfirmationKeys(draft.attributes(), idempotencyKey, transactionId);
        String fingerprint = fingerprint(context.session(), draftId, version, transactionId);
        Optional<StoredResult> prior = lookup(" WHERE t.idempotency_key = :key", Map.of("key", idempotencyKey.toString()));
        if (prior.isPresent()) {
            StoredResult existing = prior.get();
            if (existing.owner().equals(context.session()) && existing.fingerprint().equals(fingerprint)) {
                return existing.result();
            }
            throw conflict("IDEMPOTENCY_CONFLICT", "The idempotency key was already used for another confirmation.");
        }
        if ("COMMITTED".equals(draft.state())) {
            throw conflict("DRAFT_ALREADY_COMMITTED", "Draft already committed.");
        }
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM creation_transactions WHERE id = :id)
                """, Map.of("id", transactionId), Boolean.class))) {
            throw conflict("TRANSACTION_ID_CONFLICT", "The transaction ID was already used for another confirmation.");
        }
        DraftInput.Attributes attributes = drafts.requireConfirmable(draft, version);
        return persist(context, draft, attributes, transactionId, idempotencyKey, fingerprint);
    }

    @Transactional(readOnly = true)
    public CreationResult status(CrmRequests.Context context, UUID transactionId) {
        return lookup(" WHERE t.id = :id AND d.owner_ref = :owner",
                Map.of("id", transactionId, "owner", context.session()))
                .map(StoredResult::result)
                .orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "TRANSACTION_NOT_FOUND", "Transaction not found."));
    }

    private void lockConfirmationKeys(DraftInput.Attributes attributes, UUID key, UUID transactionId) {
        // Different drafts can compete for the same request key or matching customer attributes.
        // Acquire the locks in a single deterministic order before reading or inserting results.
        List<Long> lockIds = jdbc.queryForList("""
                SELECT DISTINCT hashtextextended(value, 0) AS lock_id
                FROM unnest(ARRAY[
                    'crm:confirmation:key:' || :requestKey,
                    'crm:confirmation:transaction:' || :transactionId,
                    'crm:customer:identity:' || NULLIF(:identityRef, ''),
                    'crm:customer:mobile:' || NULLIF(:mobile, ''),
                    'crm:customer:name:' || lower(NULLIF(:name, ''))
                ]) AS keys(value)
                WHERE value IS NOT NULL
                ORDER BY lock_id
                """, Map.of("requestKey", key.toString(), "transactionId", transactionId.toString(),
                        "identityRef", Objects.requireNonNullElse(attributes.identityRef(), ""),
                        "mobile", Objects.requireNonNullElse(attributes.mobile(), ""),
                        "name", Objects.requireNonNullElse(attributes.fullName(), "")), Long.class);
        for (Long lockId : lockIds) {
            jdbc.query("SELECT pg_advisory_xact_lock(:lockId)", Map.of("lockId", lockId), rows -> {
                rows.next();
                return null;
            });
        }
    }

    private CreationResult persist(CrmRequests.Context context, DraftService.Draft draft, DraftInput.Attributes input,
            UUID transactionId, UUID key, String fingerprint) {
        UUID customerId = UUID.randomUUID();
        UUID addressId = UUID.randomUUID();
        UUID billingId = UUID.randomUUID();
        String customerRef = nextReference("CRM-", "customer_public_ref_seq");
        String billingRef = nextReference("BA-", "account_public_ref_seq");
        int inserted = jdbc.update("""
                INSERT INTO customers (id, customer_ref, full_name, mobile, email, identity_ref)
                VALUES (:id, :reference, :name, :mobile, :email, :identityRef)
                ON CONFLICT (identity_ref) DO NOTHING
                """, new MapSqlParameterSource().addValue("id", customerId).addValue("reference", customerRef)
                        .addValue("name", input.fullName()).addValue("mobile", input.mobile())
                        .addValue("email", input.email()).addValue("identityRef", input.identityRef()));
        if (inserted == 0) {
            throw conflict("DUPLICATE_IDENTITY", "This identity is already registered.");
        }
        CustomerQueries.Address address = input.address();
        jdbc.update("""
                INSERT INTO customer_addresses (id, customer_id, line1, line2, city, region, postal_code, country_code)
                VALUES (:id, :customer, :line1, :line2, :city, :region, :postalCode, :countryCode)
                """, new MapSqlParameterSource().addValue("id", addressId).addValue("customer", customerId)
                        .addValue("line1", address.line1()).addValue("line2", address.line2()).addValue("city", address.city())
                        .addValue("region", address.region()).addValue("postalCode", address.postalCode())
                        .addValue("countryCode", address.countryCode()));
        jdbc.update("""
                INSERT INTO billing_accounts (id, account_ref, customer_id, billing_address_id, account_type, is_default)
                VALUES (:id, :reference, :customer, :address, 'POSTPAID', true)
                """, Map.of("id", billingId, "reference", billingRef, "customer", customerId, "address", addressId));

        OffsetDateTime completedAt = OffsetDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
        jdbc.update("""
                INSERT INTO creation_transactions (id, draft_id, draft_version, idempotency_key, request_fingerprint,
                                                   customer_id, billing_account_id, completed_at)
                VALUES (:id, :draft, :version, :key, :fingerprint, :customer, :account, :completed)
                """, Map.of("id", transactionId, "draft", draft.id(), "version", draft.version(), "key", key.toString(),
                        "fingerprint", fingerprint, "customer", customerId, "account", billingId, "completed", completedAt));
        jdbc.update("""
                INSERT INTO audit_events (id, correlation_id, actor_ref, operation, outcome, draft_id, transaction_id)
                VALUES (:id, :correlation, :actor, 'CUSTOMER_CREATE', 'SUCCEEDED', :draft, :transaction)
                """, Map.of("id", UUID.randomUUID(), "correlation", context.correlationId(), "actor", context.session(),
                        "draft", draft.id(), "transaction", transactionId));
        drafts.markCommitted(draft);
        return new CreationResult(transactionId, draft.id(), draft.version(), "SUCCEEDED", customerId,
                customerRef, billingId, billingRef, completedAt.toInstant().toString());
    }

    private Optional<StoredResult> lookup(String filter, Map<String, ?> parameters) {
        return jdbc.query(RESULT_SQL + filter, parameters, (row, rowNumber) ->
                new StoredResult(result(row), row.getString("owner_ref"), row.getString("request_fingerprint")))
                .stream().findFirst();
    }

    private static CreationResult result(ResultSet row) throws SQLException {
        return new CreationResult(row.getObject("transaction_id", UUID.class), row.getObject("draft_id", UUID.class),
                row.getInt("draft_version"), row.getString("status"), row.getObject("customer_id", UUID.class),
                row.getString("customer_ref"), row.getObject("billing_account_id", UUID.class),
                row.getString("account_ref"), row.getObject("completed_at", OffsetDateTime.class).toInstant().toString());
    }

    private String nextReference(String prefix, String sequence) {
        Long number = jdbc.queryForObject("SELECT nextval('public." + sequence + "')", Map.of(), Long.class);
        return prefix + String.format(Locale.ROOT, "%06d", number);
    }

    private static String fingerprint(String session, UUID draftId, int version, UUID transactionId) {
        byte[] canonical = (session.length() + ":" + session + ":" + draftId + ":" + version + ":" + transactionId)
                .getBytes(StandardCharsets.UTF_8);
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(canonical));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable.", impossible);
        }
    }

    private static CrmRequests.RequestFailure conflict(String code, String message) {
        return failure(HttpStatus.CONFLICT, code, message);
    }

    record CreationResult(UUID transactionId, UUID draftId, int draftVersion, String status, UUID customerId,
            String customerRef, UUID billingAccountId, String billingAccountRef, String completedAt) {}

    private record StoredResult(CreationResult result, String owner, String fingerprint) {}
}
