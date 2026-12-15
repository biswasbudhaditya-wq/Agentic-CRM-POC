package com.agenticcrm.core;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** One local, deterministic effect per transaction. No network or model calls. */
@Service
class FulfillmentFlow {
    private final NamedParameterJdbcTemplate jdbc;

    FulfillmentFlow(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional
    public void execute(FulfillmentExecutor.Claim claim) {
        Order order = lockOrder(claim.orderId());
        if (order == null || !"IN_PROGRESS".equals(order.status())) return;
        Task task = jdbc.query("""
            SELECT task_type,line_key,state,claim_token,version,lease_until FROM fulfillment_tasks
            WHERE id=:id AND order_id=:order FOR UPDATE
            """, Map.of("id", claim.taskId(), "order", claim.orderId()), (rs, n) ->
                new Task(rs.getString(1), rs.getString(2), rs.getString(3),
                    (UUID) rs.getObject(4), rs.getLong(5), rs.getTimestamp(6).toInstant()))
                .stream().findFirst().orElse(null);
        if (task == null || !"RUNNING".equals(task.state()) ||
                !claim.claimToken().equals(task.token()) || task.version()!=claim.taskVersion() ||
                !task.lease().isAfter(Instant.now())) return;
        String reason = switch (task.type()) {
            case "VALIDATE" -> validate(order);
            case "RESERVE_MSISDN" -> reserve(order, task.line(), "MSISDN");
            case "RESERVE_SIM" -> reserve(order, task.line(), "SIM");
            case "BILLING_SETUP" -> stageBilling(order, task.line());
            case "SERVICE_SETUP" -> stageService(order, task.line());
            case "ACTIVATE" -> activate(order);
            default -> "UNKNOWN_TASK";
        };
        if (reason != null) {
            fail(order, task, claim, reason, "HELD", "BUSINESS_BLOCKED");
            return;
        }
        int attempt = jdbc.update("""
            UPDATE fulfillment_attempts SET outcome='SUCCEEDED',ended_at=CURRENT_TIMESTAMP
            WHERE id=:id AND claim_token=:token AND outcome='RUNNING'
            """, Map.of("id", claim.attemptId(), "token", claim.claimToken()));
        int updated = jdbc.update("""
            UPDATE fulfillment_tasks SET state='SUCCEEDED',version=version+1,
                claim_token=NULL,lease_until=NULL,result_code='OK'
            WHERE id=:id AND state='RUNNING' AND claim_token=:token AND version=:version
              AND lease_until>CURRENT_TIMESTAMP
            """, Map.of("id", claim.taskId(), "token", claim.claimToken(),
                    "version", claim.taskVersion()));
        if (attempt!=1 || updated!=1) throw new IllegalStateException("stale task effect");
        if ("ACTIVATE".equals(task.type())) {
            jdbc.update("UPDATE product_order_items SET status='COMPLETED' WHERE order_id=:id",
                    Map.of("id", order.id()));
            jdbc.update("""
                UPDATE product_orders SET status='COMPLETED',completed_at=CURRENT_TIMESTAMP,
                    version=version+1 WHERE id=:id
                """, Map.of("id", order.id()));
            history(order.id(), "IN_PROGRESS", "COMPLETED", "ACTIVATED");
            audit(order, "ORDER_FULFILL", "SUCCEEDED");
        } else {
            jdbc.update("UPDATE product_orders SET version=version+1 WHERE id=:id",
                    Map.of("id", order.id()));
        }
    }

    @Transactional
    public void reconcile(UUID orderId) {
        Order order = lockOrder(orderId);
        if (order == null || !"IN_PROGRESS".equals(order.status())) return;
        List<Expired> expired = jdbc.query("""
            SELECT id,attempt_count FROM fulfillment_tasks WHERE order_id=:id AND state='RUNNING'
              AND lease_until<=CURRENT_TIMESTAMP ORDER BY task_key FOR UPDATE
            """, Map.of("id", orderId), (rs, n) -> new Expired((UUID) rs.getObject(1), rs.getInt(2)));
        for (Expired task : expired) {
            jdbc.update("""
                UPDATE fulfillment_attempts SET outcome='ABANDONED',ended_at=CURRENT_TIMESTAMP,
                    reason_code='LEASE_EXPIRED'
                WHERE task_id=:id AND outcome='RUNNING'
                """, Map.of("id", task.id()));
            if (task.count()<3) {
                jdbc.update("""
                    UPDATE fulfillment_tasks SET state='PENDING',version=version+1,
                        claim_token=NULL,lease_until=NULL WHERE id=:id
                    """, Map.of("id", task.id()));
                jdbc.update("UPDATE product_orders SET version=version+1 WHERE id=:id",
                        Map.of("id", order.id()));
            } else {
                jdbc.update("""
                    UPDATE fulfillment_tasks SET state='FAILED',version=version+1,
                        claim_token=NULL,lease_until=NULL,result_code='TECHNICAL_RETRY_EXHAUSTED'
                    WHERE id=:id
                    """, Map.of("id", task.id()));
                stopOrder(order, "FAILED", "TECHNICAL_RETRY_EXHAUSTED");
                return;
            }
        }
    }

    private Order lockOrder(UUID id) {
        return jdbc.query("""
            SELECT id,quote_id,customer_id,billing_account_id,owner_ref,catalog_revision,status
            FROM product_orders WHERE id=:id FOR UPDATE
            """, Map.of("id", id), (rs, n) -> new Order((UUID) rs.getObject(1),
                (UUID) rs.getObject(2), (UUID) rs.getObject(3), (UUID) rs.getObject(4),
                rs.getString(5), rs.getString(6), rs.getString(7)))
                .stream().findFirst().orElse(null);
    }

    private String validate(Order order) {
        String status = jdbc.queryForObject("""
            SELECT b.status FROM billing_accounts b WHERE b.id=:account AND b.customer_id=:customer
            """, Map.of("account", order.account(), "customer", order.customer()), String.class);
        if (!"ACTIVE".equals(status)) return "ACCOUNT_NOT_ACTIVE";
        Boolean sound = jdbc.queryForObject("""
            SELECT o.graph_sealed AND o.configuration_digest=q.configuration_digest AND q.status='CONSUMED'
            FROM product_orders o JOIN quotes q ON q.id=o.quote_id WHERE o.id=:id
            """, Map.of("id", order.id()), Boolean.class);
        return Boolean.TRUE.equals(sound) ? null : "ACCEPTED_SNAPSHOT_INVALID";
    }

    private String reserve(Order order, String line, String type) {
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

    private String stageBilling(Order order, String line) {
        if (!holdsValid(order.id(), line)) return "RESERVATION_EXPIRED";
        jdbc.update("""
            INSERT INTO synthetic_billing_profiles(id,order_id,line_key,customer_id,billing_account_id,
                profile_ref,status)
            VALUES (:id,:order,:line,:customer,:account,:ref,'STAGED')
            ON CONFLICT (order_id,line_key) DO NOTHING
            """, new MapSqlParameterSource().addValue("id", UUID.randomUUID())
                .addValue("order", order.id()).addValue("line", line)
                .addValue("customer", order.customer()).addValue("account", order.account())
                .addValue("ref", "BPROF-" + order.id() + "-" + line));
        return null;
    }

    private String stageService(Order order, String line) {
        if (!holdsValid(order.id(), line)) return "RESERVATION_EXPIRED";
        Boolean staged = jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM synthetic_billing_profiles
              WHERE order_id=:order AND line_key=:line AND status='STAGED')
            """, Map.of("order", order.id(), "line", line), Boolean.class);
        if (!Boolean.TRUE.equals(staged)) return "BILLING_PROFILE_REJECTED";
        jdbc.update("""
            INSERT INTO service_inventory(id,order_id,line_key,customer_id,billing_account_id,
                profile_ref,state)
            VALUES (:id,:order,:line,:customer,:account,:ref,'STAGED')
            ON CONFLICT (order_id,line_key) DO NOTHING
            """, new MapSqlParameterSource().addValue("id", UUID.randomUUID())
                .addValue("order", order.id()).addValue("line", line)
                .addValue("customer", order.customer()).addValue("account", order.account())
                .addValue("ref", "SPROF-" + order.id() + "-" + line));
        return null;
    }

    private boolean holdsValid(UUID order, String line) {
        Integer count = jdbc.queryForObject("""
            SELECT count(DISTINCT resource_type) FROM resource_reservations
            WHERE order_id=:order AND line_key=:line AND state='HELD'
              AND expires_at>CURRENT_TIMESTAMP
            """, Map.of("order", order, "line", line), Integer.class);
        return count != null && count == 2;
    }

    private String activate(Order order) {
        List<String> lines = jdbc.query("""
            SELECT line_key FROM product_order_items WHERE order_id=:id AND role='SUBSCRIPTION'
            ORDER BY line_key
            """, Map.of("id", order.id()), (rs, n) -> rs.getString(1));
        if (lines.isEmpty()) return "ACCEPTED_SNAPSHOT_INVALID";
        Integer pending = jdbc.queryForObject("""
            SELECT count(*) FROM fulfillment_tasks WHERE order_id=:id AND task_type<>'ACTIVATE'
              AND state<>'SUCCEEDED'
            """, Map.of("id", order.id()), Integer.class);
        if (pending == null || pending != 0) return "PREREQUISITE_INCOMPLETE";
        for (String line : lines) {
            if (!holdsValid(order.id(), line)) return "RESERVATION_EXPIRED";
            Boolean staged = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM synthetic_billing_profiles b
                    JOIN service_inventory s ON s.order_id=b.order_id AND s.line_key=b.line_key
                    WHERE b.order_id=:order AND b.line_key=:line
                      AND b.status='STAGED' AND s.state='STAGED')
                """, Map.of("order", order.id(), "line", line), Boolean.class);
            if (!Boolean.TRUE.equals(staged)) return "SERVICE_PROFILE_MISMATCH";
        }
        // Lock held rows in stable resource order before assignment and recheck time under lock.
        List<UUID> holds = jdbc.query("""
            SELECT resource_id FROM resource_reservations WHERE order_id=:id AND state='HELD'
            ORDER BY resource_id FOR UPDATE
            """, Map.of("id", order.id()), (rs, n) -> (UUID) rs.getObject(1));
        if (holds.size()!=lines.size()*2 || Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM resource_reservations WHERE order_id=:id AND state='HELD'
              AND expires_at<=CURRENT_TIMESTAMP)
            """, Map.of("id", order.id()), Boolean.class))) return "RESERVATION_EXPIRED";
        Instant activation = Instant.now();
        Map<String,UUID> parents = new java.util.LinkedHashMap<>();
        List<Item> items = jdbc.query("""
            SELECT id,line_key,role,offering_id FROM product_order_items WHERE order_id=:id
            ORDER BY line_key,CASE role WHEN 'SUBSCRIPTION' THEN 0 WHEN 'BASE_PLAN' THEN 1 ELSE 2 END,
              component_key
            """, Map.of("id", order.id()), (rs, n) -> new Item((UUID) rs.getObject(1),
                rs.getString(2), rs.getString(3), (UUID) rs.getObject(4)));
        for (Item item : items) {
            UUID product = UUID.randomUUID();
            jdbc.update("""
                INSERT INTO product_inventory(id,role,customer_id,billing_account_id,offering_id,
                    catalog_revision,originating_order_item_id,status,active_from)
                VALUES (:id,:role,:customer,:account,:offering,:catalog,:item,'ACTIVE',:at)
                """, new MapSqlParameterSource().addValue("id", product)
                    .addValue("role", item.role()).addValue("customer", order.customer())
                    .addValue("account", order.account()).addValue("offering", item.offering())
                    .addValue("catalog", order.catalog()).addValue("item", item.id())
                    .addValue("at", Timestamp.from(activation)));
            if ("SUBSCRIPTION".equals(item.role())) parents.put(item.line(), product);
            else {
                UUID parent = parents.get(item.line());
                if (parent == null) throw new IllegalStateException("missing subscription parent");
                jdbc.update("""
                    INSERT INTO product_relationships(parent_id,child_id,customer_id,billing_account_id,
                        relation,effective_from)
                    VALUES (:parent,:child,:customer,:account,:role,:at)
                    """, new MapSqlParameterSource().addValue("parent", parent)
                        .addValue("child", product).addValue("customer", order.customer())
                        .addValue("account", order.account()).addValue("role", item.role())
                        .addValue("at", Timestamp.from(activation)));
            }
            jdbc.update("""
                INSERT INTO product_prices(product_id,charge_code,quote_price_component_id,kind,
                    net_amount,tax_amount,gross_amount,period,tax_rate_bps)
                SELECT :product,c.charge_code,c.id,c.kind,c.net_amount,c.tax_amount,c.gross_amount,
                    c.period,CASE WHEN c.net_amount=0 THEN 0 ELSE
                      round(c.tax_amount/c.net_amount*10000)::integer END
                FROM quote_price_components c JOIN product_order_items i ON i.quote_item_id=c.quote_item_id
                WHERE i.id=:item
                """, Map.of("product", product, "item", item.id()));
        }
        activateGroup(order, parents);
        for (Map.Entry<String,UUID> entry : parents.entrySet()) {
            MapSqlParameterSource args = new MapSqlParameterSource().addValue("order", order.id())
                .addValue("line", entry.getKey()).addValue("subscription", entry.getValue())
                .addValue("customer", order.customer()).addValue("account", order.account())
                .addValue("at", Timestamp.from(activation));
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
            jdbc.update("""
                UPDATE synthetic_billing_profiles SET status='ACTIVE',subscription_id=:subscription,
                    activated_at=:at WHERE order_id=:order AND line_key=:line AND status='STAGED'
                """, args);
            jdbc.update("""
                UPDATE service_inventory SET state='ACTIVE',subscription_id=:subscription,
                    active_from=:at WHERE order_id=:order AND line_key=:line AND state='STAGED'
                """, args);
        }
        jdbc.update("""
            UPDATE resource_inventory SET status='ASSIGNED',version=version+1
            WHERE id IN (:ids) AND status='RESERVED'
            """, Map.of("ids", holds));
        return null;
    }

    private void activateGroup(Order order, Map<String,UUID> parents) {
        String groupRef = jdbc.query("""
            SELECT configuration->>'familyGroupRef' FROM quotes WHERE id=:id
            """, Map.of("id", order.quote()), (rs, n) -> rs.getString(1)).get(0);
        if (groupRef == null) return;
        Group group = jdbc.query("""
            SELECT id,(characteristics->>'familySharedDataGb')::integer
            FROM product_offerings WHERE offering_ref=:ref AND id IN
              (SELECT offering_id FROM catalog_revision_offerings WHERE catalog_revision=:catalog)
            """, Map.of("ref", groupRef, "catalog", order.catalog()), (rs, n) ->
                new Group((UUID) rs.getObject(1), rs.getInt(2)))
                .stream().findFirst().orElseThrow(() -> new IllegalStateException("missing family offering"));
        UUID groupId = UUID.randomUUID();
        jdbc.update("""
            INSERT INTO subscription_groups(id,customer_id,billing_account_id,source_quote_id,
                group_offering_id,catalog_revision,shared_allowance_gb,status)
            VALUES (:id,:customer,:account,:quote,:offering,:catalog,:allowance,'ACTIVE')
            """, new MapSqlParameterSource().addValue("id", groupId)
                .addValue("customer", order.customer()).addValue("account", order.account())
                .addValue("quote", order.quote()).addValue("offering", group.offering())
                .addValue("catalog", order.catalog()).addValue("allowance", group.allowance()));
        for (Map.Entry<String,UUID> entry : parents.entrySet()) {
            String role = jdbc.queryForObject("""
                SELECT o.characteristics->>'familyMemberRole' FROM product_order_items i
                JOIN product_offerings o ON o.id=i.offering_id
                WHERE i.order_id=:order AND i.line_key=:line AND i.role='BASE_PLAN'
                """, Map.of("order", order.id(), "line", entry.getKey()), String.class);
            jdbc.update("""
                INSERT INTO subscription_group_members(group_id,subscription_id,customer_id,
                    billing_account_id,member_role)
                VALUES (:group,:subscription,:customer,:account,:role)
                """, Map.of("group", groupId, "subscription", entry.getValue(),
                    "customer", order.customer(), "account", order.account(), "role", role));
        }
    }

    private void fail(Order order, Task task, FulfillmentExecutor.Claim claim,
            String reason, String orderStatus, String outcome) {
        jdbc.update("""
            UPDATE fulfillment_attempts SET outcome=:outcome,ended_at=CURRENT_TIMESTAMP,reason_code=:reason
            WHERE id=:id AND claim_token=:token AND outcome='RUNNING'
            """, Map.of("outcome", outcome, "reason", reason,
                    "id", claim.attemptId(), "token", claim.claimToken()));
        jdbc.update("""
            UPDATE fulfillment_tasks SET state=:state,version=version+1,claim_token=NULL,
                lease_until=NULL,result_code=:reason WHERE id=:id AND state='RUNNING'
            """, Map.of("state", "HELD".equals(orderStatus) ? "BLOCKED" : "FAILED",
                    "reason", reason, "id", claim.taskId()));
        jdbc.update("""
            INSERT INTO order_fallout_events(id,order_id,task_id,attempt_id,reason_code,evidence_ref)
            VALUES (:id,:order,:task,:attempt,:reason,:evidence)
            """, Map.of("id", UUID.randomUUID(), "order", order.id(), "task", claim.taskId(),
                    "attempt", claim.attemptId(), "reason", reason,
                    "evidence", "EVD-" + UUID.randomUUID()));
        stopOrder(order, orderStatus, reason);
    }

    private void stopOrder(Order order, String status, String reason) {
        jdbc.update("""
            UPDATE fulfillment_tasks SET state='SKIPPED',version=version+1,result_code=:reason
            WHERE order_id=:order AND state='PENDING'
            """, Map.of("order", order.id(), "reason", reason));
        List<UUID> resources = jdbc.query("""
            SELECT resource_id FROM resource_reservations WHERE order_id=:id AND state='HELD'
            ORDER BY resource_id FOR UPDATE
            """, Map.of("id", order.id()), (rs, n) -> (UUID) rs.getObject(1));
        if (!resources.isEmpty()) {
            jdbc.update("""
                UPDATE resource_reservations SET state=:endState,ended_at=CURRENT_TIMESTAMP,
                    version=version+1 WHERE order_id=:id AND state='HELD'
                """, Map.of("id", order.id(), "endState",
                    "RESERVATION_EXPIRED".equals(reason) ? "EXPIRED" : "RELEASED"));
            jdbc.update("""
                UPDATE resource_inventory SET status='AVAILABLE',version=version+1
                WHERE id IN (:ids) AND status='RESERVED'
                """, Map.of("ids", resources));
        }
        jdbc.update("""
            UPDATE synthetic_billing_profiles SET status='FAILED'
            WHERE order_id=:id AND status='STAGED'
            """, Map.of("id", order.id()));
        jdbc.update("""
            UPDATE service_inventory SET state='FAILED'
            WHERE order_id=:id AND state='STAGED'
            """, Map.of("id", order.id()));
        jdbc.update("UPDATE product_order_items SET status=:status WHERE order_id=:id",
                Map.of("status", status, "id", order.id()));
        jdbc.update("UPDATE product_orders SET status=:status,version=version+1 WHERE id=:id",
                Map.of("status", status, "id", order.id()));
        history(order.id(), "IN_PROGRESS", status, reason);
        audit(order, "ORDER_FULFILL", status);
    }

    private void history(UUID order, String prior, String next, String reason) {
        jdbc.update("""
            INSERT INTO order_status_history(id,order_id,sequence,old_status,new_status,reason_code)
            SELECT :id,:order,coalesce(max(sequence),0)+1,:prior,:next,:reason
            FROM order_status_history WHERE order_id=:order
            """, Map.of("id", UUID.randomUUID(), "order", order,
                    "prior", prior, "next", next, "reason", reason));
    }

    private void audit(Order order, String operation, String outcome) {
        jdbc.update("""
            INSERT INTO audit_events(id,correlation_id,actor_ref,operation,outcome)
            VALUES (:id,:trace,:actor,:operation,:outcome)
            """, Map.of("id", UUID.randomUUID(), "trace", "fulfillment:" + order.id(),
                    "actor", order.owner(), "operation", operation, "outcome", outcome));
    }

    private record Order(UUID id, UUID quote, UUID customer, UUID account, String owner,
            String catalog, String status) {}
    private record Task(String type, String line, String state, UUID token, long version,
            Instant lease) {}
    private record Expired(UUID id, int count) {}
    private record Item(UUID id, String line, String role, UUID offering) {}
    private record Group(UUID offering, int allowance) {}
}
