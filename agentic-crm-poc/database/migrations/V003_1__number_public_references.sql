-- Run once after V003, before the planned V004 catalog migration.
-- Preserve UUID primary keys and an auditable lookup of replaced public references.
LOCK TABLE public.customers, public.billing_accounts, public.account_creation_transactions IN ACCESS EXCLUSIVE MODE;

CREATE TABLE public.reference_reassignments (
    kind text NOT NULL CHECK (kind IN ('CUSTOMER', 'ACCOUNT')),
    resource_id uuid NOT NULL,
    old_ref text NOT NULL,
    new_ref text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (kind, resource_id),
    UNIQUE (kind, old_ref),
    UNIQUE (kind, new_ref)
);
GRANT SELECT ON public.reference_reassignments TO agentic_crm_app;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agentic_crm_billing_reader') THEN
        GRANT SELECT (kind, resource_id, old_ref) ON public.reference_reassignments TO agentic_crm_billing_reader;
    END IF;
END $$;

CREATE SEQUENCE public.customer_public_ref_seq AS bigint START WITH 1;
CREATE SEQUENCE public.account_public_ref_seq AS bigint START WITH 1;
GRANT USAGE ON SEQUENCE public.customer_public_ref_seq, public.account_public_ref_seq TO agentic_crm_app;

CREATE TEMP TABLE customer_ref_mapping ON COMMIT DROP AS
WITH base AS (
    SELECT COALESCE(max(substring(customer_ref from 5)::bigint), 0) AS n
    FROM public.customers WHERE customer_ref ~ '^CRM-[0-9]{6,}$'
), numbered AS (
    SELECT id, customer_ref AS old_ref,
           (SELECT n FROM base) + row_number() OVER (ORDER BY created_at, id) AS n
    FROM public.customers WHERE customer_ref !~ '^CRM-[0-9]{6,}$'
)
SELECT id, old_ref, 'CRM-' || lpad(n::text, 6, '0') AS new_ref FROM numbered;

CREATE TEMP TABLE account_ref_mapping ON COMMIT DROP AS
WITH base AS (
    SELECT COALESCE(max(substring(account_ref from 4)::bigint), 0) AS n
    FROM public.billing_accounts WHERE account_ref ~ '^BA-[0-9]{6,}$'
), numbered AS (
    SELECT id, account_ref AS old_ref,
           (SELECT n FROM base) + row_number() OVER (ORDER BY created_at, id) AS n
    FROM public.billing_accounts WHERE account_ref !~ '^BA-[0-9]{6,}$'
)
SELECT id, old_ref, 'BA-' || lpad(n::text, 6, '0') AS new_ref FROM numbered;

INSERT INTO public.reference_reassignments (kind, resource_id, old_ref, new_ref)
SELECT 'CUSTOMER', id, old_ref, new_ref FROM customer_ref_mapping
UNION ALL SELECT 'ACCOUNT', id, old_ref, new_ref FROM account_ref_mapping;

UPDATE public.customers AS c SET customer_ref = m.new_ref
FROM customer_ref_mapping AS m WHERE c.id = m.id;
UPDATE public.billing_accounts AS a SET account_ref = m.new_ref
FROM account_ref_mapping AS m WHERE a.id = m.id;
UPDATE public.account_creation_transactions AS t SET account_ref = m.new_ref
FROM account_ref_mapping AS m WHERE t.billing_account_id = m.id;

SELECT setval('public.customer_public_ref_seq',
    GREATEST(1, (SELECT COALESCE(max(substring(customer_ref from 5)::bigint), 0)
        FROM public.customers WHERE customer_ref ~ '^CRM-[0-9]{6,}$')),
    (SELECT count(*) > 0 FROM public.customers WHERE customer_ref ~ '^CRM-[0-9]{6,}$'));
SELECT setval('public.account_public_ref_seq',
    GREATEST(1, (SELECT COALESCE(max(substring(account_ref from 4)::bigint), 0)
        FROM public.billing_accounts WHERE account_ref ~ '^BA-[0-9]{6,}$')),
    (SELECT count(*) > 0 FROM public.billing_accounts WHERE account_ref ~ '^BA-[0-9]{6,}$'));
