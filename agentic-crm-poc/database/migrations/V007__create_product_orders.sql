-- P3-M8: accepted order capture and initial, unexecuted task graph.
-- Apply once after V006. M9/M10 add resource and executor effects separately.
CREATE SEQUENCE public.order_public_ref_seq AS bigint START WITH 1;

CREATE TABLE public.product_orders (
    id uuid PRIMARY KEY,
    order_ref text NOT NULL UNIQUE DEFAULT ('ORD-' || lpad(nextval('public.order_public_ref_seq')::text, 6, '0')),
    quote_id uuid NOT NULL UNIQUE REFERENCES public.quotes (id),
    customer_id uuid NOT NULL REFERENCES public.customers (id),
    billing_account_id uuid NOT NULL,
    owner_ref text NOT NULL CHECK (btrim(owner_ref) <> ''),
    catalog_revision text NOT NULL REFERENCES public.catalog_revisions (revision),
    configuration_digest text NOT NULL CHECK (configuration_digest ~ '^[0-9a-f]{64}$'),
    status text NOT NULL DEFAULT 'ACKNOWLEDGED' CHECK (status IN ('ACKNOWLEDGED','IN_PROGRESS','HELD','FAILED','COMPLETED')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    graph_sealed boolean NOT NULL DEFAULT false,
    submitted_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at timestamptz,
    UNIQUE (id,customer_id,billing_account_id),
    FOREIGN KEY (billing_account_id,customer_id) REFERENCES public.billing_accounts (id,customer_id),
    CHECK ((status='COMPLETED') = (completed_at IS NOT NULL))
);

CREATE TABLE public.product_order_items (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES public.product_orders (id),
    quote_id uuid NOT NULL,
    quote_item_id uuid NOT NULL UNIQUE,
    line_key text NOT NULL CHECK (line_key ~ '^[A-Za-z0-9_-]{1,32}$'),
    component_key text NOT NULL,
    role text NOT NULL CHECK (role IN ('SUBSCRIPTION','BASE_PLAN','ADDON')),
    offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 4),
    action text NOT NULL DEFAULT 'ADD' CHECK (action='ADD'),
    status text NOT NULL DEFAULT 'ACKNOWLEDGED' CHECK (status IN ('ACKNOWLEDGED','IN_PROGRESS','HELD','FAILED','COMPLETED')),
    UNIQUE (order_id,line_key,component_key),
    FOREIGN KEY (quote_item_id,quote_id) REFERENCES public.quote_items (id,quote_id)
);

CREATE TABLE public.order_status_history (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES public.product_orders (id),
    sequence integer NOT NULL CHECK (sequence > 0),
    old_status text,
    new_status text NOT NULL CHECK (new_status IN ('ACKNOWLEDGED','IN_PROGRESS','HELD','FAILED','COMPLETED')),
    reason_code text NOT NULL CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
    occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (order_id,sequence),
    CHECK (sequence <> 1 OR old_status IS NULL)
);

CREATE TABLE public.order_submission_transactions (
    transaction_id uuid PRIMARY KEY,
    owner_ref text NOT NULL CHECK (btrim(owner_ref) <> ''),
    idempotency_key uuid NOT NULL,
    request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
    order_id uuid NOT NULL UNIQUE REFERENCES public.product_orders (id),
    quote_id uuid NOT NULL UNIQUE REFERENCES public.quotes (id),
    original_result jsonb NOT NULL CHECK (jsonb_typeof(original_result)='object'),
    correlation_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (owner_ref,idempotency_key)
);

-- A needs-bound quote cannot be ordered until a trusted workspace review
-- records an authorization. Advisor correction revokes it before changing
-- the accepted needs; task 5 wires those trusted gateway operations.
CREATE TABLE public.quote_order_authorizations (
    quote_id uuid PRIMARY KEY REFERENCES public.quotes (id),
    owner_ref text NOT NULL CHECK (btrim(owner_ref) <> ''),
    needs_version integer NOT NULL CHECK (needs_version > 0),
    advisory_run_id uuid,
    advisory_version integer CHECK (advisory_version > 0),
    status text NOT NULL DEFAULT 'CURRENT' CHECK (status IN ('CURRENT','REVOKED')),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at timestamptz,
    CHECK ((advisory_run_id IS NULL) = (advisory_version IS NULL)),
    CHECK ((status='CURRENT' AND revoked_at IS NULL) OR (status='REVOKED' AND revoked_at IS NOT NULL))
);

CREATE FUNCTION public.quote_order_authorization_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE quote_owner text; quote_version integer; quote_status text; quote_expiry timestamptz;
BEGIN
    IF TG_OP='UPDATE' THEN
        IF OLD.status <> 'CURRENT' OR NEW.status <> 'REVOKED' OR
           (to_jsonb(OLD)-'status'-'revoked_at') IS DISTINCT FROM
           (to_jsonb(NEW)-'status'-'revoked_at') THEN
            RAISE EXCEPTION 'order authorization is immutable after revocation' USING ERRCODE='23514';
        END IF;
    END IF;
    SELECT owner_ref,needs_version,status,expires_at INTO quote_owner,quote_version,quote_status,quote_expiry
      FROM public.quotes WHERE id=NEW.quote_id FOR UPDATE;
    IF quote_owner IS DISTINCT FROM NEW.owner_ref OR quote_version IS DISTINCT FROM NEW.needs_version THEN
        RAISE EXCEPTION 'order authorization differs from quote owner or needs version' USING ERRCODE='23514';
    END IF;
    IF TG_OP='INSERT' AND (quote_status<>'OPEN' OR quote_expiry<=CURRENT_TIMESTAMP) THEN
        RAISE EXCEPTION 'order authorization requires an open quote' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER quote_order_authorizations_guard
    BEFORE INSERT OR UPDATE ON public.quote_order_authorizations
    FOR EACH ROW EXECUTE FUNCTION public.quote_order_authorization_guard();

CREATE TABLE public.fulfillment_tasks (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES public.product_orders (id),
    line_key text,
    task_key text NOT NULL CHECK (task_key ~ '^[A-Z0-9_-]{1,96}$'),
    task_type text NOT NULL CHECK (task_type IN ('VALIDATE','RESERVE_MSISDN','RESERVE_SIM','BILLING_SETUP','SERVICE_SETUP','ACTIVATE')),
    state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','RUNNING','SUCCEEDED','BLOCKED','FAILED','SKIPPED')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    claim_token uuid,
    lease_until timestamptz,
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    result_code text,
    UNIQUE (order_id,task_key),
    UNIQUE (id,order_id),
    CHECK ((task_type IN ('VALIDATE','ACTIVATE')) = (line_key IS NULL)),
    CHECK ((claim_token IS NULL) = (lease_until IS NULL)),
    CHECK (state <> 'PENDING' OR (claim_token IS NULL AND attempt_count=0 AND result_code IS NULL))
);

CREATE TABLE public.fulfillment_task_dependencies (
    order_id uuid NOT NULL,
    task_id uuid NOT NULL,
    prerequisite_id uuid NOT NULL,
    PRIMARY KEY (task_id,prerequisite_id),
    FOREIGN KEY (task_id,order_id) REFERENCES public.fulfillment_tasks (id,order_id) DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (prerequisite_id,order_id) REFERENCES public.fulfillment_tasks (id,order_id) DEFERRABLE INITIALLY DEFERRED,
    CHECK (task_id <> prerequisite_id)
);

CREATE FUNCTION public.order_capture_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sealed boolean; source_quote uuid;
BEGIN
    IF TG_TABLE_NAME='product_orders' THEN
        IF TG_OP <> 'UPDATE' OR OLD.graph_sealed OR NOT NEW.graph_sealed OR
            (to_jsonb(OLD)-'graph_sealed') IS DISTINCT FROM (to_jsonb(NEW)-'graph_sealed') THEN
            RAISE EXCEPTION 'accepted order capture is immutable' USING ERRCODE='23514';
        END IF;
        RETURN NEW;
    END IF;
    SELECT graph_sealed,quote_id INTO sealed,source_quote
      FROM public.product_orders WHERE id=NEW.order_id FOR UPDATE;
    IF sealed IS NULL OR sealed THEN
        RAISE EXCEPTION 'accepted order graph is sealed' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME='product_order_items' THEN
        IF NEW.quote_id<>source_quote THEN
            RAISE EXCEPTION 'order item references a different quote' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_orders_seal_guard BEFORE UPDATE ON public.product_orders
    FOR EACH ROW EXECUTE FUNCTION public.order_capture_guard();
CREATE TRIGGER product_order_items_capture_guard BEFORE INSERT ON public.product_order_items
    FOR EACH ROW EXECUTE FUNCTION public.order_capture_guard();
CREATE TRIGGER fulfillment_tasks_capture_guard BEFORE INSERT ON public.fulfillment_tasks
    FOR EACH ROW EXECUTE FUNCTION public.order_capture_guard();
CREATE TRIGGER fulfillment_dependencies_capture_guard BEFORE INSERT ON public.fulfillment_task_dependencies
    FOR EACH ROW EXECUTE FUNCTION public.order_capture_guard();

CREATE FUNCTION public.order_reject_task_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        WITH RECURSIVE walk(task_id, prerequisite_id, path) AS (
            SELECT d.task_id,d.prerequisite_id,ARRAY[d.task_id,d.prerequisite_id]
            FROM public.fulfillment_task_dependencies d WHERE d.order_id=NEW.order_id
            UNION ALL
            SELECT w.task_id,d.prerequisite_id,w.path || d.prerequisite_id
            FROM walk w JOIN public.fulfillment_task_dependencies d
              ON d.task_id=w.prerequisite_id AND d.order_id=NEW.order_id
            WHERE NOT d.prerequisite_id=ANY(w.path) OR d.prerequisite_id=w.task_id
        ) SELECT 1 FROM walk WHERE task_id=prerequisite_id
    ) THEN
        RAISE EXCEPTION 'fulfillment task dependency cycle' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER fulfillment_dependencies_no_cycle
    AFTER INSERT OR UPDATE ON public.fulfillment_task_dependencies
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.order_reject_task_cycle();

ALTER TABLE public.audit_events ADD COLUMN order_submission_transaction_id uuid UNIQUE
    REFERENCES public.order_submission_transactions (transaction_id);
ALTER TABLE public.audit_events ADD CONSTRAINT audit_events_order_submit_link_check
    CHECK (operation <> 'ORDER_SUBMIT' OR outcome <> 'SUCCEEDED' OR order_submission_transaction_id IS NOT NULL);

CREATE INDEX product_orders_scope_idx ON public.product_orders (customer_id,billing_account_id,submitted_at DESC);
CREATE INDEX fulfillment_tasks_order_state_idx ON public.fulfillment_tasks (order_id,state,task_key);
CREATE INDEX fulfillment_dependencies_order_idx ON public.fulfillment_task_dependencies (order_id,task_id);

REVOKE ALL ON public.product_orders,public.product_order_items,public.order_status_history,
    public.order_submission_transactions,public.quote_order_authorizations,
    public.fulfillment_tasks,public.fulfillment_task_dependencies FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.order_public_ref_seq FROM PUBLIC;
GRANT SELECT,INSERT ON public.product_orders,public.product_order_items,public.order_status_history,
    public.order_submission_transactions,public.quote_order_authorizations,
    public.fulfillment_tasks,public.fulfillment_task_dependencies TO agentic_crm_app;
GRANT UPDATE (graph_sealed) ON public.product_orders TO agentic_crm_app;
GRANT UPDATE (status,revoked_at) ON public.quote_order_authorizations TO agentic_crm_app;
GRANT USAGE ON SEQUENCE public.order_public_ref_seq TO agentic_crm_app;
-- M8 does not grant UPDATE on orders/tasks or INSERT on product inventory.
