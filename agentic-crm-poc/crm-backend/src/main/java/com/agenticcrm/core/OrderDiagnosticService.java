package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Customer/account-scoped, version-bound evidence. It never changes an order or resource. */
@Service
class OrderDiagnosticService {
    private final ProductOrderService orders;
    private final NamedParameterJdbcTemplate jdbc;

    OrderDiagnosticService(ProductOrderService orders, NamedParameterJdbcTemplate jdbc) {
        this.orders = orders;
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public Snapshot snapshot(UUID customerId, UUID accountId, UUID orderId, long revision) {
        ProductOrderService.OrderDetail order = orders.detail(customerId, accountId, orderId);
        if (order.version() != revision) throw stale();
        var args = Map.of("order", orderId);
        List<Reservation> reservations = jdbc.query("""
                SELECT r.id,r.line_key,r.resource_type,r.state,r.created_at,r.expires_at,r.ended_at,
                    i.resource_ref
                FROM resource_reservations r JOIN resource_inventory i ON i.id=r.resource_id
                WHERE r.order_id=:order ORDER BY r.created_at,r.id
                """, args, (row, index) -> new Reservation(row.getObject("id", UUID.class),
                    row.getString("line_key"), row.getString("resource_type"), row.getString("state"),
                    row.getString("resource_ref"), row.getTimestamp("created_at").toInstant(),
                    row.getTimestamp("expires_at").toInstant(),
                    row.getTimestamp("ended_at") == null ? null : row.getTimestamp("ended_at").toInstant()));
        List<Stage> billing = jdbc.query("""
                SELECT line_key,status,created_at,activated_at FROM synthetic_billing_profiles
                WHERE order_id=:order ORDER BY line_key
                """, args, (row, index) -> new Stage(row.getString("line_key"), row.getString("status"),
                    row.getTimestamp("created_at").toInstant(),
                    row.getTimestamp("activated_at") == null ? null : row.getTimestamp("activated_at").toInstant()));
        List<Stage> service = jdbc.query("""
                SELECT line_key,state,active_from FROM service_inventory
                WHERE order_id=:order ORDER BY line_key
                """, args, (row, index) -> new Stage(row.getString("line_key"), row.getString("state"),
                    null,
                    row.getTimestamp("active_from") == null ? null : row.getTimestamp("active_from").toInstant()));
        Long finalRevision = jdbc.queryForObject("SELECT version FROM product_orders WHERE id=:order",
                args, Long.class);
        if (finalRevision == null || finalRevision != revision) throw stale();
        return new Snapshot(order.id(), order.customerId(), order.accountId(), order.orderRef(),
                order.version(), order.status(), order.tasks(), order.attempts(), order.fallout(),
                reservations, billing, service);
    }

    private static CrmRequests.RequestFailure stale() {
        return failure(HttpStatus.CONFLICT, "STALE_ORDER", "The order changed. Start a new diagnosis.");
    }

    record Reservation(UUID id, String lineKey, String resourceType, String state, String resourceRef,
            Instant createdAt, Instant expiresAt, Instant endedAt) {}
    record Stage(String lineKey, String state, Instant createdAt, Instant activatedAt) {}
    record Snapshot(UUID id, UUID customerId, UUID accountId, String orderRef, long version,
            String status, List<ProductOrderService.OrderTask> tasks,
            List<ProductOrderService.OrderAttempt> attempts,
            List<ProductOrderService.OrderFallout> fallout, List<Reservation> reservations,
            List<Stage> billingProfiles, List<Stage> serviceProfiles) {}
}
