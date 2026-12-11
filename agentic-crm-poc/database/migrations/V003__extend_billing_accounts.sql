-- Preserve V001/V002 and existing account identities while allowing additional
-- customer-owned billing accounts. Existing accounts are the legacy defaults.
ALTER TABLE public.billing_accounts
    ADD COLUMN account_type text NOT NULL DEFAULT 'POSTPAID'
        CONSTRAINT billing_accounts_account_type_check CHECK (account_type IN ('POSTPAID', 'PREPAID')),
    ADD COLUMN is_default boolean NOT NULL DEFAULT true,
    ADD COLUMN version bigint NOT NULL DEFAULT 1
        CONSTRAINT billing_accounts_version_check CHECK (version > 0);

-- The default of true also keeps the original seed and registration insert safe
-- when they are run after all migrations. Additional-account creation must
-- explicitly insert false.
CREATE UNIQUE INDEX billing_accounts_one_default_per_customer_idx
    ON public.billing_accounts (customer_id) WHERE is_default;

ALTER TABLE public.billing_accounts DROP CONSTRAINT billing_accounts_customer_id_key;

CREATE INDEX billing_accounts_customer_ref_idx
    ON public.billing_accounts (customer_id, account_ref, id);

CREATE TABLE public.account_creation_transactions (
    transaction_id uuid PRIMARY KEY,
    owner_ref text NOT NULL CHECK (btrim(owner_ref) <> ''),
    idempotency_key text NOT NULL,
    request_fingerprint text NOT NULL,
    customer_id uuid NOT NULL REFERENCES public.customers (id),
    billing_account_id uuid NOT NULL UNIQUE,
    account_ref text NOT NULL,
    account_type text NOT NULL CHECK (account_type IN ('POSTPAID', 'PREPAID')),
    account_status text NOT NULL CHECK (account_status = 'ACTIVE'),
    is_default boolean NOT NULL CHECK (NOT is_default),
    account_version bigint NOT NULL CHECK (account_version > 0),
    correlation_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (owner_ref, idempotency_key),
    FOREIGN KEY (billing_account_id, customer_id)
        REFERENCES public.billing_accounts (id, customer_id)
);

GRANT SELECT, INSERT ON public.account_creation_transactions TO agentic_crm_app;

ALTER TABLE public.audit_events
    ADD COLUMN account_creation_transaction_id uuid UNIQUE
        REFERENCES public.account_creation_transactions (transaction_id),
    ADD CONSTRAINT audit_events_account_create_link_check
        CHECK (operation <> 'ACCOUNT_CREATE' OR outcome <> 'SUCCEEDED'
            OR account_creation_transaction_id IS NOT NULL);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.creation_transactions AS tx
        JOIN public.billing_accounts AS account ON account.id = tx.billing_account_id
        WHERE account.customer_id <> tx.customer_id OR NOT account.is_default
    ) OR EXISTS (
        SELECT 1 FROM public.customers AS customer
        JOIN public.billing_accounts AS account ON account.customer_id = customer.id
        GROUP BY customer.id
        HAVING count(*) FILTER (WHERE account.is_default) <> 1
    ) THEN
        RAISE EXCEPTION 'V003 requires exactly one default account for each customer with accounts';
    END IF;
END;
$$;
