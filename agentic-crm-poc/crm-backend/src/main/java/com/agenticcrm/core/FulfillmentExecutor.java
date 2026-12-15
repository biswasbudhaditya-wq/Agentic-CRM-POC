package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Claim/complete transaction boundary. No scheduler or business effects are enabled in tasks 1-3. */
@Service
class FulfillmentExecutor {
    private final NamedParameterJdbcTemplate jdbc;

    FulfillmentExecutor(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Transactional
    public Claim claim(UUID orderId, String owner) {
        Order order = jdbc.query("""
            SELECT status,version,graph_sealed FROM product_orders
            WHERE id=:id AND owner_ref=:owner FOR UPDATE
            """, Map.of("id", orderId, "owner", owner), (rs, n) ->
                new Order(rs.getString(1), rs.getLong(2), rs.getBoolean(3)))
                .stream().findFirst().orElseThrow(() ->
                    failure(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "Order not found in this session."));
        if (!order.sealed() || !"ACKNOWLEDGED".equals(order.status())
                && !"IN_PROGRESS".equals(order.status())) {
            throw failure(HttpStatus.CONFLICT, "ORDER_NOT_EXECUTABLE", "Order is not executable.");
        }
        Task task = jdbc.query("""
            SELECT t.id,t.task_key,t.task_type,t.line_key FROM fulfillment_tasks t
            WHERE t.order_id=:order AND t.state='PENDING' AND t.attempt_count<3
              AND NOT EXISTS (SELECT 1 FROM fulfillment_task_dependencies d
                  JOIN fulfillment_tasks predecessor ON predecessor.id=d.prerequisite_id
                  WHERE d.task_id=t.id AND predecessor.state<>'SUCCEEDED')
            ORDER BY t.task_key,t.id LIMIT 1 FOR UPDATE OF t SKIP LOCKED
            """, Map.of("order", orderId), (rs, n) -> new Task(
                    (UUID) rs.getObject(1), rs.getString(2), rs.getString(3), rs.getString(4)))
                .stream().findFirst().orElse(null);
        if (task == null) return new Claim("NO_ELIGIBLE_TASK", null, null, null,
                null, null, null, null, 0, 0);

        UUID token = UUID.randomUUID();
        UUID attemptId = UUID.randomUUID();
        ClaimVersion version = jdbc.query("""
            UPDATE fulfillment_tasks SET state='RUNNING',version=version+1,
                claim_token=:token,lease_until=CURRENT_TIMESTAMP + interval '30 seconds',
                attempt_count=attempt_count+1
            WHERE id=:id AND state='PENDING' AND attempt_count<3
            RETURNING version,attempt_count,lease_until
            """, Map.of("id", task.id(), "token", token), (rs, n) -> new ClaimVersion(
                    rs.getLong(1), rs.getInt(2), rs.getTimestamp(3).toInstant()))
                .stream().findFirst().orElseThrow(() ->
                    failure(HttpStatus.CONFLICT, "STALE_TASK", "The task was claimed elsewhere."));
        jdbc.update("""
            INSERT INTO fulfillment_attempts(id,order_id,task_id,attempt_no,claim_token,outcome)
            VALUES (:id,:order,:task,:number,:token,'RUNNING')
            """, new MapSqlParameterSource().addValue("id", attemptId).addValue("order", orderId)
                    .addValue("task", task.id()).addValue("number", version.attemptNo())
                    .addValue("token", token));
        if ("ACKNOWLEDGED".equals(order.status())) {
            jdbc.update("""
                UPDATE product_orders SET status='IN_PROGRESS',version=version+1 WHERE id=:id
                """, Map.of("id", orderId));
            jdbc.update("""
                INSERT INTO order_status_history(id,order_id,sequence,old_status,new_status,reason_code)
                SELECT :id,:order,coalesce(max(sequence),0)+1,'ACKNOWLEDGED','IN_PROGRESS','TASK_CLAIMED'
                FROM order_status_history WHERE order_id=:order
                """, Map.of("id", UUID.randomUUID(), "order", orderId));
        } else {
            jdbc.update("UPDATE product_orders SET version=version+1 WHERE id=:id",
                    Map.of("id", orderId));
        }
        return new Claim("CLAIMED", orderId, task.id(), attemptId, token,
                task.taskKey(), task.taskType(), task.lineKey(), version.version(),
                version.attemptNo(), version.leaseUntil());
    }

    /** The future local effect must use the same JDBC transaction and have no external side effect. */
    @Transactional
    public boolean completeSuccess(UUID taskId, UUID token, long expectedVersion, Runnable localEffect) {
        UUID orderId = jdbc.query("SELECT order_id FROM fulfillment_tasks WHERE id=:id",
                Map.of("id", taskId), (rs, n) -> (UUID) rs.getObject(1))
                .stream().findFirst().orElse(null);
        if (orderId == null) return false;
        jdbc.query("SELECT id FROM product_orders WHERE id=:id AND status='IN_PROGRESS' FOR UPDATE",
                Map.of("id", orderId), (rs, n) -> (UUID) rs.getObject(1)).stream()
                .findFirst().orElseThrow(() -> failure(HttpStatus.CONFLICT,
                    "STALE_ORDER", "Order is not in progress."));
        Running running = jdbc.query("""
            SELECT claim_token,version,lease_until FROM fulfillment_tasks WHERE id=:id FOR UPDATE
            """, Map.of("id", taskId), (rs, n) ->
                new Running((UUID) rs.getObject(1), rs.getLong(2), rs.getTimestamp(3) == null
                    ? null : rs.getTimestamp(3).toInstant()))
                .stream().findFirst().orElse(null);
        if (running == null || !token.equals(running.token()) || running.version()!=expectedVersion ||
                running.leaseUntil()==null || !running.leaseUntil().isAfter(Instant.now())) return false;
        localEffect.run();
        int attempts = jdbc.update("""
            UPDATE fulfillment_attempts SET outcome='SUCCEEDED',ended_at=CURRENT_TIMESTAMP
            WHERE task_id=:task AND claim_token=:token AND outcome='RUNNING'
            """, Map.of("task", taskId, "token", token));
        int tasks = jdbc.update("""
            UPDATE fulfillment_tasks SET state='SUCCEEDED',version=version+1,
                claim_token=NULL,lease_until=NULL,result_code='OK'
            WHERE id=:task AND state='RUNNING' AND claim_token=:token AND version=:version
                AND lease_until>CURRENT_TIMESTAMP
            """, new MapSqlParameterSource().addValue("task", taskId).addValue("token", token)
                    .addValue("version", expectedVersion));
        if (attempts != 1 || tasks != 1) {
            throw failure(HttpStatus.CONFLICT, "STALE_CLAIM", "The task claim is no longer current.");
        }
        jdbc.update("UPDATE product_orders SET version=version+1 WHERE id=:id", Map.of("id", orderId));
        return true;
    }

    record Claim(String state, UUID orderId, UUID taskId, UUID attemptId, UUID claimToken,
            String taskKey, String taskType, String lineKey, long taskVersion, int attemptNo,
            Instant leaseUntil) {
        Claim(String state, UUID orderId, UUID taskId, UUID attemptId, UUID claimToken,
                String taskKey, String taskType, String lineKey, long taskVersion, int attemptNo) {
            this(state, orderId, taskId, attemptId, claimToken, taskKey, taskType, lineKey,
                    taskVersion, attemptNo, null);
        }
    }
    private record Order(String status, long version, boolean sealed) {}
    private record Task(UUID id, String taskKey, String taskType, String lineKey) {}
    private record ClaimVersion(long version, int attemptNo, Instant leaseUntil) {}
    private record Running(UUID token, long version, Instant leaseUntil) {}
}
