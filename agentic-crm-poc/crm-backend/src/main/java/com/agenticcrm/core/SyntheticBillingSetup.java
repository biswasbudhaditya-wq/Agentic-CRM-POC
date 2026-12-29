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
class SyntheticBillingSetup {
    private final NamedParameterJdbcTemplate jdbc;
    SyntheticBillingSetup(NamedParameterJdbcTemplate jdbc) { this.jdbc=jdbc; }

    @Transactional(propagation = Propagation.MANDATORY)
    public String stage(FulfillmentOrder order, String line) {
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

    @Transactional(propagation = Propagation.MANDATORY)
    public boolean isStaged(UUID order,String line) {
        Boolean staged = jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM synthetic_billing_profiles
              WHERE order_id=:order AND line_key=:line AND status='STAGED')
            """, Map.of("order", order, "line", line), Boolean.class);
        return Boolean.TRUE.equals(staged);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void activate(UUID order,String line,UUID subscription,Instant activation) {
        var args=new MapSqlParameterSource().addValue("order",order).addValue("line",line)
            .addValue("subscription",subscription).addValue("at",Timestamp.from(activation));
            jdbc.update("""
                UPDATE synthetic_billing_profiles SET status='ACTIVE',subscription_id=:subscription,
                    activated_at=:at WHERE order_id=:order AND line_key=:line AND status='STAGED'
                """, args);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void fail(UUID orderId) {
        jdbc.update("""
            UPDATE synthetic_billing_profiles SET status='FAILED'
            WHERE order_id=:id AND status='STAGED'
            """, Map.of("id", orderId));
    }
}
