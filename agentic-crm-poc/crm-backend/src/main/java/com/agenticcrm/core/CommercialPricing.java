package com.agenticcrm.core;

import static com.agenticcrm.core.CrmRequests.failure;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class CommercialPricing {
    private final CatalogService catalog;
    private final NamedParameterJdbcTemplate jdbc;

    CommercialPricing(CatalogService catalog, NamedParameterJdbcTemplate jdbc) {
        this.catalog = catalog;
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public Priced preview(CatalogInput.Request request) {
        CatalogService.Qualification qualification = catalog.validate(request);
        if (!qualification.eligible()) {
            throw failure(HttpStatus.UNPROCESSABLE_ENTITY, "QUALIFICATION_FAILED",
                    "The configuration is not eligible for a quote.");
        }
        String accountType = jdbc.query("""
                SELECT b.account_type FROM billing_accounts b
                WHERE b.id=:account AND b.customer_id=:customer
                """, Map.of("account", request.accountId(), "customer", request.customerId()),
                (row, index) -> row.getString(1)).stream().findFirst().orElseThrow(() ->
                failure(HttpStatus.NOT_FOUND, "ACCOUNT_NOT_FOUND", "The account was not found for this customer."));
        String period = "POSTPAID".equals(accountType) ? "MONTH" : "30_DAYS";
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        List<PricedItem> items = new ArrayList<>();
        for (CatalogInput.Line line : request.lines()) {
            add(items, line.lineKey(), "PARENT", "SUBSCRIPTION", line.parentOfferingId(), 1,
                    accountType, today, request.catalogRevision());
            add(items, line.lineKey(), "BASE", "BASE_PLAN", line.baseOfferingId(), 1,
                    accountType, today, request.catalogRevision());
            for (CatalogInput.Addon addon : line.addons()) {
                CatalogService.Offering definition = catalog.detail(addon.offeringId(), request.catalogRevision());
                add(items, line.lineKey(), "ADDON-" + definition.offeringRef(), "ADDON", addon.offeringId(),
                        addon.quantity(), accountType, today, request.catalogRevision());
            }
        }
        List<Component> components = items.stream().flatMap(item -> item.components().stream()).toList();
        BigDecimal recurring = components.stream().filter(item -> "RECURRING".equals(item.kind()))
                .map(item -> new BigDecimal(item.grossAmount())).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal oneTime = components.stream().filter(item -> "ONE_TIME".equals(item.kind()))
                .map(item -> new BigDecimal(item.grossAmount())).reduce(BigDecimal.ZERO, BigDecimal::add);
        Price price = new Price("INR", period, money(recurring), money(oneTime), money(recurring.add(oneTime)),
                request.catalogRevision(), qualification.configurationDigest(), components);
        return new Priced(price, List.copyOf(items));
    }

    private void add(List<PricedItem> items, String lineKey, String componentKey, String role, UUID offeringId,
            int quantity, String accountType, LocalDate today, String revision) {
        CatalogService.Offering offering = catalog.detail(offeringId, revision);
        List<Component> components = new ArrayList<>();
        for (CatalogService.Charge charge : offering.charges()) {
            if (!accountType.equals(charge.applicableConnectionType())
                    || charge.validFrom().isAfter(today) || charge.validTo() != null && !charge.validTo().isAfter(today)) {
                continue;
            }
            BigDecimal net = new BigDecimal(charge.netAmount()).multiply(BigDecimal.valueOf(quantity));
            BigDecimal tax = net.multiply(BigDecimal.valueOf(charge.taxRateBps()))
                    .divide(BigDecimal.valueOf(10000), 2, RoundingMode.HALF_UP);
            if (net.signum() == 0) continue;
            components.add(new Component(lineKey, componentKey, charge.chargeCode(), charge.kind(),
                    money(net), money(tax), money(net.add(tax)), charge.period()));
        }
        items.add(new PricedItem(lineKey, componentKey, role, offeringId, quantity, List.copyOf(components)));
    }

    private static String money(BigDecimal amount) { return amount.setScale(2, RoundingMode.UNNECESSARY).toPlainString(); }

    record Price(String currency, String recurringPeriod, String recurringTotal, String oneTimeTotal,
            String firstPeriodTotal, String catalogRevision, String configurationDigest, List<Component> components) {}
    record Component(String lineKey, String componentKey, String chargeCode, String kind, String netAmount,
            String taxAmount, String grossAmount, String period) {}
    record PricedItem(String lineKey, String componentKey, String role, UUID offeringId, int quantity,
            List<Component> components) {}
    record Priced(Price price, List<PricedItem> items) {}
}
