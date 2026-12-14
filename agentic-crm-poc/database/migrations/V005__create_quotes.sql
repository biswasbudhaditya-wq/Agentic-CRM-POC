-- P3-M5: immutable reviewed quote snapshots. Apply once after V004.
CREATE SEQUENCE public.quote_public_ref_seq AS bigint START WITH 1;

CREATE TABLE public.quotes (
    id uuid PRIMARY KEY,
    quote_ref text NOT NULL UNIQUE DEFAULT
        ('QT-' || lpad(nextval('public.quote_public_ref_seq')::text, 6, '0')),
    owner_ref text NOT NULL CHECK (btrim(owner_ref) <> ''),
    customer_id uuid NOT NULL REFERENCES public.customers (id),
    account_id uuid NOT NULL,
    catalog_revision text NOT NULL REFERENCES public.catalog_revisions (revision),
    needs_version integer CHECK (needs_version > 0),
    configuration_digest text NOT NULL CHECK (configuration_digest ~ '^[0-9a-f]{64}$'),
    configuration jsonb NOT NULL CHECK (jsonb_typeof(configuration) = 'object'),
    price jsonb NOT NULL CHECK (jsonb_typeof(price) = 'object'),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CONSUMED', 'EXPIRED')),
    recurring_period text NOT NULL CHECK (recurring_period IN ('MONTH', '30_DAYS')),
    recurring_total numeric(14,2) NOT NULL CHECK (recurring_total >= 0),
    one_time_total numeric(14,2) NOT NULL CHECK (one_time_total >= 0),
    first_period_total numeric(14,2) NOT NULL
        CHECK (first_period_total = recurring_total + one_time_total),
    currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
    FOREIGN KEY (account_id, customer_id)
        REFERENCES public.billing_accounts (id, customer_id)
);

CREATE TABLE public.quote_items (
    id uuid PRIMARY KEY,
    quote_id uuid NOT NULL REFERENCES public.quotes (id),
    line_key text NOT NULL CHECK (line_key ~ '^[A-Za-z0-9_-]{1,32}$'),
    component_key text NOT NULL CHECK (component_key ~ '^(PARENT|BASE|ADDON-[A-Z0-9-]+)$'),
    role text NOT NULL CHECK (role IN ('SUBSCRIPTION', 'BASE_PLAN', 'ADDON')),
    offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 4),
    UNIQUE (quote_id, line_key, component_key),
    UNIQUE (id, quote_id)
);

CREATE TABLE public.quote_price_components (
    id uuid PRIMARY KEY,
    quote_item_id uuid NOT NULL REFERENCES public.quote_items (id),
    charge_code text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('RECURRING', 'ONE_TIME')),
    net_amount numeric(14,2) NOT NULL CHECK (net_amount >= 0),
    tax_amount numeric(14,2) NOT NULL CHECK (tax_amount >= 0),
    gross_amount numeric(14,2) NOT NULL CHECK (gross_amount = net_amount + tax_amount),
    period text CHECK ((kind = 'RECURRING' AND period IN ('MONTH', '30_DAYS'))
        OR (kind = 'ONE_TIME' AND period IS NULL)),
    UNIQUE (quote_item_id, charge_code)
);

CREATE FUNCTION public.quote_guard_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (OLD.id,OLD.quote_ref,OLD.owner_ref,OLD.customer_id,OLD.account_id,
        OLD.catalog_revision,OLD.needs_version,OLD.configuration_digest,OLD.configuration,OLD.price,
        OLD.recurring_period,OLD.recurring_total,OLD.one_time_total,OLD.first_period_total,
        OLD.currency,OLD.created_at,OLD.expires_at) IS DISTINCT FROM
       (NEW.id,NEW.quote_ref,NEW.owner_ref,NEW.customer_id,NEW.account_id,
        NEW.catalog_revision,NEW.needs_version,NEW.configuration_digest,NEW.configuration,NEW.price,
        NEW.recurring_period,NEW.recurring_total,NEW.one_time_total,NEW.first_period_total,
        NEW.currency,NEW.created_at,NEW.expires_at)
        OR NEW.version <> OLD.version + 1
        OR NOT ((OLD.status = 'OPEN' AND NEW.status IN ('CONSUMED','EXPIRED'))
            OR (OLD.status = 'EXPIRED' AND NEW.status = 'EXPIRED')) THEN
        RAISE EXCEPTION 'quote snapshot is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER quotes_guard_update BEFORE UPDATE ON public.quotes
    FOR EACH ROW EXECUTE FUNCTION public.quote_guard_snapshot();

CREATE INDEX quotes_owner_scope_idx ON public.quotes (owner_ref,customer_id,account_id,created_at);
CREATE INDEX quotes_expiry_idx ON public.quotes (status,expires_at);
CREATE INDEX quote_items_quote_idx ON public.quote_items (quote_id,line_key,component_key);
CREATE INDEX quote_price_components_item_idx ON public.quote_price_components (quote_item_id);

REVOKE ALL ON public.quotes,public.quote_items,public.quote_price_components FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.quote_public_ref_seq FROM PUBLIC;
GRANT SELECT,INSERT ON public.quotes,public.quote_items,public.quote_price_components TO agentic_crm_app;
GRANT UPDATE (status,version) ON public.quotes TO agentic_crm_app;
GRANT USAGE ON SEQUENCE public.quote_public_ref_seq TO agentic_crm_app;
