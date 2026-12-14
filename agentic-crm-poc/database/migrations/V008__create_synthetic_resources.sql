-- P3-M9: fictional resource pool. No network/SIM provisioning or order activation.
CREATE TABLE public.resource_inventory (
    id uuid PRIMARY KEY,
    resource_ref text NOT NULL UNIQUE CHECK (resource_ref ~ '^(SIM|MSISDN)-[0-9]{6}$'),
    resource_type text NOT NULL CHECK (resource_type IN ('SIM','MSISDN')),
    synthetic_identifier text NOT NULL,
    status text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','RESERVED','ASSIGNED')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    UNIQUE (resource_type,synthetic_identifier),
    UNIQUE (id,resource_type),
    CHECK (resource_ref LIKE resource_type || '-%')
);

CREATE TABLE public.resource_reservations (
    id uuid PRIMARY KEY,
    resource_id uuid NOT NULL,
    resource_type text NOT NULL,
    order_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    billing_account_id uuid NOT NULL,
    line_key text NOT NULL CHECK (line_key ~ '^[A-Za-z0-9_-]{1,32}$'),
    state text NOT NULL CHECK (state IN ('HELD','ASSIGNED','RELEASED','EXPIRED')),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at timestamptz,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    FOREIGN KEY (resource_id,resource_type) REFERENCES public.resource_inventory (id,resource_type),
    FOREIGN KEY (order_id,customer_id,billing_account_id)
        REFERENCES public.product_orders (id,customer_id,billing_account_id),
    CHECK ((state IN ('HELD','ASSIGNED')) = (ended_at IS NULL)),
    CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX resource_one_live_claim ON public.resource_reservations(resource_id)
    WHERE state IN ('HELD','ASSIGNED');
CREATE UNIQUE INDEX resource_one_live_line_type ON public.resource_reservations(order_id,line_key,resource_type)
    WHERE state IN ('HELD','ASSIGNED');
CREATE INDEX resource_reservation_expiry ON public.resource_reservations(expires_at,order_id)
    WHERE state='HELD';

CREATE TABLE public.resource_assignments (
    id uuid PRIMARY KEY,
    reservation_id uuid NOT NULL UNIQUE REFERENCES public.resource_reservations(id),
    resource_id uuid NOT NULL,
    resource_type text NOT NULL,
    subscription_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    billing_account_id uuid NOT NULL,
    assigned_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    released_at timestamptz,
    FOREIGN KEY (resource_id,resource_type) REFERENCES public.resource_inventory(id,resource_type),
    FOREIGN KEY (subscription_id,customer_id,billing_account_id)
        REFERENCES public.product_inventory(id,customer_id,billing_account_id),
    UNIQUE (reservation_id,resource_id),
    CHECK (released_at IS NULL OR released_at > assigned_at)
);
CREATE UNIQUE INDEX resource_one_active_assignment ON public.resource_assignments(resource_id)
    WHERE released_at IS NULL;
CREATE UNIQUE INDEX resource_one_active_subscription_type
    ON public.resource_assignments(subscription_id,resource_type) WHERE released_at IS NULL;

-- Cross-table guards also protect direct SQL callers with table privileges.
CREATE FUNCTION public.resource_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE order_status text; resource_status text; line_exists boolean;
BEGIN
    IF TG_OP='INSERT' THEN
        SELECT status INTO order_status FROM public.product_orders WHERE id=NEW.order_id FOR UPDATE;
        IF order_status NOT IN ('ACKNOWLEDGED','IN_PROGRESS','HELD') THEN
            RAISE EXCEPTION 'order cannot hold resources' USING ERRCODE='23514';
        END IF;
        SELECT EXISTS (SELECT 1 FROM public.product_order_items
            WHERE order_id=NEW.order_id AND line_key=NEW.line_key AND role='SUBSCRIPTION') INTO line_exists;
        IF NOT line_exists OR NEW.state<>'HELD' OR NEW.expires_at<=CURRENT_TIMESTAMP THEN
            RAISE EXCEPTION 'invalid resource reservation line or expiry' USING ERRCODE='23514';
        END IF;
        SELECT status INTO resource_status FROM public.resource_inventory WHERE id=NEW.resource_id FOR UPDATE;
        IF resource_status<>'AVAILABLE' THEN
            RAISE EXCEPTION 'resource is unavailable' USING ERRCODE='23514';
        END IF;
    ELSIF TG_OP='UPDATE' THEN
        IF NEW.version<>OLD.version+1 OR OLD.state<>'HELD' OR NOT (
           -- An operator may shorten a hold; application role lacks expiry update privilege.
           ((to_jsonb(OLD)-'expires_at'-'version') IS NOT DISTINCT FROM
            (to_jsonb(NEW)-'expires_at'-'version') AND NEW.expires_at<OLD.expires_at)
           OR
           ((to_jsonb(OLD)-'state'-'ended_at'-'version') IS NOT DISTINCT FROM
            (to_jsonb(NEW)-'state'-'ended_at'-'version') AND
            NEW.state IN ('RELEASED','EXPIRED','ASSIGNED') AND
            ((NEW.state='ASSIGNED' AND NEW.expires_at>CURRENT_TIMESTAMP AND NEW.ended_at IS NULL)
             OR (NEW.state<>'ASSIGNED' AND NEW.ended_at IS NOT NULL)))) THEN
            RAISE EXCEPTION 'invalid resource reservation transition' USING ERRCODE='23514';
        END IF;
    ELSE
        RAISE EXCEPTION 'resource reservation history cannot be deleted' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER resource_reservation_guard BEFORE INSERT OR UPDATE OR DELETE
    ON public.resource_reservations FOR EACH ROW EXECUTE FUNCTION public.resource_reservation_guard();

CREATE FUNCTION public.resource_assignment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE held public.resource_reservations%ROWTYPE; product_role text;
BEGIN
    IF TG_OP<>'INSERT' THEN
        RAISE EXCEPTION 'resource assignment is immutable' USING ERRCODE='23514';
    END IF;
    SELECT * INTO held FROM public.resource_reservations WHERE id=NEW.reservation_id FOR UPDATE;
    SELECT role INTO product_role FROM public.product_inventory WHERE id=NEW.subscription_id;
    IF held.state<>'ASSIGNED' OR held.expires_at<=NEW.assigned_at OR
       (held.resource_id,held.resource_type,held.customer_id,held.billing_account_id)
       IS DISTINCT FROM (NEW.resource_id,NEW.resource_type,NEW.customer_id,NEW.billing_account_id) OR
       product_role<>'SUBSCRIPTION' THEN
        RAISE EXCEPTION 'assignment requires current owned subscription reservation' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER resource_assignment_guard BEFORE INSERT OR UPDATE OR DELETE
    ON public.resource_assignments FOR EACH ROW EXECUTE FUNCTION public.resource_assignment_guard();

CREATE FUNCTION public.resource_consistency_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE resource uuid; inventory_state text; held_count integer; assigned_count integer;
BEGIN
    IF TG_TABLE_NAME='resource_inventory' THEN
        resource := NEW.id;
    ELSE
        resource := NEW.resource_id;
    END IF;
    SELECT status INTO inventory_state FROM public.resource_inventory WHERE id=resource;
    SELECT count(*) FILTER (WHERE state='HELD'),count(*) FILTER (WHERE state='ASSIGNED')
      INTO held_count,assigned_count FROM public.resource_reservations
      WHERE resource_id=resource AND state IN ('HELD','ASSIGNED');
    IF (inventory_state='AVAILABLE' AND held_count+assigned_count<>0) OR
       (inventory_state='RESERVED' AND (held_count<>1 OR assigned_count<>0)) OR
       (inventory_state='ASSIGNED' AND (held_count<>0 OR assigned_count<>1)) THEN
        RAISE EXCEPTION 'resource inventory and live reservation disagree' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER resource_inventory_consistency
    AFTER INSERT OR UPDATE ON public.resource_inventory
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.resource_consistency_guard();
CREATE CONSTRAINT TRIGGER resource_reservation_consistency
    AFTER INSERT OR UPDATE ON public.resource_reservations
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.resource_consistency_guard();

REVOKE ALL ON public.resource_inventory,public.resource_reservations,public.resource_assignments FROM PUBLIC;
GRANT SELECT ON public.resource_inventory,public.resource_reservations,public.resource_assignments TO agentic_crm_app;
GRANT UPDATE(status,version) ON public.resource_inventory TO agentic_crm_app;
GRANT INSERT,UPDATE(state,ended_at,version) ON public.resource_reservations TO agentic_crm_app;
-- M10 owns assignment insert and subscription activation grants.
