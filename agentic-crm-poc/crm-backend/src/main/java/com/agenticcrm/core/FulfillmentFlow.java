package com.agenticcrm.core;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** One local, deterministic effect per transaction. No network or model calls. */
@Service
class FulfillmentFlow {
    private final NamedParameterJdbcTemplate jdbc;

    private final ResourceInventory resources;
    private final SyntheticBillingSetup billing;
    private final SyntheticServiceSetup services;
    private final ProductInventoryActivation inventory;

    FulfillmentFlow(NamedParameterJdbcTemplate jdbc,ResourceInventory resources,SyntheticBillingSetup billing,
            SyntheticServiceSetup services,ProductInventoryActivation inventory) {
        this.jdbc=jdbc; this.resources=resources; this.billing=billing; this.services=services; this.inventory=inventory;
    }

    @Transactional
    public void execute(FulfillmentExecutor.Claim claim) {
        FulfillmentOrder order = lockOrder(claim.orderId());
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
        FulfillmentOrder order = lockOrder(orderId);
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

    private FulfillmentOrder lockOrder(UUID id) {
        return jdbc.query("""
            SELECT id,quote_id,customer_id,billing_account_id,owner_ref,catalog_revision,status
            FROM product_orders WHERE id=:id FOR UPDATE
            """, Map.of("id", id), (rs, n) -> new FulfillmentOrder((UUID) rs.getObject(1),
                (UUID) rs.getObject(2), (UUID) rs.getObject(3), (UUID) rs.getObject(4),
                rs.getString(5), rs.getString(6), rs.getString(7)))
                .stream().findFirst().orElse(null);
    }

    private String validate(FulfillmentOrder order) {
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

    private String reserve(FulfillmentOrder order,String line,String type) {
        return resources.reserveForTask(order,line,type);
    }

    private String stageBilling(FulfillmentOrder order,String line) {
        if (!resources.holdsValid(order.id(),line)) return "RESERVATION_EXPIRED";
        return billing.stage(order,line);
    }

    private String stageService(FulfillmentOrder order,String line) {
        if (!resources.holdsValid(order.id(),line)) return "RESERVATION_EXPIRED";
        return services.stage(order,line);
    }

    private String activate(FulfillmentOrder order) {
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
            if (!resources.holdsValid(order.id(), line)) return "RESERVATION_EXPIRED";
            boolean staged=billing.isStaged(order.id(),line) && services.isStaged(order.id(),line);
            if (!staged) return "SERVICE_PROFILE_MISMATCH";
        }
        // Lock held rows in stable resource order before assignment and recheck time under lock.
        List<UUID> holds=resources.lockHoldsForActivation(order.id(),lines.size()*2);
        if (holds == null) return "RESERVATION_EXPIRED";
        Instant activation=Instant.now();
        Map<String,UUID> parents=inventory.activate(order,activation);
        for (var entry:parents.entrySet()) {
            resources.assignLine(order,entry.getKey(),entry.getValue(),activation);
            billing.activate(order.id(),entry.getKey(),entry.getValue(),activation);
            services.activate(order.id(),entry.getKey(),entry.getValue(),activation);
        }
        resources.markAssigned(holds);
        return null;
    }

    private void fail(FulfillmentOrder order, Task task, FulfillmentExecutor.Claim claim,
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

    private void stopOrder(FulfillmentOrder order, String status, String reason) {
        jdbc.update("""
            UPDATE fulfillment_tasks SET state='SKIPPED',version=version+1,result_code=:reason
            WHERE order_id=:order AND state='PENDING'
            """, Map.of("order", order.id(), "reason", reason));
        resources.releaseForFailure(order.id(),reason);
        billing.fail(order.id());
        services.fail(order.id());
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

    private void audit(FulfillmentOrder order, String operation, String outcome) {
        jdbc.update("""
            INSERT INTO audit_events(id,correlation_id,actor_ref,operation,outcome)
            VALUES (:id,:trace,:actor,:operation,:outcome)
            """, Map.of("id", UUID.randomUUID(), "trace", "fulfillment:" + order.id(),
                    "actor", order.owner(), "operation", operation, "outcome", outcome));
    }

    private record Task(String type, String line, String state, UUID token, long version,
            Instant lease) {}
    private record Expired(UUID id, int count) {}
}
