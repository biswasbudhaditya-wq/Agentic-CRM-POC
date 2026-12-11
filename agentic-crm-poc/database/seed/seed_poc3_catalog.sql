-- Synthetic CAT-DEMO-1 only. Apply with psql -1 after V004 on a verified target.
-- Idempotence is checked against every expected row before publication or return.
CREATE OR REPLACE FUNCTION pg_temp.catalog_id(family text, fixture_key text)
RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT md5('agentic-crm:CAT-DEMO-1:' || family || ':' || fixture_key)::uuid
$$;

CREATE TEMP TABLE fixture_specs ON COMMIT DROP AS
SELECT pg_temp.catalog_id('SPEC', ref || ':' || rev) AS id, ref AS spec_ref,
    rev AS revision, label AS name, role, '{}'::jsonb AS characteristics,
    starts AS valid_from, ends AS valid_to
FROM (VALUES
    ('MOB-POST',1,'Postpaid mobile subscription','SUBSCRIPTION',DATE '2026-12-01',NULL::date),
    ('MOB-PRE',1,'Prepaid mobile subscription','SUBSCRIPTION',DATE '2026-12-01',NULL::date),
    ('PLAN-POST',1,'Historical postpaid plan','BASE_PLAN',DATE '2026-11-01',DATE '2026-12-01'),
    ('PLAN-POST',2,'Postpaid rate plan','BASE_PLAN',DATE '2026-12-01',NULL::date),
    ('PLAN-PRE',1,'Prepaid rate plan','BASE_PLAN',DATE '2026-12-01',NULL::date),
    ('ADD-DATA',1,'Additional data','ADDON',DATE '2026-12-01',NULL::date),
    ('ADD-OTT',1,'OTT tier','ADDON',DATE '2026-12-01',NULL::date),
    ('ADD-ROAM',1,'Demo zone A roaming','ADDON',DATE '2026-12-01',NULL::date)
) AS v(ref,rev,label,role,starts,ends);

CREATE TEMP TABLE fixture_offers ON COMMIT DROP AS
SELECT pg_temp.catalog_id('OFFER', ref) AS id, ref AS offering_ref, 1 AS revision,
    s.id AS specification_id, label AS name, lifecycle,
    v.characteristics::jsonb AS characteristics, starts AS valid_from, ends AS valid_to,
    'INR_DEMO'::text AS market, connection_type, bundle_kind
FROM (VALUES
    ('MOB-POST','Postpaid subscription','MOB-POST',1,'ACTIVE','POSTPAID',NULL::text,'{}',DATE '2026-12-01',NULL::date),
    ('MOB-PRE','Prepaid subscription','MOB-PRE',1,'ACTIVE','PREPAID',NULL::text,'{}',DATE '2026-12-01',NULL::date),
    ('POST-299','Essential 299','PLAN-POST',2,'ACTIVE','POSTPAID',NULL::text,'{"dataGb":20,"ottTier":"NONE"}',DATE '2026-12-01',NULL::date),
    ('POST-399','Smart 399','PLAN-POST',2,'ACTIVE','POSTPAID',NULL::text,'{"dataGb":50,"ottTier":"NONE"}',DATE '2026-12-01',NULL::date),
    ('POST-499','Connect 499','PLAN-POST',2,'ACTIVE','POSTPAID',NULL::text,'{"dataGb":75,"ottTier":"BASIC"}',DATE '2026-12-01',NULL::date),
    ('POST-599','Max 599','PLAN-POST',2,'ACTIVE','POSTPAID',NULL::text,'{"dataGb":100,"ottTier":"PREMIUM"}',DATE '2026-12-01',NULL::date),
    ('POST-799','Global 799','PLAN-POST',2,'ACTIVE','POSTPAID',NULL::text,'{"dataGb":100,"ottTier":"PREMIUM","roamingZone":"DEMO_A","roamingDataGb":5,"roamingDays":7}',DATE '2026-12-01',NULL::date),
    ('PRE-199','Prepaid 199','PLAN-PRE',1,'ACTIVE','PREPAID',NULL::text,'{"dataGb":10,"ottTier":"NONE"}',DATE '2026-12-01',NULL::date),
    ('PRE-349','Prepaid 349','PLAN-PRE',1,'ACTIVE','PREPAID',NULL::text,'{"dataGb":30,"ottTier":"NONE"}',DATE '2026-12-01',NULL::date),
    ('PRE-499','Prepaid 499','PLAN-PRE',1,'ACTIVE','PREPAID',NULL::text,'{"dataGb":60,"ottTier":"BASIC"}',DATE '2026-12-01',NULL::date),
    ('POST-OLD','Legacy 249','PLAN-POST',1,'RETIRED','POSTPAID',NULL::text,'{"dataGb":100,"ottTier":"NONE"}',DATE '2026-11-01',DATE '2026-12-01'),
    ('FAMILY-899','Family 899','MOB-POST',1,'ACTIVE','POSTPAID','FAMILY_GROUP','{"familyGroupRef":"FAMILY-899","familyLineCount":3,"familySharedDataGb":150}',DATE '2026-12-01',NULL::date),
    ('F899-P','Family 899 primary','PLAN-POST',2,'ACTIVE','POSTPAID','FAMILY_PRIMARY','{"familyGroupRef":"FAMILY-899","familyLineCount":3,"familySharedDataGb":150,"familyMemberRole":"PRIMARY","ottTier":"BASIC"}',DATE '2026-12-01',NULL::date),
    ('F899-M','Family 899 member','PLAN-POST',2,'ACTIVE','POSTPAID','FAMILY_MEMBER','{"familyGroupRef":"FAMILY-899","familyLineCount":3,"familyMemberRole":"MEMBER"}',DATE '2026-12-01',NULL::date),
    ('FAMILY-1199','Family 1199','MOB-POST',1,'ACTIVE','POSTPAID','FAMILY_GROUP','{"familyGroupRef":"FAMILY-1199","familyLineCount":4,"familySharedDataGb":250}',DATE '2026-12-01',NULL::date),
    ('F1199-P','Family 1199 primary','PLAN-POST',2,'ACTIVE','POSTPAID','FAMILY_PRIMARY','{"familyGroupRef":"FAMILY-1199","familyLineCount":4,"familySharedDataGb":250,"familyMemberRole":"PRIMARY","ottTier":"PREMIUM"}',DATE '2026-12-01',NULL::date),
    ('F1199-M','Family 1199 member','PLAN-POST',2,'ACTIVE','POSTPAID','FAMILY_MEMBER','{"familyGroupRef":"FAMILY-1199","familyLineCount":4,"familyMemberRole":"MEMBER"}',DATE '2026-12-01',NULL::date),
    ('DATA10','Data 10 GB','ADD-DATA',1,'ACTIVE','BOTH',NULL::text,'{"dataGb":10,"addonCategory":"DATA"}',DATE '2026-12-01',NULL::date),
    ('DATA25','Data 25 GB','ADD-DATA',1,'ACTIVE','BOTH',NULL::text,'{"dataGb":25,"addonCategory":"DATA"}',DATE '2026-12-01',NULL::date),
    ('OTT-P','Premium OTT','ADD-OTT',1,'ACTIVE','BOTH',NULL::text,'{"ottTier":"PREMIUM","addonCategory":"OTT"}',DATE '2026-12-01',NULL::date),
    ('ROAM-A','Roaming demo zone A','ADD-ROAM',1,'ACTIVE','POSTPAID',NULL::text,'{"roamingZone":"DEMO_A","roamingDataGb":5,"roamingDays":7,"addonCategory":"ROAM"}',DATE '2026-12-01',NULL::date)
) AS v(ref,label,spec_ref,spec_rev,lifecycle,connection_type,bundle_kind,characteristics,starts,ends)
JOIN fixture_specs AS s ON s.spec_ref = v.spec_ref AND s.revision = v.spec_rev;

CREATE TEMP TABLE fixture_prices ON COMMIT DROP AS
SELECT pg_temp.catalog_id('PRICE', ref || ':' || code || ':' || applicable_connection_type) AS id,
    o.id AS offering_id, code AS charge_code, kind, applicable_connection_type,
    amount::numeric AS amount, 'INR'::text AS currency,
    CASE WHEN kind='RECURRING' AND applicable_connection_type='PREPAID'
        THEN '30_DAYS' ELSE period END AS period,
    1800 AS tax_rate_bps, o.valid_from, o.valid_to
FROM (VALUES
    ('MOB-POST','RENTAL','RECURRING',0.00,'MONTH'),
    ('MOB-POST','ACTIVATION','ONE_TIME',50.00,NULL::text),
    ('MOB-PRE','RENTAL','RECURRING',0.00,'30_DAYS'),
    ('MOB-PRE','ACTIVATION','ONE_TIME',50.00,NULL::text),
    ('POST-299','RENTAL','RECURRING',299.00,'MONTH'),
    ('POST-399','RENTAL','RECURRING',399.00,'MONTH'),
    ('POST-499','RENTAL','RECURRING',499.00,'MONTH'),
    ('POST-599','RENTAL','RECURRING',599.00,'MONTH'),
    ('POST-799','RENTAL','RECURRING',799.00,'MONTH'),
    ('PRE-199','RENTAL','RECURRING',199.00,'30_DAYS'),
    ('PRE-349','RENTAL','RECURRING',349.00,'30_DAYS'),
    ('PRE-499','RENTAL','RECURRING',499.00,'30_DAYS'),
    ('POST-OLD','RENTAL','RECURRING',249.00,'MONTH'),
    ('F899-P','RENTAL','RECURRING',899.00,'MONTH'),
    ('F899-M','RENTAL','RECURRING',0.00,'MONTH'),
    ('F1199-P','RENTAL','RECURRING',1199.00,'MONTH'),
    ('F1199-M','RENTAL','RECURRING',0.00,'MONTH'),
    ('DATA10','RENTAL','RECURRING',99.00,'MONTH'),
    ('DATA25','RENTAL','RECURRING',199.00,'MONTH'),
    ('OTT-P','RENTAL','RECURRING',149.00,'MONTH'),
    ('ROAM-A','PACK','ONE_TIME',499.00,NULL::text)
) AS v(ref,code,kind,amount,period)
JOIN fixture_offers AS o ON o.offering_ref = v.ref
CROSS JOIN LATERAL unnest(CASE WHEN o.connection_type='BOTH'
    THEN ARRAY['POSTPAID','PREPAID'] ELSE ARRAY[o.connection_type] END)
    AS price_type(applicable_connection_type);
-- A BOTH add-on gets one MONTH and one 30_DAYS price at the same net amount.
CREATE TEMP TABLE fixture_rules ON COMMIT DROP AS
SELECT pg_temp.catalog_id('RULE', ref || ':' || code) AS id, o.id AS offering_id,
    code AS rule_code, params::jsonb AS parameters, 1 AS rule_version
FROM (VALUES
    ('MOB-POST','ACCOUNT_TYPE','{"type":"POSTPAID"}'),
    ('MOB-PRE','ACCOUNT_TYPE','{"type":"PREPAID"}'),
    ('FAMILY-899','FAMILY_LINE_COUNT','{"count":3}'),
    ('FAMILY-899','SHARED_DATA_ACCEPTED','{"required":true}'),
    ('FAMILY-899','NO_GUARANTEED_LINE_QUOTA','{"required":true}'),
    ('FAMILY-1199','FAMILY_LINE_COUNT','{"count":4}'),
    ('FAMILY-1199','SHARED_DATA_ACCEPTED','{"required":true}'),
    ('FAMILY-1199','NO_GUARANTEED_LINE_QUOTA','{"required":true}'),
    ('ROAM-A','DEMO_ZONE_A','{"zone":"DEMO_A"}')
) AS v(ref,code,params)
JOIN fixture_offers AS o ON o.offering_ref = v.ref;

CREATE TEMP TABLE fixture_compat ON COMMIT DROP AS
SELECT pg_temp.catalog_id('COMPAT', b.offering_ref || ':' || a.offering_ref) AS id,
    b.id AS base_offering_id, a.id AS addon_offering_id,
    1 AS max_quantity, 1 AS rule_version
FROM (VALUES
    ('POST-299','DATA10'),('POST-299','DATA25'),('POST-299','OTT-P'),
    ('POST-399','DATA10'),('POST-399','DATA25'),('POST-399','OTT-P'),('POST-399','ROAM-A'),
    ('POST-499','DATA10'),('POST-499','DATA25'),('POST-499','OTT-P'),('POST-499','ROAM-A'),
    ('POST-599','DATA10'),('POST-599','DATA25'),('POST-599','ROAM-A'),
    ('POST-799','DATA10'),('POST-799','DATA25'),
    ('PRE-199','DATA10'),('PRE-199','DATA25'),('PRE-199','OTT-P'),
    ('PRE-349','DATA10'),('PRE-349','DATA25'),('PRE-349','OTT-P'),
    ('PRE-499','DATA10'),('PRE-499','DATA25'),('PRE-499','OTT-P')
) AS v(base_ref,addon_ref)
JOIN fixture_offers AS b ON b.offering_ref = v.base_ref
JOIN fixture_offers AS a ON a.offering_ref = v.addon_ref;

INSERT INTO public.product_specifications SELECT * FROM fixture_specs
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_revisions WHERE revision='CAT-DEMO-1' AND published_at IS NOT NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_offerings SELECT * FROM fixture_offers
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_revisions WHERE revision='CAT-DEMO-1' AND published_at IS NOT NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_offering_prices SELECT * FROM fixture_prices
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_revisions WHERE revision='CAT-DEMO-1' AND published_at IS NOT NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_eligibility_rules SELECT * FROM fixture_rules
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_revisions WHERE revision='CAT-DEMO-1' AND published_at IS NOT NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_compatibility_rules SELECT * FROM fixture_compat
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_revisions WHERE revision='CAT-DEMO-1' AND published_at IS NOT NULL)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.catalog_revisions (revision) VALUES ('CAT-DEMO-1') ON CONFLICT DO NOTHING;
INSERT INTO public.catalog_revision_offerings
SELECT 'CAT-DEMO-1', id, offering_ref FROM fixture_offers
WHERE NOT EXISTS (SELECT 1 FROM public.catalog_revisions WHERE revision='CAT-DEMO-1' AND published_at IS NOT NULL)
ON CONFLICT (catalog_revision, offering_id) DO NOTHING;

DO $$
DECLARE
    fixture_digest text;
    current_digest text;
BEGIN
    IF (SELECT count(*) FROM fixture_specs) <> 8 OR (SELECT count(*) FROM fixture_offers) <> 21
        OR (SELECT count(*) FROM fixture_prices) <> 24 OR (SELECT count(*) FROM fixture_rules) <> 9
        OR (SELECT count(*) FROM fixture_compat) <> 25 THEN
        RAISE EXCEPTION 'CAT-DEMO-1 fixture declaration is incomplete';
    END IF;
    IF EXISTS (SELECT 1 FROM fixture_specs f LEFT JOIN public.product_specifications p USING (id)
        WHERE to_jsonb(f) IS DISTINCT FROM to_jsonb(p))
        OR EXISTS (SELECT 1 FROM fixture_offers f LEFT JOIN public.product_offerings p USING (id)
            WHERE to_jsonb(f) IS DISTINCT FROM to_jsonb(p))
        OR EXISTS (SELECT 1 FROM fixture_prices f LEFT JOIN public.product_offering_prices p USING (id)
            WHERE to_jsonb(f) IS DISTINCT FROM to_jsonb(p))
        OR EXISTS (SELECT 1 FROM fixture_rules f LEFT JOIN public.product_eligibility_rules p USING (id)
            WHERE to_jsonb(f) IS DISTINCT FROM to_jsonb(p))
        OR EXISTS (SELECT 1 FROM fixture_compat f LEFT JOIN public.product_compatibility_rules p USING (id)
            WHERE to_jsonb(f) IS DISTINCT FROM to_jsonb(p))
        OR (SELECT count(*) FROM public.catalog_revision_offerings WHERE catalog_revision='CAT-DEMO-1') <> 21
        OR EXISTS (SELECT 1 FROM fixture_offers f LEFT JOIN public.catalog_revision_offerings m
            ON m.catalog_revision='CAT-DEMO-1' AND m.offering_id=f.id
            WHERE m.offering_ref IS DISTINCT FROM f.offering_ref)
        OR (SELECT count(*) FROM public.product_offering_prices WHERE offering_id IN (SELECT id FROM fixture_offers)) <> 24
        OR (SELECT count(*) FROM public.product_eligibility_rules WHERE offering_id IN (SELECT id FROM fixture_offers)) <> 9
        OR (SELECT count(*) FROM public.product_compatibility_rules
            WHERE base_offering_id IN (SELECT id FROM fixture_offers)
              AND addon_offering_id IN (SELECT id FROM fixture_offers)) <> 25 THEN
        RAISE EXCEPTION 'CAT-DEMO-1 fixture drift detected';
    END IF;
    SELECT encode(sha256(convert_to(jsonb_build_object(
        'specifications',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM fixture_specs f),
        'offerings',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM fixture_offers f),
        'prices',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM fixture_prices f),
        'eligibility',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM fixture_rules f),
        'compatibility',(SELECT jsonb_agg(to_jsonb(f) ORDER BY id) FROM fixture_compat f)
    )::text,'UTF8')),'hex') INTO fixture_digest;
    SELECT manifest_digest INTO current_digest FROM public.catalog_revisions WHERE revision='CAT-DEMO-1';
    IF current_digest IS NULL THEN
        UPDATE public.catalog_revisions SET manifest_digest=fixture_digest,published_at=now()
        WHERE revision='CAT-DEMO-1';
    ELSIF current_digest <> fixture_digest THEN
        RAISE EXCEPTION 'CAT-DEMO-1 manifest digest changed';
    END IF;
END;
$$;
