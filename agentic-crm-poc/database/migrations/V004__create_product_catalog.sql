-- P3-M4: commercial definitions only. No purchased products, quotes or services.
-- Apply once after V003_1; publish revisions only after their complete fixture is loaded.

CREATE TABLE public.product_specifications (
    id uuid PRIMARY KEY,
    spec_ref text NOT NULL CHECK (spec_ref ~ '^[A-Z][A-Z0-9-]{1,63}$'),
    revision integer NOT NULL CHECK (revision > 0),
    name text NOT NULL CHECK (btrim(name) <> ''),
    role text NOT NULL CHECK (role IN ('SUBSCRIPTION', 'BASE_PLAN', 'ADDON')),
    characteristics jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(characteristics) = 'object'),
    valid_from date NOT NULL,
    valid_to date,
    CONSTRAINT product_specifications_valid_interval_check
        CHECK (valid_to IS NULL OR valid_to > valid_from),
    UNIQUE (spec_ref, revision)
);

CREATE TABLE public.product_offerings (
    id uuid PRIMARY KEY,
    offering_ref text NOT NULL CHECK (offering_ref ~ '^[A-Z][A-Z0-9-]{1,63}$'),
    revision integer NOT NULL CHECK (revision > 0),
    specification_id uuid NOT NULL REFERENCES public.product_specifications (id),
    name text NOT NULL CHECK (btrim(name) <> ''),
    lifecycle text NOT NULL CHECK (lifecycle IN ('ACTIVE', 'RETIRED')),
    characteristics jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(characteristics) = 'object'),
    valid_from date NOT NULL,
    valid_to date,
    market text NOT NULL DEFAULT 'INR_DEMO' CHECK (market = 'INR_DEMO'),
    connection_type text NOT NULL CHECK (connection_type IN ('POSTPAID', 'PREPAID', 'BOTH')),
    bundle_kind text CHECK (bundle_kind IN ('FAMILY_GROUP', 'FAMILY_PRIMARY', 'FAMILY_MEMBER')),
    CONSTRAINT product_offerings_valid_interval_check
        CHECK (valid_to IS NULL OR valid_to > valid_from),
    UNIQUE (offering_ref, revision),
    UNIQUE (id, offering_ref)
);

CREATE TABLE public.product_offering_prices (
    id uuid PRIMARY KEY,
    offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    charge_code text NOT NULL CHECK (charge_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
    kind text NOT NULL CHECK (kind IN ('RECURRING', 'ONE_TIME')),
    applicable_connection_type text NOT NULL DEFAULT 'POSTPAID'
        CHECK (applicable_connection_type IN ('POSTPAID', 'PREPAID')),
    amount numeric NOT NULL CHECK (amount >= 0 AND amount < 1000000000000 AND scale(amount) <= 2),
    currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
    period text CHECK (period IN ('MONTH', '30_DAYS')),
    tax_rate_bps integer NOT NULL CHECK (tax_rate_bps BETWEEN 0 AND 10000),
    valid_from date NOT NULL,
    valid_to date,
    CONSTRAINT product_offering_prices_kind_period_check
        CHECK ((kind = 'RECURRING' AND period IS NOT NULL)
            OR (kind = 'ONE_TIME' AND period IS NULL)),
    CONSTRAINT product_offering_prices_valid_interval_check
        CHECK (valid_to IS NULL OR valid_to > valid_from),
    UNIQUE (offering_id, charge_code, applicable_connection_type)
);

CREATE TABLE public.product_eligibility_rules (
    id uuid PRIMARY KEY,
    offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    rule_code text NOT NULL CHECK (rule_code IN
        ('ACCOUNT_TYPE', 'FAMILY_LINE_COUNT', 'SHARED_DATA_ACCEPTED', 'NO_GUARANTEED_LINE_QUOTA', 'DEMO_ZONE_A')),
    parameters jsonb NOT NULL CHECK (jsonb_typeof(parameters) = 'object'),
    rule_version integer NOT NULL CHECK (rule_version > 0),
    UNIQUE (offering_id, rule_code)
);

CREATE TABLE public.product_compatibility_rules (
    id uuid PRIMARY KEY,
    base_offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    addon_offering_id uuid NOT NULL REFERENCES public.product_offerings (id),
    max_quantity integer NOT NULL CHECK (max_quantity BETWEEN 1 AND 4),
    rule_version integer NOT NULL CHECK (rule_version > 0),
    CONSTRAINT product_compatibility_distinct_check CHECK (base_offering_id <> addon_offering_id),
    UNIQUE (base_offering_id, addon_offering_id)
);

CREATE TABLE public.catalog_revisions (
    revision text PRIMARY KEY CHECK (revision ~ '^[A-Z][A-Z0-9-]{1,63}$'),
    manifest_digest text CHECK (manifest_digest ~ '^[0-9a-f]{64}$'),
    published_at timestamptz,
    CONSTRAINT catalog_revisions_publication_check
        CHECK ((manifest_digest IS NULL) = (published_at IS NULL))
);

CREATE TABLE public.catalog_revision_offerings (
    catalog_revision text NOT NULL REFERENCES public.catalog_revisions (revision),
    offering_id uuid NOT NULL,
    offering_ref text NOT NULL,
    PRIMARY KEY (catalog_revision, offering_id),
    UNIQUE (catalog_revision, offering_ref),
    FOREIGN KEY (offering_id, offering_ref)
        REFERENCES public.product_offerings (id, offering_ref)
);

-- Serialize writes for the same public ref so concurrent inserts cannot create
-- overlapping ACTIVE definitions without requiring an extension.
CREATE FUNCTION public.catalog_check_offering() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    spec_role text;
    spec_start date;
    spec_end date;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('catalog:offering:' || NEW.offering_ref, 0));
    SELECT role, valid_from, valid_to INTO spec_role, spec_start, spec_end
    FROM public.product_specifications WHERE id = NEW.specification_id;
    IF NEW.connection_type = 'BOTH' AND spec_role <> 'ADDON' THEN
        RAISE EXCEPTION 'BOTH is allowed only for ADDON offerings' USING ERRCODE = '23514';
    END IF;
    IF NEW.bundle_kind IS NOT NULL AND spec_role NOT IN ('SUBSCRIPTION', 'BASE_PLAN') THEN
        RAISE EXCEPTION 'bundle kind requires a subscription or base plan' USING ERRCODE = '23514';
    END IF;
    IF NEW.valid_from < spec_start OR (spec_end IS NOT NULL AND
            (NEW.valid_to IS NULL OR NEW.valid_to > spec_end)) THEN
        RAISE EXCEPTION 'offering validity must fit its specification' USING ERRCODE = '23514';
    END IF;
    IF NEW.lifecycle = 'ACTIVE' AND EXISTS (
        SELECT 1 FROM public.product_offerings AS prior
        WHERE prior.offering_ref = NEW.offering_ref AND prior.lifecycle = 'ACTIVE'
          AND prior.id <> NEW.id
          AND daterange(prior.valid_from, prior.valid_to, '[)')
              && daterange(NEW.valid_from, NEW.valid_to, '[)')
    ) THEN
        RAISE EXCEPTION 'active offering validity overlaps another revision' USING ERRCODE = '23505';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_offerings_check_insert_update
    BEFORE INSERT OR UPDATE ON public.product_offerings
    FOR EACH ROW EXECUTE FUNCTION public.catalog_check_offering();

CREATE FUNCTION public.catalog_check_price() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    offer_start date;
    offer_end date;
    offer_type text;
BEGIN
    SELECT valid_from, valid_to, connection_type INTO offer_start, offer_end, offer_type
    FROM public.product_offerings WHERE id = NEW.offering_id;
    IF offer_type <> 'BOTH' AND NEW.applicable_connection_type <> offer_type THEN
        RAISE EXCEPTION 'price connection type must fit its offering' USING ERRCODE = '23514';
    END IF;
    IF NEW.valid_from < offer_start OR (offer_end IS NOT NULL AND
            (NEW.valid_to IS NULL OR NEW.valid_to > offer_end)) THEN
        RAISE EXCEPTION 'price validity must fit its offering' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_offering_prices_check_insert_update
    BEFORE INSERT OR UPDATE ON public.product_offering_prices
    FOR EACH ROW EXECUTE FUNCTION public.catalog_check_price();

CREATE FUNCTION public.catalog_check_compatibility() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    base_role text;
    addon_role text;
    base_type text;
    addon_type text;
BEGIN
    SELECT s.role, o.connection_type INTO base_role, base_type
    FROM public.product_offerings AS o JOIN public.product_specifications AS s ON s.id = o.specification_id
    WHERE o.id = NEW.base_offering_id;
    SELECT s.role, o.connection_type INTO addon_role, addon_type
    FROM public.product_offerings AS o JOIN public.product_specifications AS s ON s.id = o.specification_id
    WHERE o.id = NEW.addon_offering_id;
    IF base_role <> 'BASE_PLAN' OR addon_role <> 'ADDON'
        OR (addon_type <> 'BOTH' AND addon_type <> base_type) THEN
        RAISE EXCEPTION 'compatibility requires a matching base plan and add-on'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_compatibility_check_insert_update
    BEFORE INSERT OR UPDATE ON public.product_compatibility_rules
    FOR EACH ROW EXECUTE FUNCTION public.catalog_check_compatibility();

-- A published revision and everything reachable from its offering links are
-- append-only. Draft revisions may be assembled before publication.
CREATE FUNCTION public.catalog_guard_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.published_at IS NOT NULL THEN
            RAISE EXCEPTION 'published catalog revision is immutable' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.published_at IS NOT NULL OR NEW.revision <> OLD.revision THEN
        RAISE EXCEPTION 'published catalog revision is immutable' USING ERRCODE = '23514';
    END IF;
    IF NEW.published_at IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.catalog_revision_offerings WHERE catalog_revision = NEW.revision
    ) THEN
        RAISE EXCEPTION 'cannot publish an empty catalog revision' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER catalog_revisions_guard_update_delete
    BEFORE UPDATE OR DELETE ON public.catalog_revisions
    FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_revision();

CREATE FUNCTION public.catalog_guard_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    revision_ref text;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'catalog revision mapping cannot be updated' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        revision_ref := OLD.catalog_revision;
    ELSE
        revision_ref := NEW.catalog_revision;
    END IF;
    IF EXISTS (SELECT 1 FROM public.catalog_revisions
            WHERE revision = revision_ref AND published_at IS NOT NULL) THEN
        RAISE EXCEPTION 'published catalog mapping is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER catalog_revision_offerings_guard_all
    BEFORE INSERT OR UPDATE OR DELETE ON public.catalog_revision_offerings
    FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_mapping();

CREATE FUNCTION public.catalog_guard_definition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    linked boolean;
BEGIN
    IF TG_TABLE_NAME = 'product_specifications' THEN
        IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
        SELECT EXISTS (
            SELECT 1 FROM public.catalog_revision_offerings AS m
            JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
            JOIN public.product_offerings AS o ON o.id = m.offering_id
            WHERE r.published_at IS NOT NULL AND o.specification_id = OLD.id
        ) INTO linked;
    ELSIF TG_TABLE_NAME = 'product_offerings' THEN
        IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
        SELECT EXISTS (
            SELECT 1 FROM public.catalog_revision_offerings AS m
            JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
            WHERE r.published_at IS NOT NULL AND m.offering_id = OLD.id
        ) INTO linked;
    ELSIF TG_TABLE_NAME = 'product_compatibility_rules' THEN
        IF TG_OP = 'INSERT' THEN
            SELECT EXISTS (SELECT 1 FROM public.catalog_revision_offerings AS m
                JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
                WHERE r.published_at IS NOT NULL AND m.offering_id IN
                    (NEW.base_offering_id, NEW.addon_offering_id)) INTO linked;
        ELSIF TG_OP = 'DELETE' THEN
            SELECT EXISTS (SELECT 1 FROM public.catalog_revision_offerings AS m
                JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
                WHERE r.published_at IS NOT NULL AND m.offering_id IN
                    (OLD.base_offering_id, OLD.addon_offering_id)) INTO linked;
        ELSE
            SELECT EXISTS (SELECT 1 FROM public.catalog_revision_offerings AS m
                JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
                WHERE r.published_at IS NOT NULL AND m.offering_id IN
                    (OLD.base_offering_id, OLD.addon_offering_id,
                     NEW.base_offering_id, NEW.addon_offering_id)) INTO linked;
        END IF;
    ELSE
        IF TG_OP = 'INSERT' THEN
            SELECT EXISTS (SELECT 1 FROM public.catalog_revision_offerings AS m
                JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
                WHERE r.published_at IS NOT NULL AND m.offering_id = NEW.offering_id) INTO linked;
        ELSIF TG_OP = 'DELETE' THEN
            SELECT EXISTS (SELECT 1 FROM public.catalog_revision_offerings AS m
                JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
                WHERE r.published_at IS NOT NULL AND m.offering_id = OLD.offering_id) INTO linked;
        ELSE
            SELECT EXISTS (SELECT 1 FROM public.catalog_revision_offerings AS m
                JOIN public.catalog_revisions AS r ON r.revision = m.catalog_revision
                WHERE r.published_at IS NOT NULL AND m.offering_id IN
                    (OLD.offering_id, NEW.offering_id)) INTO linked;
        END IF;
    END IF;
    IF linked THEN
        RAISE EXCEPTION 'published catalog definition is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER product_specifications_guard_update_delete
    BEFORE UPDATE OR DELETE ON public.product_specifications
    FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_definition();
CREATE TRIGGER product_offerings_guard_update_delete
    BEFORE UPDATE OR DELETE ON public.product_offerings
    FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_definition();
CREATE TRIGGER product_offering_prices_guard_all
    BEFORE INSERT OR UPDATE OR DELETE ON public.product_offering_prices
    FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_definition();
CREATE TRIGGER product_eligibility_rules_guard_all
    BEFORE INSERT OR UPDATE OR DELETE ON public.product_eligibility_rules
    FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_definition();
CREATE TRIGGER product_compatibility_rules_guard_all
    BEFORE INSERT OR UPDATE OR DELETE ON public.product_compatibility_rules
    FOR EACH ROW EXECUTE FUNCTION public.catalog_guard_definition();

CREATE INDEX product_offerings_lookup_idx
    ON public.product_offerings (offering_ref, revision, id);
CREATE INDEX product_offerings_status_idx
    ON public.product_offerings (lifecycle, connection_type, valid_from, valid_to);
CREATE INDEX product_offering_prices_offering_idx
    ON public.product_offering_prices (offering_id);
CREATE INDEX product_compatibility_base_idx
    ON public.product_compatibility_rules (base_offering_id, addon_offering_id);

REVOKE ALL ON public.product_specifications, public.product_offerings,
    public.product_offering_prices, public.product_eligibility_rules,
    public.product_compatibility_rules, public.catalog_revisions,
    public.catalog_revision_offerings FROM PUBLIC;
GRANT SELECT ON public.product_specifications, public.product_offerings,
    public.product_offering_prices, public.product_eligibility_rules,
    public.product_compatibility_rules, public.catalog_revisions,
    public.catalog_revision_offerings TO agentic_crm_app;
