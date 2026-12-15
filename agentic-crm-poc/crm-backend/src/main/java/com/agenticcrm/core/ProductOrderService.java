package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
class ProductOrderService {
    private final NamedParameterJdbcTemplate jdbc;
    private final CommercialPricing pricing;
    private final ObjectMapper json;

    ProductOrderService(NamedParameterJdbcTemplate jdbc, CommercialPricing pricing, ObjectMapper json) {
        this.jdbc = jdbc;
        this.pricing = pricing;
        this.json = json;
    }

    @Transactional
    public ReviewAuthorization authorizeReview(UUID quoteId, String owner, int needsVersion,
            UUID advisoryRunId, Integer advisoryVersion) {
        Quote quote = jdbc.query("""
                SELECT q.id,q.quote_ref,q.version,q.status,q.customer_id,q.account_id,q.catalog_revision,
                    q.configuration_digest,q.configuration::text,q.price::text,q.expires_at,q.needs_version,
                    c.status AS customer_status,b.status AS account_status
                FROM quotes q JOIN customers c ON c.id=q.customer_id
                JOIN billing_accounts b ON b.id=q.account_id AND b.customer_id=q.customer_id
                WHERE q.id=:id AND q.owner_ref=:owner FOR UPDATE OF q
                """, Map.of("id", quoteId, "owner", owner), (row, index) -> quote(row))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                    "RESOURCE_NOT_FOUND", "Quote not found for this session."));
        if (!"OPEN".equals(quote.status()) || !quote.expiresAt().isAfter(Instant.now()) ||
                quote.needsVersion() == null || quote.needsVersion() != needsVersion) {
            throw failure(HttpStatus.CONFLICT, "STALE_QUOTE", "Review a current needs-bound quote.");
        }
        List<ReviewAuthorization> prior = jdbc.query("""
                SELECT quote_id,needs_version,advisory_run_id,advisory_version,status
                FROM quote_order_authorizations WHERE quote_id=:quote
                """, Map.of("quote", quoteId), (row, index) -> review(row));
        if (!prior.isEmpty()) {
            ReviewAuthorization existing = prior.get(0);
            if ("CURRENT".equals(existing.status()) && existing.needsVersion() == needsVersion &&
                    java.util.Objects.equals(existing.advisoryRunId(), advisoryRunId) &&
                    java.util.Objects.equals(existing.advisoryVersion(), advisoryVersion)) return existing;
            throw failure(HttpStatus.CONFLICT, "STALE_QUOTE", "This quote review is no longer current.");
        }
        jdbc.update("""
                INSERT INTO quote_order_authorizations (quote_id,owner_ref,needs_version,advisory_run_id,advisory_version)
                VALUES (:quote,:owner,:needs,:run,:version)
                """, new MapSqlParameterSource().addValue("quote", quoteId).addValue("owner", owner)
                    .addValue("needs", needsVersion).addValue("run", advisoryRunId)
                    .addValue("version", advisoryVersion));
        return new ReviewAuthorization(quoteId, needsVersion, advisoryRunId, advisoryVersion, "CURRENT");
    }

    @Transactional
    public ReviewAuthorization revokeReview(UUID quoteId, String owner) {
        List<ReviewAuthorization> prior = jdbc.query("""
                SELECT a.quote_id,a.needs_version,a.advisory_run_id,a.advisory_version,a.status
                FROM quote_order_authorizations a JOIN quotes q ON q.id=a.quote_id
                WHERE a.quote_id=:quote AND q.owner_ref=:owner FOR UPDATE OF q
                """, Map.of("quote", quoteId, "owner", owner), (row, index) -> review(row));
        ReviewAuthorization existing = prior.stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                "RESOURCE_NOT_FOUND", "Order review not found for this session."));
        if ("CURRENT".equals(existing.status())) jdbc.update("""
                UPDATE quote_order_authorizations SET status='REVOKED',revoked_at=CURRENT_TIMESTAMP
                WHERE quote_id=:quote AND status='CURRENT'
                """, Map.of("quote", quoteId));
        return new ReviewAuthorization(quoteId, existing.needsVersion(), existing.advisoryRunId(),
                existing.advisoryVersion(), "REVOKED");
    }

    private static ReviewAuthorization review(ResultSet row) throws SQLException {
        return new ReviewAuthorization(row.getObject("quote_id", UUID.class), row.getInt("needs_version"),
                row.getObject("advisory_run_id", UUID.class), row.getObject("advisory_version", Integer.class),
                row.getString("status"));
    }

    @Transactional(readOnly = true)
    public JsonNode transaction(UUID id, String owner) {
        return jdbc.query("""
                SELECT original_result::text FROM order_submission_transactions
                WHERE transaction_id=:id AND owner_ref=:owner
                """, Map.of("id", id, "owner", owner), (row, index) -> json.readTree(row.getString(1)))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                    "ORDER_TRANSACTION_NOT_FOUND", "Order transaction not found for this session."));
    }

    @Transactional(readOnly = true)
    public OrderPage list(UUID customer, UUID account, int limit, String cursor) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM billing_accounts WHERE id=:account AND customer_id=:customer)
                """, Map.of("account", account, "customer", customer), Boolean.class))) {
            throw failure(HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", "Account not found for this customer.");
        }
        List<OrderSummary> found = jdbc.query("""
                SELECT id,order_ref,quote_id,status,version,submitted_at
                FROM product_orders WHERE customer_id=:customer AND billing_account_id=:account
                  AND (CAST(:cursor AS text) IS NULL OR order_ref>CAST(:cursor AS text))
                ORDER BY order_ref,id LIMIT :limit
                """, new MapSqlParameterSource().addValue("customer", customer).addValue("account", account)
                    .addValue("cursor", cursor).addValue("limit", limit + 1),
                (row, index) -> new OrderSummary(row.getObject("id", UUID.class), row.getString("order_ref"),
                    row.getObject("quote_id", UUID.class), row.getString("status"), row.getLong("version"),
                    row.getTimestamp("submitted_at").toInstant()));
        boolean more = found.size() > limit;
        List<OrderSummary> items = List.copyOf(more ? found.subList(0, limit) : found);
        return new OrderPage(items, more ? items.get(items.size() - 1).orderRef() : null);
    }

    @Transactional(readOnly = true)
    public OrderDetail detail(UUID customer, UUID account, UUID order) {
        OrderHead head = jdbc.query("""
                SELECT o.id,o.order_ref,o.quote_id,o.status,o.version,o.submitted_at,
                    o.customer_id,o.billing_account_id,q.quote_ref,q.catalog_revision,
                    q.configuration_digest,q.configuration::text,q.price::text
                FROM product_orders o JOIN quotes q ON q.id=o.quote_id
                WHERE o.id=:order AND o.customer_id=:customer AND o.billing_account_id=:account
                """, Map.of("order", order, "customer", customer, "account", account),
                (row, index) -> new OrderHead(row.getObject("id", UUID.class), row.getString("order_ref"),
                    row.getObject("quote_id", UUID.class), row.getString("status"), row.getLong("version"),
                    row.getTimestamp("submitted_at").toInstant(), row.getObject("customer_id", UUID.class),
                    row.getObject("billing_account_id", UUID.class), row.getString("quote_ref"),
                    row.getString("catalog_revision"), row.getString("configuration_digest"),
                    json.readTree(row.getString("configuration")), json.readTree(row.getString("price"))))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                    "RESOURCE_NOT_FOUND", "Order not found in this customer account."));
        List<OrderItem> items = jdbc.query("""
                SELECT line_key,component_key,role,offering_id,quantity,status
                FROM product_order_items WHERE order_id=:order ORDER BY line_key,component_key
                """, Map.of("order", order), (row, index) -> new OrderItem(row.getString("line_key"),
                    row.getString("component_key"), row.getString("role"),
                    row.getObject("offering_id", UUID.class), row.getInt("quantity"), row.getString("status")));
        Map<UUID,List<UUID>> predecessors = new HashMap<>();
        List<Dependency> dependencies = jdbc.query("""
                SELECT task_id,prerequisite_id FROM fulfillment_task_dependencies WHERE order_id=:order
                ORDER BY task_id,prerequisite_id
                """, Map.of("order", order), (row, index) -> new Dependency(
                    row.getObject("task_id", UUID.class), row.getObject("prerequisite_id", UUID.class)));
        for (Dependency dependency : dependencies) {
            predecessors.computeIfAbsent(dependency.task(), ignored -> new ArrayList<>())
                    .add(dependency.prerequisite());
        }
        List<OrderTask> tasks = jdbc.query("""
                SELECT id,task_key,task_type,line_key,state,version FROM fulfillment_tasks
                WHERE order_id=:order ORDER BY task_key
                """, Map.of("order", order), (row, index) -> {
                    UUID id = row.getObject("id", UUID.class);
                    return new OrderTask(id, row.getString("task_key"), row.getString("task_type"),
                        row.getString("line_key"), row.getString("state"), row.getLong("version"),
                        List.copyOf(predecessors.getOrDefault(id, List.of())));
                });
        List<OrderHistory> history = jdbc.query("""
                SELECT sequence,old_status,new_status,reason_code,occurred_at
                FROM order_status_history WHERE order_id=:order ORDER BY sequence
                """, Map.of("order", order), (row, index) -> new OrderHistory(row.getInt("sequence"),
                    row.getString("old_status"), row.getString("new_status"),
                    row.getString("reason_code"), row.getTimestamp("occurred_at").toInstant()));
        boolean executionSchema = Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT to_regclass('public.fulfillment_attempts') IS NOT NULL",
                Map.of(), Boolean.class));
        List<OrderAttempt> attempts = executionSchema ? jdbc.query("""
                SELECT task_id,attempt_no,outcome,reason_code,started_at,ended_at
                FROM fulfillment_attempts WHERE order_id=:order ORDER BY started_at,id
                """, Map.of("order", order), (row, index) -> new OrderAttempt(
                    row.getObject("task_id", UUID.class), row.getInt("attempt_no"),
                    row.getString("outcome"), row.getString("reason_code"),
                    row.getTimestamp("started_at").toInstant(),
                    row.getTimestamp("ended_at") == null ? null : row.getTimestamp("ended_at").toInstant()))
                : List.of();
        List<OrderFallout> fallout = executionSchema ? jdbc.query("""
                SELECT task_id,reason_code,evidence_ref,occurred_at
                FROM order_fallout_events WHERE order_id=:order ORDER BY occurred_at,id
                """, Map.of("order", order), (row, index) -> new OrderFallout(
                    row.getObject("task_id", UUID.class), row.getString("reason_code"),
                    row.getString("evidence_ref"), row.getTimestamp("occurred_at").toInstant()))
                : List.of();
        return new OrderDetail(head.id(), head.orderRef(), head.quoteId(), head.quoteRef(),
                head.customerId(), head.accountId(), head.status(), head.version(), head.submittedAt(),
                head.catalogRevision(), head.configurationDigest(), head.configuration(), head.price(),
                items, tasks, history, attempts, fallout);
    }

    @Transactional(readOnly = true)
    public OrderDetail detailForCustomer(UUID customer, UUID order) {
        UUID account = jdbc.query("""
                SELECT billing_account_id FROM product_orders WHERE id=:order AND customer_id=:customer
                """, Map.of("order", order, "customer", customer),
                (row, index) -> row.getObject(1, UUID.class)).stream().findFirst().orElseThrow(() ->
                failure(HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", "Order not found for this customer."));
        return detail(customer, account, order);
    }

    @Transactional(readOnly = true)
    public OrderDetail detailOwned(UUID order, String owner) {
        List<Scope> scopes = jdbc.query("""
                SELECT customer_id,billing_account_id FROM product_orders WHERE id=:order AND owner_ref=:owner
                """, Map.of("order", order, "owner", owner), (row, index) ->
                    new Scope(row.getObject(1, UUID.class), row.getObject(2, UUID.class)));
        Scope scope = scopes.stream().findFirst().orElseThrow(() ->
                failure(HttpStatus.NOT_FOUND, "RESOURCE_NOT_FOUND", "Order not found for this session."));
        return detail(scope.customer(), scope.account(), order);
    }

    @Transactional
    public JsonNode confirm(CrmRequests.Context context, UUID quoteId, int quoteVersion,
            UUID transactionId, UUID key) {
        lockSubmissionKeys(context.session(), transactionId, key);
        String fingerprint = digest(context.session() + "|" + quoteId + "|" + quoteVersion + "|" + transactionId);
        List<Stored> previous = jdbc.query("""
                SELECT request_fingerprint,original_result::text FROM order_submission_transactions
                WHERE owner_ref=:owner AND idempotency_key=:key
                """, Map.of("owner", context.session(), "key", key),
                (row, index) -> new Stored(row.getString(1), json.readTree(row.getString(2))));
        if (!previous.isEmpty()) {
            if (previous.get(0).fingerprint().equals(fingerprint)) return previous.get(0).result();
            throw failure(HttpStatus.CONFLICT, "IDEMPOTENCY_CONFLICT", "The key belongs to another order request.");
        }
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM order_submission_transactions WHERE transaction_id=:id)
                """, Map.of("id", transactionId), Boolean.class))) {
            throw failure(HttpStatus.CONFLICT, "TRANSACTION_ID_CONFLICT", "The transaction ID is already used.");
        }
        Quote quote = jdbc.query("""
                SELECT q.id,q.quote_ref,q.version,q.status,q.customer_id,q.account_id,q.catalog_revision,
                    q.configuration_digest,q.configuration::text,q.price::text,q.expires_at,q.needs_version,
                    c.status AS customer_status,b.status AS account_status
                FROM quotes q JOIN customers c ON c.id=q.customer_id
                JOIN billing_accounts b ON b.id=q.account_id AND b.customer_id=q.customer_id
                WHERE q.id=:id AND q.owner_ref=:owner FOR UPDATE OF q
                """, Map.of("id", quoteId, "owner", context.session()), (row, index) -> quote(row))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                    "RESOURCE_NOT_FOUND", "Quote not found for this session."));
        if (quote.version() != quoteVersion || !"OPEN".equals(quote.status()) ||
                !quote.expiresAt().isAfter(Instant.now())) {
            throw failure(HttpStatus.CONFLICT, "STALE_QUOTE", "Review a current open quote before submitting an order.");
        }
        if (!"ACTIVE".equals(quote.customerStatus()) || !"ACTIVE".equals(quote.accountStatus())) {
            throw failure(HttpStatus.CONFLICT, "ACCOUNT_NOT_ACTIVE", "The customer and account must be active.");
        }
        if (quote.needsVersion() != null && !Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM quote_order_authorizations a
                    WHERE a.quote_id=:quote AND a.owner_ref=:owner
                    AND a.needs_version=:needs AND a.status='CURRENT')
                """, Map.of("quote", quote.id(), "owner", context.session(),
                        "needs", quote.needsVersion()), Boolean.class))) {
            throw failure(HttpStatus.CONFLICT, "QUOTE_REVIEW_REQUIRED",
                    "Review this needs-bound quote through the order workspace before submission.");
        }
        String currentRevision = jdbc.query("""
                SELECT revision FROM catalog_revisions WHERE published_at IS NOT NULL
                ORDER BY published_at DESC,revision DESC LIMIT 1
                """, (row, index) -> row.getString(1)).stream().findFirst().orElse(null);
        if (!quote.catalogRevision().equals(currentRevision)) {
            throw failure(HttpStatus.CONFLICT, "CATALOG_CHANGED", "The catalog changed. Create a new quote.");
        }
        JsonNode configuration = json.readTree(quote.configuration());
        CatalogInput.Request request = CatalogInput.parse(json.valueToTree(Map.of(
                "customerId", quote.customerId().toString(), "accountId", quote.accountId().toString(),
                "catalogRevision", quote.catalogRevision(), "configuration", configuration)));
        CommercialPricing.Price currentPrice = pricing.preview(request).price();
        if (!quote.configurationDigest().equals(currentPrice.configurationDigest()) ||
                !json.readTree(quote.price()).equals(json.valueToTree(currentPrice))) {
            throw failure(HttpStatus.CONFLICT, "STALE_QUOTE", "The quote configuration or price changed. Requote.");
        }
        UUID orderId = UUID.randomUUID();
        String orderRef = jdbc.query("""
                INSERT INTO product_orders (id,quote_id,customer_id,billing_account_id,owner_ref,
                    catalog_revision,configuration_digest)
                VALUES (:id,:quote,:customer,:account,:owner,:catalog,:digest) RETURNING order_ref
                """, new MapSqlParameterSource().addValue("id", orderId).addValue("quote", quote.id())
                    .addValue("customer", quote.customerId()).addValue("account", quote.accountId())
                    .addValue("owner", context.session()).addValue("catalog", quote.catalogRevision())
                    .addValue("digest", quote.configurationDigest()),
                (row, index) -> row.getString(1)).get(0);
        int itemCount = jdbc.update("""
                INSERT INTO product_order_items (id,order_id,quote_id,quote_item_id,line_key,component_key,
                    role,offering_id,quantity)
                SELECT gen_random_uuid(),:order,qi.quote_id,qi.id,qi.line_key,qi.component_key,
                    qi.role,qi.offering_id,qi.quantity FROM quote_items qi WHERE qi.quote_id=:quote
                """, Map.of("order", orderId, "quote", quote.id()));
        if (itemCount < 2) throw failure(HttpStatus.CONFLICT, "STALE_QUOTE", "The quote has no complete order items.");
        List<String> lines = jdbc.query("""
                SELECT DISTINCT line_key FROM quote_items WHERE quote_id=:quote ORDER BY line_key
                """, Map.of("quote", quote.id()), (row, index) -> row.getString(1));
        buildTaskGraph(orderId, lines);
        jdbc.update("UPDATE product_orders SET graph_sealed=true WHERE id=:id", Map.of("id", orderId));
        jdbc.update("""
                INSERT INTO order_status_history (id,order_id,sequence,new_status,reason_code)
                VALUES (:id,:order,1,'ACKNOWLEDGED','QUOTE_ACCEPTED')
                """, Map.of("id", UUID.randomUUID(), "order", orderId));
        int consumed = jdbc.update("""
                UPDATE quotes SET status='CONSUMED',version=version+1
                WHERE id=:quote AND version=:version AND status='OPEN'
                """, Map.of("quote", quote.id(), "version", quoteVersion));
        if (consumed != 1) throw failure(HttpStatus.CONFLICT, "STALE_QUOTE", "The quote changed during submission.");
        JsonNode result = json.valueToTree(Map.of("transactionId", transactionId.toString(),
                "orderId", orderId.toString(), "orderRef", orderRef, "quoteId", quote.id().toString(),
                "status", "ACKNOWLEDGED", "version", 1));
        jdbc.update("""
                INSERT INTO order_submission_transactions (transaction_id,owner_ref,idempotency_key,
                    request_fingerprint,order_id,quote_id,original_result,correlation_id)
                VALUES (:transaction,:owner,:key,:fingerprint,:order,:quote,CAST(:result AS jsonb),:trace)
                """, new MapSqlParameterSource().addValue("transaction", transactionId)
                    .addValue("owner", context.session()).addValue("key", key)
                    .addValue("fingerprint", fingerprint).addValue("order", orderId)
                    .addValue("quote", quote.id()).addValue("result", result.toString())
                    .addValue("trace", context.correlationId()));
        jdbc.update("""
                INSERT INTO audit_events (id,correlation_id,actor_ref,operation,outcome,order_submission_transaction_id)
                VALUES (:id,:trace,:actor,'ORDER_SUBMIT','SUCCEEDED',:transaction)
                """, Map.of("id", UUID.randomUUID(), "trace", context.correlationId(),
                    "actor", context.session(), "transaction", transactionId));
        return result;
    }

    private void buildTaskGraph(UUID orderId, List<String> lines) {
        UUID validate = task(orderId, null, "VALIDATE", "VALIDATE");
        List<UUID> serviceTasks = new ArrayList<>();
        for (String line : lines) {
            String stable = "L" + HexFormat.of().withUpperCase().formatHex(line.getBytes(StandardCharsets.UTF_8));
            UUID number = task(orderId, line, "RESERVE_MSISDN", stable + "_RESERVE_MSISDN");
            UUID sim = task(orderId, line, "RESERVE_SIM", stable + "_RESERVE_SIM");
            UUID billing = task(orderId, line, "BILLING_SETUP", stable + "_BILLING_SETUP");
            UUID service = task(orderId, line, "SERVICE_SETUP", stable + "_SERVICE_SETUP");
            dependency(orderId, number, validate);
            dependency(orderId, sim, validate);
            dependency(orderId, billing, number);
            dependency(orderId, billing, sim);
            dependency(orderId, service, billing);
            serviceTasks.add(service);
        }
        UUID activate = task(orderId, null, "ACTIVATE", "ACTIVATE");
        for (UUID service : serviceTasks) dependency(orderId, activate, service);
    }

    private UUID task(UUID order, String line, String type, String key) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO fulfillment_tasks (id,order_id,line_key,task_key,task_type)
                VALUES (:id,:order,:line,:key,:type)
                """, new MapSqlParameterSource().addValue("id", id).addValue("order", order)
                    .addValue("line", line).addValue("key", key).addValue("type", type));
        return id;
    }

    private void dependency(UUID order, UUID task, UUID prerequisite) {
        jdbc.update("""
                INSERT INTO fulfillment_task_dependencies (order_id,task_id,prerequisite_id)
                VALUES (:order,:task,:prerequisite)
                """, Map.of("order", order, "task", task, "prerequisite", prerequisite));
    }

    private void lockSubmissionKeys(String owner, UUID transaction, UUID key) {
        List<Long> locks = jdbc.queryForList("""
                SELECT DISTINCT hashtextextended(value,0) FROM unnest(ARRAY[
                    'crm:order:key:' || :owner || ':' || :key,
                    'crm:order:transaction:' || :transaction
                ]) AS keys(value) ORDER BY 1
                """, Map.of("owner", owner, "key", key.toString(), "transaction", transaction.toString()), Long.class);
        for (Long lock : locks) jdbc.query("SELECT pg_advisory_xact_lock(:lock)", Map.of("lock", lock), rows -> {
            rows.next();
            return null;
        });
    }

    private static Quote quote(ResultSet row) throws SQLException {
        return new Quote(row.getObject("id", UUID.class), row.getInt("version"), row.getString("status"),
                row.getObject("customer_id", UUID.class), row.getObject("account_id", UUID.class),
                row.getString("catalog_revision"), row.getString("configuration_digest"),
                row.getString("configuration"), row.getString("price"),
                row.getTimestamp("expires_at").toInstant(), row.getObject("needs_version", Integer.class),
                row.getString("customer_status"), row.getString("account_status"));
    }

    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }

    private record Quote(UUID id, int version, String status, UUID customerId, UUID accountId,
            String catalogRevision, String configurationDigest, String configuration, String price,
            Instant expiresAt, Integer needsVersion, String customerStatus, String accountStatus) {}
    private record Stored(String fingerprint, JsonNode result) {}
    record OrderSummary(UUID id, String orderRef, UUID quoteId, String status, long version, Instant submittedAt) {}
    record OrderPage(List<OrderSummary> items, String nextCursor) {}
    record OrderItem(String lineKey, String componentKey, String role, UUID offeringId, int quantity, String status) {}
    record OrderTask(UUID id, String taskKey, String taskType, String lineKey, String state, long version,
            List<UUID> prerequisites) {}
    record OrderHistory(int sequence, String oldStatus, String newStatus, String reasonCode, Instant occurredAt) {}
    record OrderAttempt(UUID taskId, int attemptNo, String outcome, String reasonCode,
            Instant startedAt, Instant endedAt) {}
    record OrderFallout(UUID taskId, String reasonCode, String evidenceRef, Instant occurredAt) {}
    record OrderDetail(UUID id, String orderRef, UUID quoteId, String quoteRef, UUID customerId, UUID accountId,
            String status, long version, Instant submittedAt, String catalogRevision, String configurationDigest,
            JsonNode configuration, JsonNode price, List<OrderItem> items, List<OrderTask> tasks,
            List<OrderHistory> history, List<OrderAttempt> attempts, List<OrderFallout> fallout) {}
    private record OrderHead(UUID id, String orderRef, UUID quoteId, String status, long version,
            Instant submittedAt, UUID customerId, UUID accountId, String quoteRef, String catalogRevision,
            String configurationDigest, JsonNode configuration, JsonNode price) {}
    private record Scope(UUID customer, UUID account) {}
    private record Dependency(UUID task, UUID prerequisite) {}
    record ReviewAuthorization(UUID quoteId, int needsVersion, UUID advisoryRunId,
            Integer advisoryVersion, String status) {}
}
