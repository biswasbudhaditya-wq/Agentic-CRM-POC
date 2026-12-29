package com.agenticcrm.core;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Internal fulfilment operations; caller holds the order lock and owns the atomic transaction. */
@Service
class SyntheticServiceSetup {
    private final NamedParameterJdbcTemplate jdbc;
    private final SyntheticBillingSetup billing;
    SyntheticServiceSetup(NamedParameterJdbcTemplate jdbc,SyntheticBillingSetup billing) { this.jdbc=jdbc; this.billing=billing; }

    @Transactional(propagation = Propagation.MANDATORY)
    public String stage(FulfillmentOrder order, String line) {
        if (!billing.isStaged(order.id(), line)) return "BILLING_PROFILE_REJECTED";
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

    @Transactional(propagation = Propagation.MANDATORY)
    public boolean isStaged(UUID order,String line) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM service_inventory WHERE order_id=:order AND line_key=:line AND state='STAGED')
            """,Map.of("order",order,"line",line),Boolean.class));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void activate(UUID order,String line,UUID subscription,Instant activation) {
        var args=new MapSqlParameterSource().addValue("order",order).addValue("line",line)
            .addValue("subscription",subscription).addValue("at",Timestamp.from(activation));
            jdbc.update("""
                UPDATE service_inventory SET state='ACTIVE',subscription_id=:subscription,
                    active_from=:at WHERE order_id=:order AND line_key=:line AND state='STAGED'
                """, args);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void fail(UUID orderId) {
        jdbc.update("""
            UPDATE service_inventory SET state='FAILED'
            WHERE order_id=:id AND state='STAGED'
            """, Map.of("id", orderId));
    }
}
