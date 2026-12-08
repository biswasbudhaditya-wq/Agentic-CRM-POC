package com.agenticcrm.core;

import static com.agenticcrm.core.BillingQueries.amount;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

final class BillingEvidence {
    private static final int USAGE_LIMIT = 20;
    private final NamedParameterJdbcTemplate jdbc;

    BillingEvidence(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Usage usage(BillingQueries.FollowUp scope) {
        var change = scope.change();
        return new Usage(usageForLine(scope.account(), scope.current(), change.currentLineId(), change.currentAmount()),
                usageForLine(scope.account(), scope.previous(), change.previousLineId(), change.previousAmount()));
    }

    private List<UsageEvent> usageForLine(UUID account, BillingQueries.Invoice invoice, UUID line, String lineAmount) {
        if (line == null) {
            return List.of();
        }
        var events = jdbc.query("""
                SELECT id, invoice_line_id, occurred_on, usage_type, billed_amount FROM billing_usage_events
                WHERE billing_account_id = :account AND invoice_line_id = :line
                ORDER BY occurred_on, id LIMIT :limit
                """, Map.of("account", account, "line", line, "limit", USAGE_LIMIT + 1), (row, index) -> new UsageEvent(
                row.getObject("id", UUID.class), row.getObject("invoice_line_id", UUID.class),
                row.getObject("occurred_on", LocalDate.class), row.getString("usage_type"), amount(row.getBigDecimal("billed_amount"))));
        if (events.size() > USAGE_LIMIT) {
            throw CrmRequests.failure(HttpStatus.UNPROCESSABLE_CONTENT, "BILLING_EVIDENCE_LIMIT", "The complete billing evidence exceeds the response limit.");
        }
        BigDecimal total = events.stream().map(event -> new BigDecimal(event.billedAmount)).reduce(BigDecimal.ZERO, BigDecimal::add);
        if (events.isEmpty() || events.stream().anyMatch(event -> event.occurredOn.isBefore(invoice.periodStart())
                || !event.occurredOn.isBefore(invoice.periodEndExclusive())) || !amount(total).equals(lineAmount)) {
            throw evidenceUnavailable();
        }
        return events;
    }

    Discount discount(BillingQueries.FollowUp scope) {
        var change = scope.change();
        if (change.previousLineId() == null || change.currentLineId() != null) {
            throw evidenceUnavailable();
        }
        var credit = jdbc.query("""
                SELECT id, invoice_line_id, credit_amount, valid_from, valid_until_exclusive FROM billing_discount_applications
                WHERE billing_account_id = :account AND invoice_line_id = :line
                """, Map.of("account", scope.account(), "line", change.previousLineId()), (row, index) -> new DiscountApplication(
                row.getObject("id", UUID.class), row.getObject("invoice_line_id", UUID.class), amount(row.getBigDecimal("credit_amount")),
                row.getObject("valid_from", LocalDate.class), row.getObject("valid_until_exclusive", LocalDate.class)))
                .stream().findFirst().orElseThrow(BillingEvidence::evidenceUnavailable);
        if (!credit.creditAmount.equals(change.previousAmount()) || credit.validFrom.isAfter(scope.previous().periodStart())
                || !credit.validUntilExclusive.equals(scope.current().periodStart())) {
            throw evidenceUnavailable();
        }
        return new Discount(credit);
    }

    Subscriptions subscriptions(BillingQueries.FollowUp scope) {
        var change = scope.change();
        if (change.previousLineId() == null || change.currentLineId() == null) {
            throw evidenceUnavailable();
        }
        var plans = jdbc.query("""
                SELECT id, invoice_id, plan_ref, monthly_amount, effective_from, order_change_id
                FROM billing_subscription_snapshots WHERE billing_account_id = :account AND component_id = :component
                    AND invoice_id IN (:previous, :current)
                """, Map.of("account", scope.account(), "component", change.componentId(),
                "previous", scope.previous().id(), "current", scope.current().id()), (row, index) -> new SubscriptionSnapshot(
                row.getObject("id", UUID.class), row.getObject("invoice_id", UUID.class), row.getString("plan_ref"),
                amount(row.getBigDecimal("monthly_amount")), row.getObject("effective_from", LocalDate.class),
                row.getObject("order_change_id", UUID.class)));
        var previous = plans.stream().filter(plan -> plan.invoiceId.equals(scope.previous().id())).findFirst()
                .orElseThrow(BillingEvidence::evidenceUnavailable);
        var current = plans.stream().filter(plan -> plan.invoiceId.equals(scope.current().id())).findFirst()
                .orElseThrow(BillingEvidence::evidenceUnavailable);
        if (!previous.monthlyAmount.equals(change.previousAmount()) || !current.monthlyAmount.equals(change.currentAmount())
                || previous.effectiveFrom.isAfter(scope.previous().periodStart()) || !current.effectiveFrom.equals(scope.current().periodStart())) {
            throw evidenceUnavailable();
        }
        return new Subscriptions(current, previous);
    }

    OrderChange order(BillingQueries.FollowUp scope, UUID orderId) {
        // Verify the requested order link before validating or returning any evidence for it.
        var order = jdbc.query("""
                SELECT orders.id, orders.status, orders.completed_on, orders.effective_on,
                       orders.from_monthly_amount, orders.to_monthly_amount
                FROM billing_subscription_snapshots snapshot JOIN billing_order_changes orders
                    ON orders.id = snapshot.order_change_id AND orders.billing_account_id = snapshot.billing_account_id
                       AND orders.component_id = snapshot.component_id
                WHERE snapshot.billing_account_id = :account AND snapshot.component_id = :component
                    AND snapshot.invoice_id = :invoice AND orders.id = :order
                """, Map.of("account", scope.account(), "component", scope.change().componentId(),
                "invoice", scope.current().id(), "order", orderId), (row, index) -> new OrderChange(row.getObject("id", UUID.class),
                row.getString("status"), row.getObject("completed_on", LocalDate.class), row.getObject("effective_on", LocalDate.class),
                amount(row.getBigDecimal("from_monthly_amount")), amount(row.getBigDecimal("to_monthly_amount"))))
                .stream().findFirst().orElseThrow(BillingQueries::scopeNotFound);
        subscriptions(scope);
        if (!order.effectiveOn.equals(scope.current().periodStart()) || !order.fromMonthlyAmount.equals(scope.change().previousAmount())
                || !order.toMonthlyAmount.equals(scope.change().currentAmount())) {
            throw evidenceUnavailable();
        }
        return order;
    }

    private static CrmRequests.RequestFailure evidenceUnavailable() {
        return CrmRequests.failure(HttpStatus.NOT_FOUND, "BILLING_EVIDENCE_UNAVAILABLE", "Complete matching evidence is unavailable.");
    }

    record Usage(List<UsageEvent> current, List<UsageEvent> previous) {}
    record UsageEvent(UUID id, UUID invoiceLineId, LocalDate occurredOn, String usageType, String billedAmount) {}
    record Discount(DiscountApplication previous) {}
    record DiscountApplication(UUID id, UUID invoiceLineId, String creditAmount, LocalDate validFrom, LocalDate validUntilExclusive) {}
    record Subscriptions(SubscriptionSnapshot current, SubscriptionSnapshot previous) {}
    record SubscriptionSnapshot(UUID id, UUID invoiceId, String planRef, String monthlyAmount, LocalDate effectiveFrom, UUID orderChangeId) {}
    record OrderChange(UUID id, String status, LocalDate completedOn, LocalDate effectiveOn, String fromMonthlyAmount, String toMonthlyAmount) {}
}
