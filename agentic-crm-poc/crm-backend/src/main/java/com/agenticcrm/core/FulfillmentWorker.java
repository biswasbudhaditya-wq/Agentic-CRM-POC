package com.agenticcrm.core;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Single local poller. Enable only after V009_1 is installed on the target database. */
@Component
@ConditionalOnProperty(name = "crm.fulfillment.enabled", havingValue = "true")
class FulfillmentWorker {
    private static final Logger log = LoggerFactory.getLogger(FulfillmentWorker.class);
    private final NamedParameterJdbcTemplate jdbc;
    private final FulfillmentExecutor executor;
    private final FulfillmentFlow flow;

    FulfillmentWorker(NamedParameterJdbcTemplate jdbc, FulfillmentExecutor executor,
            FulfillmentFlow flow) {
        this.jdbc = jdbc;
        this.executor = executor;
        this.flow = flow;
    }

    @Scheduled(fixedDelayString = "${crm.fulfillment.poll-ms:1000}", initialDelay = 1000)
    void poll() {
        Boolean ready = jdbc.queryForObject("""
            SELECT CASE WHEN to_regclass('public.service_inventory') IS NULL THEN false
              ELSE has_table_privilege('agentic_crm_app','public.service_inventory','INSERT') END
            """, Map.of(), Boolean.class);
        if (!Boolean.TRUE.equals(ready)) return;
        List<Work> orders = jdbc.query("""
            SELECT id,owner_ref FROM product_orders WHERE status IN ('ACKNOWLEDGED','IN_PROGRESS')
            ORDER BY submitted_at,id LIMIT 20
            """, Map.of(), (rs, n) -> new Work((UUID) rs.getObject(1), rs.getString(2)));
        for (Work order : orders) {
            try {
                flow.reconcile(order.id());
                // Bound one poll to one task per order. Later polls advance dependencies.
                FulfillmentExecutor.Claim claim = executor.claim(order.id(), order.owner());
                if ("CLAIMED".equals(claim.state())) flow.execute(claim);
            } catch (RuntimeException error) {
                // A failed local transaction leaves its claim durable for bounded lease recovery.
                log.warn("Fulfilment poll failed for order {}; lease recovery will retry",
                        order.id(), error);
            }
        }
    }

    private record Work(UUID id, String owner) {}
}
