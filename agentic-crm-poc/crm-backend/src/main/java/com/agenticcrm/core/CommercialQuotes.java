package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;
import static com.agenticcrm.core.CrmRequests.invalidRequest;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
class CommercialQuotes {
    private final CommercialPricing pricing;
    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper json;

    CommercialQuotes(CommercialPricing pricing, NamedParameterJdbcTemplate jdbc, ObjectMapper json) {
        this.pricing = pricing;
        this.jdbc = jdbc;
        this.json = json;
    }

    @Transactional
    public Quote create(JsonNode body, String owner) {
        CatalogInput.Request request = CatalogInput.parse(body, Set.of("needsVersion"));
        JsonNode rawVersion = body.get("needsVersion");
        Integer needsVersion = null;
        if (rawVersion != null && !rawVersion.isNull()) {
            if (!rawVersion.isInt() || rawVersion.intValue() < 1) {
                throw invalidRequest("needsVersion", "Supply a positive needs version.");
            }
            needsVersion = rawVersion.intValue();
        }
        CommercialPricing.Priced priced = pricing.preview(request);
        CommercialPricing.Price price = priced.price();
        UUID id = UUID.randomUUID();
        Instant now = Instant.now().truncatedTo(ChronoUnit.MICROS);
        Instant expires = now.plus(15, ChronoUnit.MINUTES);
        String ref = jdbc.query("""
                INSERT INTO quotes (id,owner_ref,customer_id,account_id,catalog_revision,needs_version,
                    configuration_digest,configuration,price,recurring_period,recurring_total,
                    one_time_total,first_period_total,created_at,expires_at)
                VALUES (:id,:owner,:customer,:account,:catalog,:needsVersion,:digest,
                    CAST(:configuration AS jsonb),CAST(:price AS jsonb),:period,:recurring,
                    :oneTime,:firstPeriod,:created,:expires)
                RETURNING quote_ref
                """, new MapSqlParameterSource().addValue("id", id).addValue("owner", owner)
                    .addValue("customer", request.customerId()).addValue("account", request.accountId())
                    .addValue("catalog", request.catalogRevision()).addValue("needsVersion", needsVersion)
                    .addValue("digest", price.configurationDigest())
                    .addValue("configuration", body.get("configuration").toString())
                    .addValue("price", json.writeValueAsString(price)).addValue("period", price.recurringPeriod())
                    .addValue("recurring", new BigDecimal(price.recurringTotal()))
                    .addValue("oneTime", new BigDecimal(price.oneTimeTotal()))
                    .addValue("firstPeriod", new BigDecimal(price.firstPeriodTotal()))
                    .addValue("created", java.sql.Timestamp.from(now))
                    .addValue("expires", java.sql.Timestamp.from(expires)),
                (row, index) -> row.getString(1)).get(0);
        for (CommercialPricing.PricedItem item : priced.items()) {
            UUID itemId = UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO quote_items (id,quote_id,line_key,component_key,role,offering_id,quantity)
                    VALUES (:id,:quote,:line,:component,:role,:offering,:quantity)
                    """, Map.of("id", itemId, "quote", id, "line", item.lineKey(),
                    "component", item.componentKey(), "role", item.role(),
                    "offering", item.offeringId(), "quantity", item.quantity()));
            for (CommercialPricing.Component component : item.components()) {
                jdbc.update("""
                        INSERT INTO quote_price_components (id,quote_item_id,charge_code,kind,
                            net_amount,tax_amount,gross_amount,period)
                        VALUES (:id,:item,:code,:kind,:net,:tax,:gross,:period)
                        """, new MapSqlParameterSource().addValue("id", UUID.randomUUID())
                        .addValue("item", itemId).addValue("code", component.chargeCode())
                        .addValue("kind", component.kind()).addValue("net", new BigDecimal(component.netAmount()))
                        .addValue("tax", new BigDecimal(component.taxAmount()))
                        .addValue("gross", new BigDecimal(component.grossAmount()))
                        .addValue("period", component.period()));
            }
        }
        return new Quote(id, ref, 1, request.customerId(), request.accountId(), "OPEN",
                body.get("configuration"), json.valueToTree(price), request.catalogRevision(),
                price.configurationDigest(), expires, needsVersion);
    }

    @Transactional(readOnly = true)
    public Quote get(UUID id, String owner) {
        return jdbc.query("""
                SELECT id,quote_ref,version,customer_id,account_id,status,configuration::text,
                    price::text,catalog_revision,configuration_digest,expires_at,needs_version
                FROM quotes WHERE id=:id AND owner_ref=:owner
                """, Map.of("id", id, "owner", owner), (row, index) -> quote(row))
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND,
                    "RESOURCE_NOT_FOUND", "Quote not found for this session."));
    }

    private Quote quote(ResultSet row) throws SQLException {
        Instant expires = row.getTimestamp("expires_at").toInstant();
        String status = row.getString("status");
        if ("OPEN".equals(status) && !expires.isAfter(Instant.now())) status = "EXPIRED";
        Integer needsVersion = row.getObject("needs_version", Integer.class);
        return new Quote(row.getObject("id", UUID.class), row.getString("quote_ref"), row.getInt("version"),
                row.getObject("customer_id", UUID.class), row.getObject("account_id", UUID.class), status,
                json.readTree(row.getString("configuration")), json.readTree(row.getString("price")),
                row.getString("catalog_revision"), row.getString("configuration_digest"), expires, needsVersion);
    }

    record Quote(UUID id, String quoteRef, int version, UUID customerId, UUID accountId, String status,
            JsonNode configuration, JsonNode price, String catalogRevision, String configurationDigest,
            Instant expiresAt, Integer needsVersion) {}
}
