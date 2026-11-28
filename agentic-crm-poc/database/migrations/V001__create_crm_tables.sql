CREATE TABLE public.customers (
    id uuid PRIMARY KEY,
    customer_ref text NOT NULL UNIQUE,
    full_name text NOT NULL CHECK (btrim(full_name) <> ''),
    mobile text NOT NULL CHECK (mobile ~ '^[0-9]{7,15}$'),
    email text,
    identity_ref text NOT NULL UNIQUE CHECK (identity_ref ~ '^DEMO-[A-Z0-9]{1,24}$'),
    status text NOT NULL DEFAULT 'ACTIVE',
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.customer_addresses (
    id uuid PRIMARY KEY,
    customer_id uuid NOT NULL UNIQUE REFERENCES public.customers (id),
    line1 text NOT NULL CHECK (btrim(line1) <> ''),
    line2 text,
    city text NOT NULL CHECK (btrim(city) <> ''),
    region text,
    postal_code text,
    country_code text NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, customer_id)
);

CREATE TABLE public.billing_accounts (
    id uuid PRIMARY KEY,
    account_ref text NOT NULL UNIQUE,
    customer_id uuid NOT NULL UNIQUE REFERENCES public.customers (id),
    billing_address_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'ACTIVE',
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, customer_id),
    FOREIGN KEY (billing_address_id, customer_id)
        REFERENCES public.customer_addresses (id, customer_id)
);

CREATE TABLE public.registration_drafts (
    id uuid PRIMARY KEY,
    owner_ref text NOT NULL CHECK (btrim(owner_ref) <> ''),
    full_name text,
    mobile text,
    email text,
    identity_ref text,
    address jsonb CHECK (jsonb_typeof(address) = 'object'),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    state text NOT NULL DEFAULT 'INCOMPLETE'
        CHECK (state IN ('INCOMPLETE', 'READY', 'BLOCKED', 'COMMITTED', 'EXPIRED', 'CANCELLED')),
    validation_result jsonb NOT NULL CHECK (jsonb_typeof(validation_result) = 'object'),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE public.creation_transactions (
    id uuid PRIMARY KEY,
    draft_id uuid NOT NULL UNIQUE REFERENCES public.registration_drafts (id),
    draft_version integer NOT NULL CHECK (draft_version > 0),
    idempotency_key text NOT NULL UNIQUE,
    request_fingerprint text NOT NULL,
    customer_id uuid NOT NULL UNIQUE REFERENCES public.customers (id),
    billing_account_id uuid NOT NULL UNIQUE,
    status text NOT NULL DEFAULT 'SUCCEEDED' CHECK (status = 'SUCCEEDED'),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, draft_id),
    FOREIGN KEY (billing_account_id, customer_id)
        REFERENCES public.billing_accounts (id, customer_id)
);

CREATE TABLE public.audit_events (
    id uuid PRIMARY KEY,
    correlation_id text NOT NULL,
    actor_ref text NOT NULL,
    operation text NOT NULL,
    outcome text NOT NULL,
    draft_id uuid REFERENCES public.registration_drafts (id),
    transaction_id uuid REFERENCES public.creation_transactions (id),
    occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (transaction_id, draft_id)
        REFERENCES public.creation_transactions (id, draft_id),
    CHECK (operation <> 'CUSTOMER_CREATE' OR outcome <> 'SUCCEEDED'
        OR (draft_id IS NOT NULL AND transaction_id IS NOT NULL))
);

CREATE INDEX customers_mobile_idx ON public.customers (mobile);
CREATE INDEX audit_events_correlation_id_idx ON public.audit_events (correlation_id);

GRANT USAGE ON SCHEMA public TO agentic_crm_app;
GRANT SELECT, INSERT ON public.customers, public.customer_addresses, public.billing_accounts,
    public.registration_drafts, public.creation_transactions TO agentic_crm_app;
GRANT UPDATE ON public.registration_drafts TO agentic_crm_app;
GRANT INSERT ON public.audit_events TO agentic_crm_app;
