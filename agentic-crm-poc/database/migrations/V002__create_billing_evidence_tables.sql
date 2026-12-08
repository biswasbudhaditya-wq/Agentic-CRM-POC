CREATE TABLE public.billing_invoices (
    id uuid PRIMARY KEY,
    billing_account_id uuid NOT NULL REFERENCES public.billing_accounts (id),
    invoice_ref text NOT NULL UNIQUE CHECK (btrim(invoice_ref) <> ''),
    period_start date NOT NULL,
    period_end_exclusive date NOT NULL,
    status text NOT NULL CHECK (status IN ('FINALIZED', 'DRAFT')),
    currency char(3) NOT NULL CHECK (currency = 'INR'),
    total_amount numeric(14,2) NOT NULL CHECK (total_amount <> 'NaN'::numeric),
    CHECK (isfinite(period_start) AND isfinite(period_end_exclusive) AND EXTRACT(DAY FROM period_start) = 1
        AND period_end_exclusive = (period_start + INTERVAL '1 month')::date),
    UNIQUE (billing_account_id, period_start),
    UNIQUE (id, billing_account_id)
);

CREATE TABLE public.billing_charge_components (
    id uuid PRIMARY KEY,
    billing_account_id uuid NOT NULL REFERENCES public.billing_accounts (id),
    category text NOT NULL CHECK (category IN ('ROAMING_USAGE', 'DISCOUNT', 'RECURRING', 'OTHER')),
    label text NOT NULL CHECK (btrim(label) <> ''),
    UNIQUE (id, billing_account_id)
);

CREATE TABLE public.billing_invoice_lines (
    id uuid PRIMARY KEY,
    billing_account_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    component_id uuid NOT NULL,
    amount numeric(14,2) NOT NULL CHECK (amount <> 'NaN'::numeric),
    UNIQUE (invoice_id, component_id),
    UNIQUE (id, billing_account_id),
    FOREIGN KEY (invoice_id, billing_account_id) REFERENCES public.billing_invoices (id, billing_account_id),
    FOREIGN KEY (component_id, billing_account_id) REFERENCES public.billing_charge_components (id, billing_account_id)
);

CREATE TABLE public.billing_usage_events (
    id uuid PRIMARY KEY,
    billing_account_id uuid NOT NULL,
    invoice_line_id uuid NOT NULL,
    occurred_on date NOT NULL,
    usage_type text NOT NULL CHECK (usage_type = 'ROAMING'),
    billed_amount numeric(14,2) NOT NULL CHECK (billed_amount >= 0 AND billed_amount <> 'NaN'::numeric),
    FOREIGN KEY (invoice_line_id, billing_account_id) REFERENCES public.billing_invoice_lines (id, billing_account_id)
);

CREATE TABLE public.billing_discount_applications (
    id uuid PRIMARY KEY,
    billing_account_id uuid NOT NULL,
    invoice_line_id uuid NOT NULL UNIQUE,
    credit_amount numeric(14,2) NOT NULL CHECK (credit_amount <= 0),
    valid_from date NOT NULL,
    valid_until_exclusive date NOT NULL CHECK (valid_until_exclusive > valid_from),
    FOREIGN KEY (invoice_line_id, billing_account_id) REFERENCES public.billing_invoice_lines (id, billing_account_id)
);

CREATE TABLE public.billing_order_changes (
    id uuid PRIMARY KEY,
    billing_account_id uuid NOT NULL,
    component_id uuid NOT NULL,
    completed_on date,
    effective_on date NOT NULL,
    status text NOT NULL CHECK (status IN ('COMPLETED', 'PENDING')),
    from_monthly_amount numeric(14,2) NOT NULL CHECK (from_monthly_amount >= 0 AND from_monthly_amount <> 'NaN'::numeric),
    to_monthly_amount numeric(14,2) NOT NULL CHECK (to_monthly_amount >= 0 AND to_monthly_amount <> 'NaN'::numeric),
    CHECK (status <> 'COMPLETED' OR completed_on IS NOT NULL),
    UNIQUE (id, billing_account_id, component_id),
    FOREIGN KEY (component_id, billing_account_id) REFERENCES public.billing_charge_components (id, billing_account_id)
);

CREATE TABLE public.billing_subscription_snapshots (
    id uuid PRIMARY KEY,
    billing_account_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    component_id uuid NOT NULL,
    plan_ref text NOT NULL CHECK (btrim(plan_ref) <> ''),
    monthly_amount numeric(14,2) NOT NULL CHECK (monthly_amount >= 0 AND monthly_amount <> 'NaN'::numeric),
    effective_from date NOT NULL,
    order_change_id uuid,
    UNIQUE (invoice_id, component_id),
    FOREIGN KEY (invoice_id, billing_account_id) REFERENCES public.billing_invoices (id, billing_account_id),
    FOREIGN KEY (component_id, billing_account_id) REFERENCES public.billing_charge_components (id, billing_account_id),
    FOREIGN KEY (order_change_id, billing_account_id, component_id)
        REFERENCES public.billing_order_changes (id, billing_account_id, component_id)
);

CREATE INDEX billing_usage_events_line_date_idx ON public.billing_usage_events (invoice_line_id, occurred_on);
