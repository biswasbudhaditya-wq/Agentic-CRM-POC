package com.agenticcrm.core;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

final class BillingQueries {
    private static final int CHANGE_LIMIT = 25;
    private final NamedParameterJdbcTemplate jdbc;

    BillingQueries(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    CustomerQueries.SearchResult search(CustomerSearchInput criteria) {
        return CustomerQueries.search(jdbc, criteria);
    }

    Accounts accounts(UUID customerId) {
        if (!exists("SELECT EXISTS (SELECT 1 FROM customers WHERE id = :customer)", Map.of("customer", customerId))) {
            throw scopeNotFound();
        }
        return new Accounts(jdbc.query("""
                SELECT id, account_ref, status FROM billing_accounts
                WHERE customer_id = :customer AND status = 'ACTIVE' ORDER BY account_ref
                """, Map.of("customer", customerId), (row, index) -> new CustomerQueries.BillingAccount(
                row.getObject("id", UUID.class), row.getString("account_ref"), row.getString("status"))));
    }

    LatestInvoice latestInvoice(Scope scope) {
        requireAccount(scope);
        var invoices = finalized(scope.account, 1);
        if (invoices.isEmpty()) {
            return new LatestInvoice("INR", null);
        }
        var current = invoices.get(0);
        if (!"INR".equals(current.currency) || !current.totalMatches) {
            throw new BillingRequests.BillingFailure(HttpStatus.UNPROCESSABLE_CONTENT, "BILLING_INVOICE_UNAVAILABLE",
                    "A usable finalized billing invoice is unavailable.",
                    "INR".equals(current.currency) ? "INCONSISTENT_TOTALS" : "UNSUPPORTED_CURRENCY");
        }
        return new LatestInvoice(current.currency, current.invoice);
    }

    InvoicePage invoicePage(Scope scope, int limit, LocalDate before) {
        requireAccount(scope);
        if (limit < 1 || limit > 50) {
            throw CrmRequests.invalidRequest("limit", "Supply a limit from 1 to 50.");
        }
        var rows = jdbc.query("""
                SELECT i.id,i.invoice_ref,i.period_start,i.period_end_exclusive,i.currency,i.total_amount,
                       COALESCE((SELECT sum(l.amount) FROM billing_invoice_lines l
                           WHERE l.invoice_id=i.id AND l.billing_account_id=i.billing_account_id),0.00) AS line_total
                FROM billing_invoices i
                WHERE i.billing_account_id=:account AND i.status='FINALIZED' AND i.period_start < :before
                ORDER BY i.period_start DESC LIMIT :limit
                """, Map.of("account", scope.account, "before", before == null ? LocalDate.of(9999, 12, 31) : before,
                    "limit", limit + 1), (row, n) -> {
            BigDecimal total = row.getBigDecimal("total_amount");
            verifiedInvoice(row.getString("currency"), total, row.getBigDecimal("line_total"));
            return new InvoiceSummary(row.getObject("id", UUID.class), scope.customer, scope.account,
                    row.getString("invoice_ref"), row.getObject("period_start", LocalDate.class),
                    row.getObject("period_end_exclusive", LocalDate.class), "FINALIZED", "INR", amount(total));
        });
        boolean more = rows.size() > limit;
        var items = more ? rows.subList(0, limit) : rows;
        return new InvoicePage(items, more ? items.get(items.size() - 1).periodStart.toString() : null);
    }

    InvoiceDetail invoiceDetail(Scope scope, UUID invoiceId) {
        requireAccount(scope);
        var rows = jdbc.query("""
                SELECT id,invoice_ref,period_start,period_end_exclusive,currency,total_amount
                FROM billing_invoices WHERE id=:invoice AND billing_account_id=:account AND status='FINALIZED'
                """, Map.of("invoice", invoiceId, "account", scope.account), (row, n) ->
                new InvoiceSummary(row.getObject("id", UUID.class), scope.customer, scope.account,
                        row.getString("invoice_ref"), row.getObject("period_start", LocalDate.class),
                        row.getObject("period_end_exclusive", LocalDate.class), "FINALIZED",
                        row.getString("currency"), amount(row.getBigDecimal("total_amount"))));
        if (rows.isEmpty()) throw scopeNotFound();
        var invoice = rows.get(0);
        var lines = jdbc.query("""
                SELECT l.id,l.component_id,c.category,c.label,l.amount
                FROM billing_invoice_lines l JOIN billing_charge_components c
                  ON c.id=l.component_id AND c.billing_account_id=l.billing_account_id
                WHERE l.invoice_id=:invoice AND l.billing_account_id=:account
                ORDER BY c.category,c.id
                """, Map.of("invoice", invoiceId, "account", scope.account), (row, n) ->
                new InvoiceLine(row.getObject("id", UUID.class), row.getObject("component_id", UUID.class),
                        row.getString("category"), row.getString("label"), amount(row.getBigDecimal("amount"))));
        BigDecimal sum = lines.stream().map(line -> new BigDecimal(line.amount)).reduce(BigDecimal.ZERO, BigDecimal::add);
        verifiedInvoice(invoice.currency, new BigDecimal(invoice.totalAmount), sum);
        return new InvoiceDetail(invoice.id, invoice.customerId, invoice.accountId, invoice.invoiceRef,
                invoice.periodStart, invoice.periodEndExclusive, invoice.status, invoice.currency,
                invoice.totalAmount, lines);
    }

    private static void verifiedInvoice(String currency, BigDecimal total, BigDecimal lines) {
        if (!"INR".equals(currency) || total.compareTo(lines) != 0) {
            throw new BillingRequests.BillingFailure(HttpStatus.UNPROCESSABLE_CONTENT, "BILLING_INVOICE_UNAVAILABLE",
                    "A usable finalized billing invoice is unavailable.",
                    "INR".equals(currency) ? "INCONSISTENT_TOTALS" : "UNSUPPORTED_CURRENCY");
        }
    }

    Comparison comparison(Scope scope) {
        requireAccount(scope);
        return compare(scope.account, finalized(scope.account, 2));
    }

    ComparisonSnapshot comparisonSnapshot(Scope scope) {
        // Both the comparison and revision are observed in the reader's existing
        // read-only REPEATABLE READ transaction. No audit or business write.
        var comparison = comparison(scope);
        return new ComparisonSnapshot(comparison, revision(scope));
    }

    String revision(Scope scope) {
        requireAccount(scope);
        return jdbc.queryForObject("""
                SELECT COALESCE((SELECT revision FROM billing_evidence_revisions
                    WHERE billing_account_id=:account),0)::text
                """, Map.of("account", scope.account), String.class);
    }

    void requireRevision(Scope scope, String expected) {
        if (expected == null) return; // Legacy callers retain their existing contract.
        if (!expected.matches("(?:0|[1-9][0-9]{0,18})"))
            throw CrmRequests.invalidRequest("X-Billing-Revision", "Supply a valid comparison revision.");
        if (!expected.equals(revision(scope)))
            throw CrmRequests.failure(HttpStatus.CONFLICT, "BILLING_COMPARISON_CHANGED",
                    "Billing evidence changed. Start a fresh comparison.");
    }

    FollowUp followUp(Scope scope, UUID invoice, UUID component, String category) {
        requireAccount(scope);
        if (!exists("""
                SELECT EXISTS (SELECT 1 FROM billing_invoices WHERE id = :invoice AND billing_account_id = :account)
                """, Map.of("invoice", invoice, "account", scope.account))) {
            throw scopeNotFound();
        }
        if (!exists("""
                SELECT EXISTS (SELECT 1 FROM billing_charge_components
                    WHERE id = :component AND billing_account_id = :account AND category = :category)
                """, Map.of("component", component, "account", scope.account, "category", category))) {
            throw scopeNotFound();
        }
        var invoices = finalized(scope.account, 2);
        if (invoices.isEmpty() || !invoices.get(0).invoice.id.equals(invoice)) {
            throw CrmRequests.failure(HttpStatus.CONFLICT, "BILLING_COMPARISON_CHANGED", "The current billing comparison has changed.");
        }
        Comparison comparison = compare(scope.account, invoices);
        Change change = comparison.changes.stream().filter(item -> item.componentId.equals(component)).findFirst()
                .orElseThrow(BillingQueries::scopeNotFound);
        return new FollowUp(scope.account, comparison.previous, comparison.current, change);
    }

    private void requireAccount(Scope scope) {
        if (!exists("""
                SELECT EXISTS (SELECT 1 FROM billing_accounts
                    WHERE id = :account AND customer_id = :customer AND status = 'ACTIVE')
                """, Map.of("account", scope.account, "customer", scope.customer))) {
            throw scopeNotFound();
        }
    }

    private boolean exists(String statement, Map<String, ?> parameters) {
        return Boolean.TRUE.equals(jdbc.queryForObject(statement, parameters, Boolean.class));
    }

    private List<StoredInvoice> finalized(UUID account, int limit) {
        return jdbc.query("""
                SELECT recent.*, COALESCE((SELECT sum(line.amount) FROM billing_invoice_lines line
                    WHERE line.invoice_id = recent.id AND line.billing_account_id = recent.billing_account_id), 0.00) AS line_total
                FROM (SELECT id, billing_account_id, invoice_ref, period_start, period_end_exclusive, currency, total_amount
                      FROM billing_invoices WHERE billing_account_id = :account AND status = 'FINALIZED'
                      ORDER BY period_start DESC LIMIT :limit) recent
                ORDER BY recent.period_start DESC
                """, Map.of("account", account, "limit", limit), (row, index) -> {
            BigDecimal total = row.getBigDecimal("total_amount");
            Invoice invoice = new Invoice(row.getObject("id", UUID.class), row.getString("invoice_ref"),
                    row.getObject("period_start", LocalDate.class), row.getObject("period_end_exclusive", LocalDate.class),
                    amount(total));
            return new StoredInvoice(invoice, row.getString("currency"), total.compareTo(row.getBigDecimal("line_total")) == 0);
        });
    }

    private Comparison compare(UUID account, List<StoredInvoice> invoices) {
        if (invoices.size() != 2) {
            throw comparisonUnavailable("MISSING_INVOICE");
        }
        var current = invoices.get(0);
        var previous = invoices.get(1);
        if (!previous.invoice.periodEndExclusive.equals(current.invoice.periodStart)) {
            throw comparisonUnavailable("NONCONSECUTIVE_PERIODS");
        }
        if (!"INR".equals(current.currency) || !current.currency.equals(previous.currency)) {
            throw comparisonUnavailable("UNSUPPORTED_CURRENCY");
        }
        if (!previous.totalMatches || !current.totalMatches) {
            throw comparisonUnavailable("INCONSISTENT_TOTALS");
        }

        List<Change> changes = jdbc.query("""
                SELECT component.id AS component_id, component.category, component.label,
                       before.id AS previous_line_id, after.id AS current_line_id,
                       COALESCE(before.amount, 0.00) AS previous_amount, COALESCE(after.amount, 0.00) AS current_amount
                FROM billing_charge_components component
                LEFT JOIN billing_invoice_lines before ON before.component_id = component.id
                    AND before.billing_account_id = component.billing_account_id AND before.invoice_id = :previous
                LEFT JOIN billing_invoice_lines after ON after.component_id = component.id
                    AND after.billing_account_id = component.billing_account_id AND after.invoice_id = :current
                WHERE component.billing_account_id = :account
                    AND COALESCE(before.amount, 0.00) <> COALESCE(after.amount, 0.00)
                ORDER BY component.category, component.id LIMIT :limit
                """, Map.of("account", account, "previous", previous.invoice.id, "current", current.invoice.id,
                "limit", CHANGE_LIMIT + 1), (row, index) -> {
            BigDecimal before = row.getBigDecimal("previous_amount");
            BigDecimal after = row.getBigDecimal("current_amount");
            return new Change(row.getObject("component_id", UUID.class), row.getString("category"), row.getString("label"),
                    row.getObject("previous_line_id", UUID.class), row.getObject("current_line_id", UUID.class),
                    amount(before), amount(after), amount(after.subtract(before)));
        });
        if (changes.size() > CHANGE_LIMIT) {
            throw comparisonUnavailable("EVIDENCE_LIMIT");
        }
        BigDecimal delta = new BigDecimal(current.invoice.totalAmount).subtract(new BigDecimal(previous.invoice.totalAmount));
        BigDecimal components = changes.stream().map(change -> new BigDecimal(change.changeAmount))
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        if (components.compareTo(delta) != 0) {
            throw comparisonUnavailable("INCONSISTENT_TOTALS");
        }
        return new Comparison(current.currency, previous.invoice, current.invoice, amount(delta), changes);
    }

    static String amount(BigDecimal amount) {
        return amount.setScale(2).toPlainString();
    }

    static CrmRequests.RequestFailure scopeNotFound() {
        return CrmRequests.failure(HttpStatus.NOT_FOUND, "BILLING_SCOPE_NOT_FOUND", "The requested billing record was not found.");
    }

    private static BillingRequests.BillingFailure comparisonUnavailable(String reason) {
        return new BillingRequests.BillingFailure(HttpStatus.UNPROCESSABLE_CONTENT, "BILLING_COMPARISON_UNAVAILABLE",
                "A usable billing comparison is unavailable.", reason);
    }

    record Scope(UUID customer, UUID account) {}
    record Accounts(List<CustomerQueries.BillingAccount> items) {}
    record Invoice(UUID id, String invoiceRef, LocalDate periodStart, LocalDate periodEndExclusive, String totalAmount) {}
    record LatestInvoice(String currency, Invoice invoice) {}
    record InvoiceSummary(UUID id, UUID customerId, UUID accountId, String invoiceRef, LocalDate periodStart,
            LocalDate periodEndExclusive, String status, String currency, String totalAmount) {}
    record InvoicePage(List<InvoiceSummary> items, String nextCursor) {}
    record InvoiceLine(UUID id, UUID componentId, String category, String label, String amount) {}
    record InvoiceDetail(UUID id, UUID customerId, UUID accountId, String invoiceRef, LocalDate periodStart,
            LocalDate periodEndExclusive, String status, String currency, String totalAmount, List<InvoiceLine> lines) {}
    record Change(UUID componentId, String category, String label, UUID previousLineId, UUID currentLineId,
            String previousAmount, String currentAmount, String changeAmount) {}
    record Comparison(String currency, Invoice previous, Invoice current, String delta, List<Change> changes) {}
    record ComparisonSnapshot(Comparison comparison, String revision) {}
    record FollowUp(UUID account, Invoice previous, Invoice current, Change change) {}
    private record StoredInvoice(Invoice invoice, String currency, boolean totalMatches) {}
}
