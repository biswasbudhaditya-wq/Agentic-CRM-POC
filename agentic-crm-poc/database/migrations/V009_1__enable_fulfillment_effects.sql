-- P3-M10 tasks 4-8. Apply after V009; V009 is already installed on the demo.
-- An expired third technical attempt may end as FAILED/ABANDONED.
CREATE OR REPLACE FUNCTION public.fulfillment_task_attempt_consistency() RETURNS trigger LANGUAGE plpgsql AS $$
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
       (task.state='FAILED' AND NOT (attempt.outcome='BUSINESS_FAILED' OR
           (attempt.outcome='ABANDONED' AND task.result_code='TECHNICAL_RETRY_EXHAUSTED'))) OR
       (task.state='PENDING' AND attempt.outcome<>'ABANDONED') THEN
        RAISE EXCEPTION 'task and latest attempt disagree' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.fulfillment_task_transition_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
        IF NEW.attempt_count<>OLD.attempt_count OR NEW.claim_token IS NOT NULL OR
           NEW.lease_until IS NOT NULL OR
           (NEW.state IN ('BLOCKED','FAILED') AND NEW.result_code IS NULL) OR
           NOT (OLD.lease_until>CURRENT_TIMESTAMP OR
               (OLD.lease_until<=CURRENT_TIMESTAMP AND NEW.state='FAILED' AND
                NEW.result_code='TECHNICAL_RETRY_EXHAUSTED' AND OLD.attempt_count=3)) THEN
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

GRANT INSERT ON public.product_inventory,public.product_relationships,
    public.product_characteristics,public.product_prices,public.subscription_groups,
    public.subscription_group_members,public.resource_assignments,
    public.synthetic_billing_profiles,public.service_inventory TO agentic_crm_app;
GRANT USAGE ON SEQUENCE public.product_public_ref_seq TO agentic_crm_app;
-- V006 deferred tree/group guards lock their parent rows with FOR UPDATE.
GRANT UPDATE(status,version) ON public.product_inventory,public.subscription_groups TO agentic_crm_app;
GRANT UPDATE(status,subscription_id,activated_at) ON public.synthetic_billing_profiles TO agentic_crm_app;
GRANT UPDATE(state,subscription_id,active_from) ON public.service_inventory TO agentic_crm_app;
GRANT UPDATE(status) ON public.product_order_items TO agentic_crm_app;

-- Active inventory can only originate from an accepted item while its order-wide
-- activation task holds a live claim. This protects the newly granted insert path.
CREATE FUNCTION public.fulfillment_product_provenance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.originating_order_item_id IS NULL OR NEW.status<>'ACTIVE' OR NOT EXISTS (
        SELECT 1 FROM public.product_order_items i
        JOIN public.product_orders o ON o.id=i.order_id
        JOIN public.fulfillment_tasks t ON t.order_id=o.id AND t.task_type='ACTIVATE'
        WHERE i.id=NEW.originating_order_item_id
          AND i.role=NEW.role AND i.offering_id=NEW.offering_id
          AND o.customer_id=NEW.customer_id AND o.billing_account_id=NEW.billing_account_id
          AND o.catalog_revision=NEW.catalog_revision AND o.status='IN_PROGRESS'
          AND t.state='RUNNING' AND t.lease_until>CURRENT_TIMESTAMP
    ) THEN
        RAISE EXCEPTION 'active product requires a claimed order item' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER fulfillment_product_provenance BEFORE INSERT ON public.product_inventory
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_product_provenance();

CREATE OR REPLACE FUNCTION public.fulfillment_stage_line_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE required_type text; active_state text;
BEGIN
    IF TG_TABLE_NAME='synthetic_billing_profiles' THEN
        required_type := 'BILLING_SETUP';
        active_state := NEW.status;
    ELSE
        required_type := 'SERVICE_SETUP';
        active_state := NEW.state;
    END IF;
    IF TG_OP='INSERT' THEN
        IF NOT EXISTS (SELECT 1 FROM public.product_order_items
            WHERE order_id=NEW.order_id AND line_key=NEW.line_key AND role='SUBSCRIPTION') OR
           NOT EXISTS (SELECT 1 FROM public.fulfillment_tasks t
            WHERE t.order_id=NEW.order_id AND t.line_key=NEW.line_key
              AND t.task_type=required_type AND t.state='RUNNING'
              AND t.lease_until>CURRENT_TIMESTAMP) THEN
            RAISE EXCEPTION 'staged effect requires a claimed order line' USING ERRCODE='23514';
        END IF;
    ELSIF active_state='ACTIVE' AND NOT EXISTS (
        SELECT 1 FROM public.fulfillment_tasks t WHERE t.order_id=NEW.order_id
          AND t.task_type='ACTIVATE' AND t.state='RUNNING' AND t.lease_until>CURRENT_TIMESTAMP
    ) THEN
        RAISE EXCEPTION 'profile activation requires a live activation claim' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER billing_profile_update_guard BEFORE UPDATE ON public.synthetic_billing_profiles
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_stage_line_guard();
CREATE TRIGGER service_inventory_update_guard BEFORE UPDATE ON public.service_inventory
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_stage_line_guard();

CREATE FUNCTION public.fulfillment_reservation_stop_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT status FROM public.product_orders WHERE id=NEW.order_id)='HELD' THEN
        RAISE EXCEPTION 'held order cannot reserve again' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER fulfillment_reservation_stop_guard BEFORE INSERT ON public.resource_reservations
    FOR EACH ROW EXECUTE FUNCTION public.fulfillment_reservation_stop_guard();
