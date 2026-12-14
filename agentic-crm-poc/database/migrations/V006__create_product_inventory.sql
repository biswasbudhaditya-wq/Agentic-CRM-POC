-- P3-M6: common operational product inventory. Apply once after V005.
-- M6 deliberately grants the application read access only. M10 may grant a trusted
-- activation writer after order/task/resource validation exists.
CREATE SEQUENCE public.product_public_ref_seq AS bigint START WITH 1;

CREATE TABLE public.product_inventory (
    id uuid PRIMARY KEY,
    product_ref text NOT NULL UNIQUE DEFAULT
        ('PRD-' || lpad(nextval('public.product_public_ref_seq')::text, 6, '0')),
    CONSTRAINT product_inventory_public_ref_check CHECK (product_ref ~ '^PRD-[0-9]{6,}$'),
    role text NOT NULL CHECK (role IN ('SUBSCRIPTION','BASE_PLAN','ADDON')),
    customer_id uuid NOT NULL REFERENCES public.customers (id),
    billing_account_id uuid NOT NULL,
    offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    catalog_revision text NOT NULL,
    originating_order_item_id uuid UNIQUE,
    status text NOT NULL CHECK (status IN ('PENDING','ACTIVE','TERMINATED')),
    active_from timestamptz,
    active_to timestamptz,
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id,customer_id,billing_account_id),
    FOREIGN KEY (billing_account_id,customer_id)
        REFERENCES public.billing_accounts (id,customer_id),
    FOREIGN KEY (catalog_revision,offering_id)
        REFERENCES public.catalog_revision_offerings (catalog_revision,offering_id),
    CONSTRAINT product_inventory_lifecycle_check CHECK (
        (status='PENDING' AND active_from IS NULL AND active_to IS NULL) OR
        (status='ACTIVE' AND active_from IS NOT NULL AND active_to IS NULL) OR
        (status='TERMINATED' AND active_from IS NOT NULL AND active_to > active_from))
);

CREATE TABLE public.product_relationships (
    parent_id uuid NOT NULL,
    child_id uuid NOT NULL UNIQUE,
    customer_id uuid NOT NULL,
    billing_account_id uuid NOT NULL,
    relation text NOT NULL CHECK (relation IN ('BASE_PLAN','ADDON')),
    effective_from timestamptz,
    effective_to timestamptz,
    PRIMARY KEY (parent_id,child_id),
    CHECK (parent_id <> child_id),
    CHECK (effective_to IS NULL OR effective_from IS NOT NULL AND effective_to > effective_from),
    FOREIGN KEY (parent_id,customer_id,billing_account_id)
        REFERENCES public.product_inventory (id,customer_id,billing_account_id)
        DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (child_id,customer_id,billing_account_id)
        REFERENCES public.product_inventory (id,customer_id,billing_account_id)
        DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE public.product_characteristics (
    product_id uuid NOT NULL REFERENCES public.product_inventory (id) ON DELETE RESTRICT,
    characteristic_code text NOT NULL CHECK (characteristic_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
    typed_value jsonb NOT NULL CHECK (jsonb_typeof(typed_value) IN ('string','number','boolean','object','array')),
    PRIMARY KEY (product_id,characteristic_code)
);

CREATE TABLE public.product_prices (
    product_id uuid NOT NULL REFERENCES public.product_inventory (id) ON DELETE RESTRICT,
    charge_code text NOT NULL CHECK (charge_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
    quote_price_component_id uuid UNIQUE REFERENCES public.quote_price_components (id),
    kind text NOT NULL CHECK (kind IN ('RECURRING','ONE_TIME')),
    net_amount numeric(14,2) NOT NULL CHECK (net_amount >= 0),
    tax_amount numeric(14,2) NOT NULL CHECK (tax_amount >= 0),
    gross_amount numeric(14,2) NOT NULL CHECK (gross_amount = net_amount + tax_amount),
    currency text NOT NULL DEFAULT 'INR' CHECK (currency='INR'),
    period text,
    tax_rate_bps integer NOT NULL CHECK (tax_rate_bps BETWEEN 0 AND 10000),
    PRIMARY KEY (product_id,charge_code),
    CHECK ((kind='RECURRING' AND period IN ('MONTH','30_DAYS')) OR
           (kind='ONE_TIME' AND period IS NULL))
);

CREATE TABLE public.subscription_groups (
    id uuid PRIMARY KEY,
    customer_id uuid NOT NULL,
    billing_account_id uuid NOT NULL,
    source_quote_id uuid REFERENCES public.quotes (id),
    group_offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    catalog_revision text NOT NULL,
    shared_allowance_gb integer NOT NULL CHECK (shared_allowance_gb > 0),
    status text NOT NULL CHECK (status IN ('PENDING','ACTIVE','TERMINATED')),
    version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
    UNIQUE (id,customer_id,billing_account_id),
    FOREIGN KEY (billing_account_id,customer_id)
        REFERENCES public.billing_accounts (id,customer_id),
    FOREIGN KEY (catalog_revision,group_offering_id)
        REFERENCES public.catalog_revision_offerings (catalog_revision,offering_id)
);

CREATE TABLE public.subscription_group_members (
    group_id uuid NOT NULL,
    subscription_id uuid NOT NULL UNIQUE,
    customer_id uuid NOT NULL,
    billing_account_id uuid NOT NULL,
    member_role text NOT NULL CHECK (member_role IN ('PRIMARY','MEMBER')),
    PRIMARY KEY (group_id,subscription_id),
    FOREIGN KEY (group_id,customer_id,billing_account_id)
        REFERENCES public.subscription_groups (id,customer_id,billing_account_id)
        DEFERRABLE INITIALLY DEFERRED,
    FOREIGN KEY (subscription_id,customer_id,billing_account_id)
        REFERENCES public.product_inventory (id,customer_id,billing_account_id)
        DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX subscription_groups_one_primary_idx
    ON public.subscription_group_members (group_id) WHERE member_role='PRIMARY';

-- Catalog role and lifecycle are checked at insertion; ownership, role and
-- commercial identity cannot later be rewritten as a different product.
CREATE FUNCTION public.inventory_guard_product() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE catalog_role text; offering_type text; account_type text; catalog_published timestamptz;
BEGIN
    IF TG_OP='DELETE' THEN
        RAISE EXCEPTION 'product history cannot be deleted' USING ERRCODE='23514';
    END IF;
    IF TG_OP='UPDATE' THEN
        IF (OLD.id,OLD.product_ref,OLD.role,OLD.customer_id,OLD.billing_account_id,
            OLD.offering_id,OLD.catalog_revision,OLD.originating_order_item_id,OLD.created_at)
           IS DISTINCT FROM
           (NEW.id,NEW.product_ref,NEW.role,NEW.customer_id,NEW.billing_account_id,
            NEW.offering_id,NEW.catalog_revision,NEW.originating_order_item_id,NEW.created_at)
           OR NEW.version <> OLD.version+1
           OR NOT ((OLD.status='PENDING' AND NEW.status IN ('ACTIVE','TERMINATED')) OR
                   (OLD.status='ACTIVE' AND NEW.status='TERMINATED')) THEN
            RAISE EXCEPTION 'product commercial identity or lifecycle is immutable' USING ERRCODE='23514';
        END IF;
    END IF;
    SELECT s.role,o.connection_type INTO catalog_role,offering_type FROM public.product_offerings o
    JOIN public.product_specifications s ON s.id=o.specification_id WHERE o.id=NEW.offering_id;
    IF catalog_role IS DISTINCT FROM NEW.role THEN
        RAISE EXCEPTION 'product role differs from catalog offering role' USING ERRCODE='23514';
    END IF;
    SELECT b.account_type INTO account_type FROM public.billing_accounts b
        WHERE b.id=NEW.billing_account_id AND b.customer_id=NEW.customer_id;
    IF account_type IS NOT NULL AND offering_type NOT IN (account_type,'BOTH') THEN
        RAISE EXCEPTION 'product offering differs from billing account type' USING ERRCODE='23514';
    END IF;
    SELECT published_at INTO catalog_published FROM public.catalog_revisions
        WHERE revision=NEW.catalog_revision;
    IF NEW.status='ACTIVE' AND catalog_published IS NULL THEN
        RAISE EXCEPTION 'active product requires a published catalog revision' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_inventory_guard BEFORE INSERT OR UPDATE OR DELETE ON public.product_inventory
    FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_product();

CREATE FUNCTION public.inventory_validate_tree() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE product public.product_inventory%ROWTYPE;
        parent public.product_inventory%ROWTYPE;
        link public.product_relationships%ROWTYPE;
        product_id uuid;
        parent_id uuid;
        base_count integer;
BEGIN
    -- The parent row lock serializes concurrent child additions for one subscription.
    IF TG_TABLE_NAME='product_relationships' THEN
        product_id := CASE WHEN TG_OP='DELETE' THEN OLD.child_id ELSE NEW.child_id END;
        parent_id := CASE WHEN TG_OP='DELETE' THEN OLD.parent_id ELSE NEW.parent_id END;
    ELSE
        product_id := CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
    END IF;
    SELECT * INTO product FROM public.product_inventory WHERE id=product_id;
    IF product.id IS NOT NULL THEN
        IF product.role<>'SUBSCRIPTION' THEN
            SELECT * INTO link FROM public.product_relationships WHERE child_id=product.id;
            IF link.child_id IS NULL THEN
                RAISE EXCEPTION 'orphan product child' USING ERRCODE='23514';
            END IF;
            parent_id := link.parent_id;
            SELECT * INTO parent FROM public.product_inventory WHERE id=link.parent_id FOR UPDATE;
            IF parent.role<>'SUBSCRIPTION' OR link.relation<>product.role THEN
                RAISE EXCEPTION 'invalid product relationship roles' USING ERRCODE='23514';
            END IF;
            IF (link.effective_from,link.effective_to) IS DISTINCT FROM
               (product.active_from,product.active_to) THEN
                RAISE EXCEPTION 'relationship dates must match child assignment' USING ERRCODE='23514';
            END IF;
            IF product.status='ACTIVE' AND parent.status<>'ACTIVE' OR
               product.status<>'PENDING' AND parent.status='PENDING' OR
               product.active_from IS NOT NULL AND
                   (parent.active_from IS NULL OR product.active_from<parent.active_from) OR
               product.active_to IS NOT NULL AND parent.active_to IS NOT NULL
                   AND product.active_to>parent.active_to THEN
                RAISE EXCEPTION 'child lifecycle must fit active parent' USING ERRCODE='23514';
            END IF;
        ELSIF EXISTS (SELECT 1 FROM public.product_relationships WHERE child_id=product.id) THEN
            RAISE EXCEPTION 'subscription cannot be a child' USING ERRCODE='23514';
        END IF;
        IF product.role='SUBSCRIPTION' THEN
            IF product.status<>'ACTIVE' AND EXISTS (
                SELECT 1 FROM public.subscription_group_members m
                JOIN public.subscription_groups g ON g.id=m.group_id
                WHERE m.subscription_id=product.id AND g.status='ACTIVE') THEN
                RAISE EXCEPTION 'active family member cannot be nonactive' USING ERRCODE='23514';
            END IF;
            IF EXISTS (SELECT 1 FROM public.product_relationships r
                JOIN public.product_inventory a ON a.id=r.child_id AND a.status='ACTIVE'
                WHERE r.parent_id=product.id AND r.relation='ADDON' AND NOT EXISTS (
                    SELECT 1 FROM public.product_relationships b
                    JOIN public.product_inventory p ON p.id=b.child_id AND p.status='ACTIVE'
                    JOIN public.product_compatibility_rules c
                        ON c.base_offering_id=p.offering_id AND c.addon_offering_id=a.offering_id
                    WHERE b.parent_id=product.id AND b.relation='BASE_PLAN')) THEN
                RAISE EXCEPTION 'active add-on lacks base-plan compatibility' USING ERRCODE='23514';
            END IF;
            SELECT count(*) INTO base_count FROM public.product_relationships r
            JOIN public.product_inventory c ON c.id=r.child_id
            WHERE r.parent_id=product.id AND r.relation='BASE_PLAN' AND c.status='ACTIVE';
            IF product.status='ACTIVE' AND base_count<>1 OR base_count>1 THEN
                RAISE EXCEPTION 'active subscription requires exactly one active base plan' USING ERRCODE='23514';
            END IF;
            IF product.status<>'ACTIVE' AND EXISTS (
                SELECT 1 FROM public.product_relationships r
                JOIN public.product_inventory c ON c.id=r.child_id
                WHERE r.parent_id=product.id AND c.status='ACTIVE') THEN
                RAISE EXCEPTION 'nonactive subscription has active children' USING ERRCODE='23514';
            END IF;
        END IF;
    END IF;
    IF parent_id IS NOT NULL THEN
        SELECT * INTO parent FROM public.product_inventory WHERE id=parent_id FOR UPDATE;
        SELECT count(*) INTO base_count FROM public.product_relationships r
        JOIN public.product_inventory c ON c.id=r.child_id
        WHERE r.parent_id=parent.id AND r.relation='BASE_PLAN' AND c.status='ACTIVE';
        IF parent.status='ACTIVE' AND base_count<>1 OR base_count>1 THEN
            RAISE EXCEPTION 'active subscription requires exactly one active base plan' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER product_inventory_tree_check AFTER INSERT OR UPDATE OR DELETE
    ON public.product_inventory DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.inventory_validate_tree();
CREATE CONSTRAINT TRIGGER product_relationships_tree_check AFTER INSERT OR UPDATE OR DELETE
    ON public.product_relationships DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.inventory_validate_tree();

CREATE FUNCTION public.inventory_guard_relation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP<>'INSERT' THEN
        RAISE EXCEPTION 'product relationship history is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_relationships_guard BEFORE UPDATE OR DELETE ON public.product_relationships
    FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_relation();

CREATE FUNCTION public.inventory_guard_price() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source record;
BEGIN
    IF TG_OP<>'INSERT' THEN
        RAISE EXCEPTION 'agreed product snapshot is immutable' USING ERRCODE='23514';
    END IF;
    IF NEW.quote_price_component_id IS NOT NULL THEN
        SELECT q.customer_id,q.account_id,qi.offering_id,qi.role,
            c.charge_code,c.kind,c.net_amount,c.tax_amount,c.gross_amount,c.period
          INTO source FROM public.quote_price_components c
          JOIN public.quote_items qi ON qi.id=c.quote_item_id
          JOIN public.quotes q ON q.id=qi.quote_id
          WHERE c.id=NEW.quote_price_component_id;
        IF NOT EXISTS (SELECT 1 FROM public.product_inventory p WHERE p.id=NEW.product_id
            AND p.customer_id=source.customer_id AND p.billing_account_id=source.account_id
            AND p.offering_id=source.offering_id AND p.role=source.role)
           OR (NEW.charge_code,NEW.kind,NEW.net_amount,NEW.tax_amount,NEW.gross_amount,NEW.period)
              IS DISTINCT FROM
              (source.charge_code,source.kind,source.net_amount,source.tax_amount,
               source.gross_amount,source.period) THEN
            RAISE EXCEPTION 'agreed price differs from source quote component' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_prices_guard BEFORE INSERT OR UPDATE OR DELETE ON public.product_prices
    FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_price();
CREATE TRIGGER product_characteristics_guard BEFORE UPDATE OR DELETE ON public.product_characteristics
    FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_price();

CREATE FUNCTION public.inventory_guard_group() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE bundle text; allowance integer; quote_owner record;
BEGIN
    IF TG_OP='DELETE' OR TG_OP='UPDATE' THEN
        RAISE EXCEPTION 'family group metadata is immutable in this PoC' USING ERRCODE='23514';
    END IF;
    SELECT o.bundle_kind, (o.characteristics->>'familySharedDataGb')::integer
        INTO bundle,allowance FROM public.product_offerings o WHERE o.id=NEW.group_offering_id;
    IF bundle IS DISTINCT FROM 'FAMILY_GROUP' OR allowance IS DISTINCT FROM NEW.shared_allowance_gb THEN
        RAISE EXCEPTION 'family group offering or allowance mismatch' USING ERRCODE='23514';
    END IF;
    IF NEW.source_quote_id IS NOT NULL THEN
        SELECT customer_id,account_id INTO quote_owner FROM public.quotes WHERE id=NEW.source_quote_id;
        IF quote_owner.customer_id IS DISTINCT FROM NEW.customer_id OR
           quote_owner.account_id IS DISTINCT FROM NEW.billing_account_id THEN
            RAISE EXCEPTION 'family source quote belongs to another scope' USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER subscription_groups_guard BEFORE INSERT OR UPDATE OR DELETE ON public.subscription_groups
    FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_group();

CREATE FUNCTION public.inventory_guard_group_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP<>'INSERT' THEN
        RAISE EXCEPTION 'family membership history is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER subscription_group_members_guard BEFORE UPDATE OR DELETE ON public.subscription_group_members
    FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_group_member();

CREATE FUNCTION public.inventory_validate_group() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_group_id uuid; family public.subscription_groups%ROWTYPE;
        expected_count integer; member_count integer; primary_count integer;
BEGIN
    IF TG_TABLE_NAME='subscription_groups' THEN
        IF TG_OP='DELETE' THEN v_group_id := OLD.id; ELSE v_group_id := NEW.id; END IF;
    ELSE
        IF TG_OP='DELETE' THEN v_group_id := OLD.group_id; ELSE v_group_id := NEW.group_id; END IF;
    END IF;
    SELECT * INTO family FROM public.subscription_groups WHERE id=v_group_id FOR UPDATE;
    IF family.id IS NULL THEN RETURN NULL; END IF;
    SELECT (o.characteristics->>'familyLineCount')::integer INTO expected_count
        FROM public.product_offerings o WHERE o.id=family.group_offering_id;
    SELECT count(*),count(*) FILTER (WHERE m.member_role='PRIMARY')
        INTO member_count,primary_count
        FROM public.subscription_group_members m WHERE m.group_id=v_group_id;
    IF family.status='ACTIVE' AND (member_count<>expected_count OR primary_count<>1) THEN
        RAISE EXCEPTION 'active family requires exact members and one primary' USING ERRCODE='23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.subscription_group_members m
        JOIN public.product_inventory p ON p.id=m.subscription_id
        WHERE m.group_id=v_group_id AND (p.role<>'SUBSCRIPTION' OR
            (family.status='ACTIVE' AND p.status<>'ACTIVE'))) THEN
        RAISE EXCEPTION 'family members must be active subscriptions in an active group' USING ERRCODE='23514';
    END IF;
    IF family.status='ACTIVE' AND EXISTS (
        SELECT 1 FROM public.subscription_group_members m
        JOIN public.product_offerings g ON g.id=family.group_offering_id
        WHERE m.group_id=v_group_id AND NOT EXISTS (
            SELECT 1 FROM public.product_relationships r
            JOIN public.product_inventory p ON p.id=r.child_id AND p.status='ACTIVE'
            JOIN public.product_offerings o ON o.id=p.offering_id
            WHERE r.parent_id=m.subscription_id AND r.relation='BASE_PLAN'
              AND o.characteristics->>'familyGroupRef'=g.offering_ref
              AND o.bundle_kind=CASE WHEN m.member_role='PRIMARY'
                  THEN 'FAMILY_PRIMARY' ELSE 'FAMILY_MEMBER' END)) THEN
        RAISE EXCEPTION 'family member base-plan role or group mismatch' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER subscription_groups_check AFTER INSERT OR UPDATE OR DELETE
    ON public.subscription_groups DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.inventory_validate_group();
CREATE CONSTRAINT TRIGGER subscription_group_members_check AFTER INSERT OR UPDATE OR DELETE
    ON public.subscription_group_members DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.inventory_validate_group();

CREATE INDEX product_inventory_scope_idx ON public.product_inventory
    (customer_id,billing_account_id,role,status,product_ref);
CREATE INDEX product_relationships_parent_idx ON public.product_relationships (parent_id,relation);
CREATE INDEX product_group_members_group_idx ON public.subscription_group_members (group_id,member_role);

REVOKE ALL ON public.product_inventory,public.product_relationships,public.product_characteristics,
    public.product_prices,public.subscription_groups,public.subscription_group_members FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.product_public_ref_seq FROM PUBLIC;
GRANT SELECT ON public.product_inventory,public.product_relationships,public.product_characteristics,
    public.product_prices,public.subscription_groups,public.subscription_group_members TO agentic_crm_app;
