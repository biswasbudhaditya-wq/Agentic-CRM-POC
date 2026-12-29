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
class ProductInventoryActivation {
    private final NamedParameterJdbcTemplate jdbc;
    ProductInventoryActivation(NamedParameterJdbcTemplate jdbc) { this.jdbc=jdbc; }

    @Transactional(propagation = Propagation.MANDATORY)
    public Map<String,UUID> activate(FulfillmentOrder order,Instant activation) {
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
        return parents;
    }

    private void activateGroup(FulfillmentOrder order, Map<String,UUID> parents) {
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

    private record Item(UUID id, String line, String role, UUID offering) {}
    private record Group(UUID offering, int allowance) {}
}
