-- P3-M10 tasks 1-3. Additive executor persistence after V008_1.
-- This slice grants claim/attempt writes but no staged effect or product activation writes.

ALTER TABLE public.fulfillment_tasks DROP CONSTRAINT fulfillment_tasks_check2;
ALTER TABLE public.fulfillment_tasks ADD CONSTRAINT fulfillment_tasks_pending_check CHECK (
    state <> 'PENDING' OR (claim_token IS NULL AND lease_until IS NULL AND result_code IS NULL)
);

CREATE TABLE public.fulfillment_attempts (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL,
    task_id uuid NOT NULL,
    attempt_no integer NOT NULL CHECK (attempt_no BETWEEN 1 AND 3),
    claim_token uuid NOT NULL UNIQUE,
    started_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at timestamptz,
    outcome text NOT NULL CHECK (outcome IN
        ('RUNNING','SUCCEEDED','BUSINESS_BLOCKED','BUSINESS_FAILED','ABANDONED')),
    reason_code text CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
    UNIQUE (task_id,attempt_no),
    UNIQUE (id,task_id),
    FOREIGN KEY (task_id,order_id) REFERENCES public.fulfillment_tasks(id,order_id),
    CHECK ((outcome='RUNNING') = (ended_at IS NULL)),
    CHECK (ended_at IS NULL OR ended_at>=started_at),
    CHECK (outcome IN ('RUNNING','SUCCEEDED') OR reason_code IS NOT NULL)
);
CREATE UNIQUE INDEX fulfillment_one_running_attempt ON public.fulfillment_attempts(task_id)
    WHERE outcome='RUNNING';

CREATE TABLE public.order_fallout_events (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES public.product_orders(id),
    task_id uuid NOT NULL,
    attempt_id uuid NOT NULL,
    reason_code text NOT NULL CHECK (reason_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
    evidence_ref text NOT NULL UNIQUE CHECK (evidence_ref ~ '^EVD-[0-9a-f-]{36}$'),
    occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (attempt_id,reason_code),
    FOREIGN KEY (task_id,order_id) REFERENCES public.fulfillment_tasks(id,order_id),
    FOREIGN KEY (attempt_id,task_id) REFERENCES public.fulfillment_attempts(id,task_id)
);

CREATE TABLE public.synthetic_billing_profiles (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL,
    line_key text NOT NULL CHECK (line_key ~ '^[A-Za-z0-9_-]{1,32}$'),
    customer_id uuid NOT NULL,
    billing_account_id uuid NOT NULL,
    subscription_id uuid,
    profile_ref text NOT NULL UNIQUE CHECK (profile_ref ~ '^BPROF-[A-Za-z0-9_-]+$'),
    status text NOT NULL CHECK (status IN ('STAGED','ACTIVE','FAILED')),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    activated_at timestamptz,
    UNIQUE (order_id,line_key),
    FOREIGN KEY (order_id,customer_id,billing_account_id)
        REFERENCES public.product_orders(id,customer_id,billing_account_id),
    FOREIGN KEY (subscription_id,customer_id,billing_account_id)
        REFERENCES public.product_inventory(id,customer_id,billing_account_id),
    CHECK ((status='ACTIVE' AND subscription_id IS NOT NULL AND activated_at IS NOT NULL) OR
           (status IN ('STAGED','FAILED') AND subscription_id IS NULL AND activated_at IS NULL))
);

CREATE TABLE public.service_inventory (
    id uuid PRIMARY KEY,
    order_id uuid NOT NULL,
    line_key text NOT NULL CHECK (line_key ~ '^[A-Za-z0-9_-]{1,32}$'),
    customer_id uuid NOT NULL,
    billing_account_id uuid NOT NULL,
    subscription_id uuid,
    service_type text NOT NULL DEFAULT 'MOBILE' CHECK (service_type='MOBILE'),
    profile_ref text NOT NULL UNIQUE CHECK (profile_ref ~ '^SPROF-[A-Za-z0-9_-]+$'),
    state text NOT NULL CHECK (state IN ('STAGED','ACTIVE','FAILED')),
    active_from timestamptz,
    active_to timestamptz,
    UNIQUE (order_id,line_key),
    FOREIGN KEY (order_id,customer_id,billing_account_id)
        REFERENCES public.product_orders(id,customer_id,billing_account_id),
    FOREIGN KEY (subscription_id,customer_id,billing_account_id)
        REFERENCES public.product_inventory(id,customer_id,billing_account_id),
    CHECK ((state='ACTIVE' AND subscription_id IS NOT NULL AND active_from IS NOT NULL
            AND active_to IS NULL) OR
           (state IN ('STAGED','FAILED') AND subscription_id IS NULL AND active_from IS NULL
            AND active_to IS NULL))
);

CREATE FUNCTION public.fulfillment_stage_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN RETURN NEW; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.product_order_items
                   WHERE order_id=NEW.order_id AND line_key=NEW.line_key AND role='SUBSCRIPTION') THEN
        RAISE EXCEPTION 'staged effect requires an accepted subscription line' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER billing_profile_line_guard BEFORE INSERT ON public.synthetic_billing_profiles
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_stage_line_guard();
CREATE TRIGGER service_inventory_line_guard BEFORE INSERT ON public.service_inventory
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_stage_line_guard();

-- Replace V007's capture-only order guard without editing the applied migration.
CREATE OR REPLACE FUNCTION public.order_capture_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sealed boolean; source_quote uuid;
BEGIN
    IF TG_TABLE_NAME='product_orders' THEN
        IF TG_OP <> 'UPDATE' THEN
            RAISE EXCEPTION 'accepted order cannot be deleted' USING ERRCODE='23514';
        END IF;
        IF NOT OLD.graph_sealed THEN
            IF NOT NEW.graph_sealed OR
               (to_jsonb(OLD)-'graph_sealed') IS DISTINCT FROM (to_jsonb(NEW)-'graph_sealed') THEN
                RAISE EXCEPTION 'invalid order graph seal' USING ERRCODE='23514';
            END IF;
        ELSIF NOT NEW.graph_sealed OR NEW.version<>OLD.version+1 OR
              (to_jsonb(OLD)-'status'-'version'-'completed_at') IS DISTINCT FROM
              (to_jsonb(NEW)-'status'-'version'-'completed_at') OR
              NOT ((OLD.status='ACKNOWLEDGED' AND NEW.status='IN_PROGRESS') OR
                   (OLD.status='IN_PROGRESS' AND NEW.status IN ('IN_PROGRESS','HELD','FAILED','COMPLETED'))) THEN
            RAISE EXCEPTION 'invalid accepted order transition' USING ERRCODE='23514';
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

CREATE FUNCTION public.fulfillment_task_transition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'fulfillment task history cannot be deleted' USING ERRCODE='23514';
    END IF;
    IF NEW.version<>OLD.version+1 OR
       (to_jsonb(OLD)-'state'-'version'-'claim_token'-'lease_until'-'attempt_count'-'result_code')
       IS DISTINCT FROM
       (to_jsonb(NEW)-'state'-'version'-'claim_token'-'lease_until'-'attempt_count'-'result_code') THEN
        RAISE EXCEPTION 'fulfillment task identity is immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.state='PENDING' AND NEW.state='RUNNING' THEN
        IF NEW.attempt_count<>OLD.attempt_count+1 OR NEW.attempt_count>3 OR
           NEW.claim_token IS NULL OR NEW.lease_until<=CURRENT_TIMESTAMP OR NEW.result_code IS NOT NULL THEN
            RAISE EXCEPTION 'invalid task claim' USING ERRCODE='23514';
        END IF;
    ELSIF OLD.state='RUNNING' AND NEW.state='PENDING' THEN
        IF OLD.lease_until>CURRENT_TIMESTAMP OR NEW.attempt_count<>OLD.attempt_count OR
           NEW.claim_token IS NOT NULL OR NEW.lease_until IS NOT NULL OR NEW.result_code IS NOT NULL THEN
            RAISE EXCEPTION 'invalid technical reconciliation' USING ERRCODE='23514';
        END IF;
    ELSIF OLD.state='RUNNING' AND NEW.state IN ('SUCCEEDED','BLOCKED','FAILED') THEN
        IF OLD.lease_until<=CURRENT_TIMESTAMP OR NEW.attempt_count<>OLD.attempt_count OR
           NEW.claim_token IS NOT NULL OR NEW.lease_until IS NOT NULL OR
           (NEW.state IN ('BLOCKED','FAILED') AND NEW.result_code IS NULL) THEN
            RAISE EXCEPTION 'invalid task completion' USING ERRCODE='23514';
        END IF;
    ELSIF OLD.state='PENDING' AND NEW.state='SKIPPED' THEN
        IF NEW.attempt_count<>OLD.attempt_count OR NEW.claim_token IS NOT NULL OR
           NEW.lease_until IS NOT NULL OR NEW.result_code IS NULL THEN
            RAISE EXCEPTION 'invalid skipped task' USING ERRCODE='23514';
        END IF;
    ELSE
        RAISE EXCEPTION 'unsupported task state transition' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER fulfillment_tasks_transition_guard BEFORE UPDATE OR DELETE ON public.fulfillment_tasks
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_task_transition_guard();

CREATE FUNCTION public.fulfillment_attempt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE task public.fulfillment_tasks%ROWTYPE;
BEGIN
    IF TG_OP='INSERT' THEN
        SELECT * INTO task FROM public.fulfillment_tasks WHERE id=NEW.task_id FOR UPDATE;
        IF task.state<>'RUNNING' OR task.order_id<>NEW.order_id OR
           task.attempt_count<>NEW.attempt_no OR task.claim_token<>NEW.claim_token OR
           NEW.outcome<>'RUNNING' THEN
            RAISE EXCEPTION 'attempt does not match claimed task' USING ERRCODE='23514';
        END IF;
    ELSIF TG_OP='UPDATE' THEN
        IF OLD.outcome<>'RUNNING' OR NEW.outcome NOT IN
           ('SUCCEEDED','BUSINESS_BLOCKED','BUSINESS_FAILED','ABANDONED') OR
           (to_jsonb(OLD)-'outcome'-'ended_at'-'reason_code') IS DISTINCT FROM
           (to_jsonb(NEW)-'outcome'-'ended_at'-'reason_code') THEN
            RAISE EXCEPTION 'invalid attempt transition' USING ERRCODE='23514';
        END IF;
    ELSE
        RAISE EXCEPTION 'attempt history cannot be deleted' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER fulfillment_attempt_guard BEFORE INSERT OR UPDATE OR DELETE ON public.fulfillment_attempts
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_attempt_guard();

CREATE FUNCTION public.fulfillment_task_attempt_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE task public.fulfillment_tasks%ROWTYPE; attempt public.fulfillment_attempts%ROWTYPE;
BEGIN
    IF TG_TABLE_NAME='fulfillment_tasks' THEN
        SELECT * INTO task FROM public.fulfillment_tasks WHERE id=NEW.id;
    ELSE
        SELECT * INTO task FROM public.fulfillment_tasks WHERE id=NEW.task_id;
    END IF;
    IF task.attempt_count=0 THEN RETURN NULL; END IF;
    SELECT * INTO attempt FROM public.fulfillment_attempts
      WHERE task_id=task.id AND attempt_no=task.attempt_count;
    IF attempt.id IS NULL OR
       (task.state='RUNNING' AND (attempt.outcome<>'RUNNING' OR
           attempt.claim_token IS DISTINCT FROM task.claim_token)) OR
       (task.state='SUCCEEDED' AND attempt.outcome<>'SUCCEEDED') OR
       (task.state='BLOCKED' AND attempt.outcome<>'BUSINESS_BLOCKED') OR
       (task.state='FAILED' AND attempt.outcome<>'BUSINESS_FAILED') OR
       (task.state='PENDING' AND attempt.outcome<>'ABANDONED') THEN
        RAISE EXCEPTION 'task and latest attempt disagree' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER fulfillment_task_attempt_consistency
    AFTER UPDATE ON public.fulfillment_tasks
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fulfillment_task_attempt_consistency();
CREATE CONSTRAINT TRIGGER fulfillment_attempt_task_consistency
    AFTER INSERT OR UPDATE ON public.fulfillment_attempts
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fulfillment_task_attempt_consistency();

CREATE FUNCTION public.order_fallout_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE attempt public.fulfillment_attempts%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'fallout evidence is immutable' USING ERRCODE='23514';
    END IF;
    SELECT * INTO attempt FROM public.fulfillment_attempts WHERE id=NEW.attempt_id;
    IF attempt.id IS NULL OR attempt.task_id<>NEW.task_id OR attempt.order_id<>NEW.order_id OR
       attempt.outcome NOT IN ('BUSINESS_BLOCKED','BUSINESS_FAILED') OR
       attempt.reason_code IS DISTINCT FROM NEW.reason_code THEN
        RAISE EXCEPTION 'fallout requires matching failed attempt evidence' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER order_fallout_guard BEFORE INSERT OR UPDATE OR DELETE ON public.order_fallout_events
    FOR EACH ROW EXECUTE FUNCTION public.order_fallout_guard();

CREATE INDEX fulfillment_tasks_lease_idx ON public.fulfillment_tasks(lease_until,id)
    WHERE state='RUNNING';
CREATE INDEX fulfillment_attempts_order_idx ON public.fulfillment_attempts(order_id,started_at,id);
CREATE INDEX order_fallout_events_order_idx ON public.order_fallout_events(order_id,occurred_at,id);

REVOKE ALL ON public.fulfillment_attempts,public.order_fallout_events,
    public.synthetic_billing_profiles,public.service_inventory FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE(outcome,ended_at,reason_code) ON public.fulfillment_attempts TO agentic_crm_app;
GRANT SELECT,INSERT ON public.order_fallout_events TO agentic_crm_app;
GRANT SELECT ON public.synthetic_billing_profiles,public.service_inventory TO agentic_crm_app;
GRANT UPDATE(status,version,completed_at) ON public.product_orders TO agentic_crm_app;
GRANT UPDATE(state,version,claim_token,lease_until,attempt_count,result_code)
    ON public.fulfillment_tasks TO agentic_crm_app;
-- M10 tasks 4-6 will grant staged-effect and product/resource assignment writes.
