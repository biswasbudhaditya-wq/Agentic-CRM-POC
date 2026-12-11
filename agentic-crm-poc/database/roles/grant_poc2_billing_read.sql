-- Run in the database containing V001 and V002.
SELECT format('GRANT CONNECT ON DATABASE %I TO agentic_crm_billing_reader', current_database()) \gexec
GRANT USAGE ON SCHEMA public TO agentic_crm_billing_reader;
GRANT SELECT (id, customer_ref, full_name, mobile) ON public.customers TO agentic_crm_billing_reader;
DO $$ BEGIN
    IF to_regclass('public.reference_reassignments') IS NOT NULL THEN
        GRANT SELECT (kind, resource_id, old_ref) ON public.reference_reassignments TO agentic_crm_billing_reader;
    END IF;
END $$;
GRANT SELECT (id, account_ref, customer_id, status) ON public.billing_accounts TO agentic_crm_billing_reader;
GRANT SELECT ON public.billing_invoices, public.billing_charge_components, public.billing_invoice_lines,
    public.billing_usage_events, public.billing_discount_applications, public.billing_order_changes,
    public.billing_subscription_snapshots TO agentic_crm_billing_reader;
