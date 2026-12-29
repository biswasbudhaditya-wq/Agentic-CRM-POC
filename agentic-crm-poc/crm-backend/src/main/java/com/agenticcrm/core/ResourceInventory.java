package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.time.Instant;
import java.sql.Timestamp;
import org.springframework.transaction.annotation.Propagation;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class ResourceInventory {
    private final NamedParameterJdbcTemplate jdbc;

    ResourceInventory(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional(readOnly = true)
    public Page list(String type, String status, String cursor, int limit) {
        var params = new MapSqlParameterSource().addValue("type", type).addValue("status", status)
                .addValue("cursor", cursor).addValue("limit", limit + 1);
        List<Item> rows = jdbc.query("""
            SELECT resource_ref,resource_type,synthetic_identifier,status FROM resource_inventory
            WHERE (:type='ALL' OR resource_type=:type) AND (:status='ALL' OR status=:status)
              AND (CAST(:cursor AS text) IS NULL OR resource_ref>:cursor)
            ORDER BY resource_ref LIMIT :limit
            """, params, (rs, n) -> new Item(rs.getString(1), rs.getString(2),
                    rs.getString(3), rs.getString(4)));
        boolean more = rows.size() > limit;
        List<Item> page = more ? rows.subList(0, limit) : rows;
        return new Page(List.copyOf(page), more ? page.get(page.size() - 1).resourceRef() : null);
    }

    @Transactional
    public ReservationResult reserve(UUID orderId, String lineKey, String owner) {
        Scope order = order(orderId, owner);
        if (!"ACKNOWLEDGED".equals(order.status()) && !"IN_PROGRESS".equals(order.status())) {
            throw failure(HttpStatus.CONFLICT, "ORDER_NOT_RESERVABLE", "This order cannot reserve resources.");
        }
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM product_order_items WHERE order_id=:order
                    AND line_key=:line AND role='SUBSCRIPTION')
                """, Map.of("order", orderId, "line", lineKey), Boolean.class))) {
            throw failure(HttpStatus.NOT_FOUND, "ORDER_LINE_NOT_FOUND", "Order line not found.");
        }
        if (expireLocked(orderId) > 0) {
            return new ReservationResult("EXPIRED", List.of());
        }
        List<Hold> holds = new ArrayList<>();
        for (String type : List.of("MSISDN", "SIM")) {
            Hold current = jdbc.query("""
                SELECT r.id,i.resource_ref,r.expires_at FROM resource_reservations r
                JOIN resource_inventory i ON i.id=r.resource_id
                WHERE r.order_id=:order AND r.line_key=:line AND r.resource_type=:type AND r.state='HELD'
                FOR UPDATE OF r
                """, Map.of("order", orderId, "line", lineKey, "type", type), (rs, n) ->
                    new Hold((UUID) rs.getObject(1), rs.getString(2), rs.getTimestamp(3).toInstant()))
                    .stream().findFirst().orElse(null);
            if (current != null) { holds.add(current); continue; }
            var candidate = jdbc.query("""
                SELECT id,resource_ref FROM resource_inventory
                WHERE resource_type=:type AND status='AVAILABLE'
                ORDER BY resource_ref LIMIT 1 FOR UPDATE
                """, Map.of("type", type), (rs, n) ->
                    new Candidate((UUID) rs.getObject(1), rs.getString(2))).stream().findFirst().orElse(null);
            if (candidate == null) {
                releaseLocked(orderId);
                return new ReservationResult("EXHAUSTED_" + type, List.of());
            }
            UUID id = UUID.randomUUID();
            Instant expiry = Instant.now().plusSeconds(300);
            jdbc.update("""
                INSERT INTO resource_reservations(id,resource_id,resource_type,order_id,customer_id,
                    billing_account_id,line_key,state,expires_at)
                VALUES (:id,:resource,:type,:order,:customer,:account,:line,'HELD',:expiry)
                """, new MapSqlParameterSource().addValue("id", id).addValue("resource", candidate.id())
                    .addValue("type", type).addValue("order", orderId).addValue("customer", order.customerId())
                    .addValue("account", order.accountId()).addValue("line", lineKey)
                    .addValue("expiry", java.sql.Timestamp.from(expiry)));
            jdbc.update("UPDATE resource_inventory SET status='RESERVED',version=version+1 WHERE id=:id",
                    Map.of("id", candidate.id()));
            holds.add(new Hold(id, candidate.ref(), expiry));
        }
        return new ReservationResult("HELD", List.copyOf(holds));
    }

    @Transactional
    public ReservationResult release(UUID orderId, String owner) {
        order(orderId, owner);
        int count = releaseLocked(orderId);
        return new ReservationResult("RELEASED_" + count, List.of());
    }

    @Transactional
    public ReservationResult expire(UUID orderId, String owner) {
        order(orderId, owner);
        int count = expireLocked(orderId);
        return new ReservationResult("EXPIRED_" + count, List.of());
    }

    private Scope order(UUID id, String owner) {
        return jdbc.query("""
            SELECT customer_id,billing_account_id,status FROM product_orders
            WHERE id=:id AND owner_ref=:owner FOR UPDATE
            """, Map.of("id", id, "owner", owner), (rs, n) ->
                new Scope((UUID) rs.getObject(1), (UUID) rs.getObject(2), rs.getString(3)))
                .stream().findFirst().orElseThrow(() ->
                    failure(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "Order not found in this session."));
    }

    private int expireLocked(UUID order) {
        return endHolds(order, true);
    }

    private int releaseLocked(UUID order) {
        return endHolds(order, false);
    }

    private int endHolds(UUID order, boolean expiredOnly) {
        if (expiredOnly && !Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM resource_reservations
                WHERE order_id=:order AND state='HELD' AND expires_at<=CURRENT_TIMESTAMP)
            """, Map.of("order", order), Boolean.class))) return 0;
        List<UUID> resources = jdbc.query("""
            SELECT resource_id FROM resource_reservations
            WHERE order_id=:order AND state='HELD'
            ORDER BY resource_id FOR UPDATE
            """, Map.of("order", order), (rs, n) -> (UUID) rs.getObject(1));
        if (resources.isEmpty()) return 0;
        jdbc.update("""
            UPDATE resource_reservations SET state=:state,ended_at=CURRENT_TIMESTAMP,version=version+1
            WHERE order_id=:order AND state='HELD' AND resource_id IN (:ids)
            """, new MapSqlParameterSource().addValue("order", order).addValue("ids", resources)
                    .addValue("state", expiredOnly ? "EXPIRED" : "RELEASED"));
        jdbc.update("""
            UPDATE resource_inventory SET status='AVAILABLE',version=version+1
            WHERE id IN (:ids) AND status='RESERVED'
            """, Map.of("ids", resources));
        return resources.size();
    }

    // Task-level operations join the coordinator transaction; no HTTP endpoint exposes these methods.
    @Transactional(propagation = Propagation.MANDATORY)
    public String reserveForTask(FulfillmentOrder order, String line, String type) {
        var args = Map.of("order", order.id(), "line", line, "type", type);
        List<Timestamp> held = jdbc.query("""
            SELECT expires_at FROM resource_reservations WHERE order_id=:order AND line_key=:line
              AND resource_type=:type AND state='HELD' FOR UPDATE
            """, args, (rs, n) -> rs.getTimestamp(1));
        if (!held.isEmpty()) return held.get(0).toInstant().isAfter(Instant.now())
                ? null : "RESERVATION_EXPIRED";
        UUID resource = jdbc.query("""
            SELECT id FROM resource_inventory WHERE resource_type=:type AND status='AVAILABLE'
            ORDER BY resource_ref LIMIT 1 FOR UPDATE SKIP LOCKED
            """, Map.of("type", type), (rs, n) -> (UUID) rs.getObject(1))
                .stream().findFirst().orElse(null);
        if (resource == null) return type + "_UNAVAILABLE";
        jdbc.update("""
            INSERT INTO resource_reservations(id,resource_id,resource_type,order_id,customer_id,
                billing_account_id,line_key,state,expires_at)
            VALUES (:id,:resource,:type,:order,:customer,:account,:line,'HELD',
                CURRENT_TIMESTAMP + interval '5 minutes')
            """, new MapSqlParameterSource().addValue("id", UUID.randomUUID())
                .addValue("resource", resource).addValue("type", type).addValue("order", order.id())
                .addValue("customer", order.customer()).addValue("account", order.account())
                .addValue("line", line));
        jdbc.update("UPDATE resource_inventory SET status='RESERVED',version=version+1 WHERE id=:id",
                Map.of("id", resource));
        return null;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public boolean holdsValid(UUID order, String line) {
        Integer count = jdbc.queryForObject("""
            SELECT count(DISTINCT resource_type) FROM resource_reservations
            WHERE order_id=:order AND line_key=:line AND state='HELD'
              AND expires_at>CURRENT_TIMESTAMP
            """, Map.of("order", order, "line", line), Integer.class);
        return count != null && count == 2;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public List<UUID> lockHoldsForActivation(UUID orderId,int expected) {
        List<UUID> holds = jdbc.query("""
            SELECT resource_id FROM resource_reservations WHERE order_id=:id AND state='HELD'
            ORDER BY resource_id FOR UPDATE
            """, Map.of("id", orderId), (rs, n) -> (UUID) rs.getObject(1));
        if (holds.size()!=expected || Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM resource_reservations WHERE order_id=:id AND state='HELD'
              AND expires_at<=CURRENT_TIMESTAMP)
            """, Map.of("id", orderId), Boolean.class))) return null;
        return holds;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void assignLine(FulfillmentOrder order,String line,UUID subscription,Instant activation) {
        var args=new MapSqlParameterSource().addValue("order",order.id()).addValue("line",line)
            .addValue("subscription",subscription).addValue("customer",order.customer())
            .addValue("account",order.account()).addValue("at",Timestamp.from(activation));
            jdbc.update("""
                UPDATE resource_reservations SET state='ASSIGNED',version=version+1
                WHERE order_id=:order AND line_key=:line AND state='HELD'
                """, args);
            jdbc.update("""
                INSERT INTO resource_assignments(id,reservation_id,resource_id,resource_type,
                    subscription_id,customer_id,billing_account_id,assigned_at)
                SELECT gen_random_uuid(),id,resource_id,resource_type,:subscription,:customer,:account,:at
                FROM resource_reservations WHERE order_id=:order AND line_key=:line AND state='ASSIGNED'
                """, args);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void markAssigned(List<UUID> holds) {
        jdbc.update("""
            UPDATE resource_inventory SET status='ASSIGNED',version=version+1
            WHERE id IN (:ids) AND status='RESERVED'
            """, Map.of("ids", holds));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void releaseForFailure(UUID orderId,String reason) {
        List<UUID> resources = jdbc.query("""
            SELECT resource_id FROM resource_reservations WHERE order_id=:id AND state='HELD'
            ORDER BY resource_id FOR UPDATE
            """, Map.of("id", orderId), (rs, n) -> (UUID) rs.getObject(1));
        if (!resources.isEmpty()) {
            jdbc.update("""
                UPDATE resource_reservations SET state=:endState,ended_at=CURRENT_TIMESTAMP,
                    version=version+1 WHERE order_id=:id AND state='HELD'
                """, Map.of("id", orderId, "endState",
                    "RESERVATION_EXPIRED".equals(reason) ? "EXPIRED" : "RELEASED"));
            jdbc.update("""
                UPDATE resource_inventory SET status='AVAILABLE',version=version+1
                WHERE id IN (:ids) AND status='RESERVED'
                """, Map.of("ids", resources));
        }
    }

    record Item(String resourceRef, String resourceType, String syntheticIdentifier, String status) {}
    record Page(List<Item> items, String nextCursor) {}
    record Hold(UUID reservationId, String resourceRef, Instant expiresAt) {}
    record ReservationResult(String state, List<Hold> holds) {}
    private record Scope(UUID customerId, UUID accountId, String status) {}
    private record Candidate(UUID id, String ref) {}
}
