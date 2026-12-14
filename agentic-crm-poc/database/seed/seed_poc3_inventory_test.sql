-- Disposable P3-M6 read fixtures only. Never apply to the user demo database.
-- Customer CRM-000001 has two subscriptions on BA-000001 and one on BA-900001.
INSERT INTO public.billing_accounts
    (id,account_ref,customer_id,billing_address_id,account_type,is_default)
SELECT '60000000-0000-4000-8000-000000009001','BA-900001',b.customer_id,
    b.billing_address_id,'POSTPAID',false FROM public.billing_accounts b
WHERE b.account_ref='BA-000001';

WITH fixtures(id,role,account_id,ref,status,starts,ends) AS (VALUES
    ('60000000-0000-4000-8000-000000000101'::uuid,'SUBSCRIPTION','a0000000-0000-4000-8002-000000000001'::uuid,'MOB-POST','ACTIVE',timestamptz '2026-12-01 10:00:00+00',NULL::timestamptz),
    ('60000000-0000-4000-8000-000000000102'::uuid,'BASE_PLAN','a0000000-0000-4000-8002-000000000001'::uuid,'POST-399','TERMINATED',timestamptz '2026-12-01 10:00:00+00',timestamptz '2026-12-05 10:00:00+00'),
    ('60000000-0000-4000-8000-000000000103'::uuid,'BASE_PLAN','a0000000-0000-4000-8002-000000000001'::uuid,'POST-499','ACTIVE',timestamptz '2026-12-05 10:00:00+00',NULL::timestamptz),
    ('60000000-0000-4000-8000-000000000104'::uuid,'ADDON','a0000000-0000-4000-8002-000000000001'::uuid,'DATA10','ACTIVE',timestamptz '2026-12-05 10:00:00+00',NULL::timestamptz),
    ('60000000-0000-4000-8000-000000000105'::uuid,'SUBSCRIPTION','a0000000-0000-4000-8002-000000000001'::uuid,'MOB-POST','ACTIVE',timestamptz '2026-12-03 10:00:00+00',NULL::timestamptz),
    ('60000000-0000-4000-8000-000000000106'::uuid,'BASE_PLAN','a0000000-0000-4000-8002-000000000001'::uuid,'POST-299','ACTIVE',timestamptz '2026-12-03 10:00:00+00',NULL::timestamptz),
    ('60000000-0000-4000-8000-000000000107'::uuid,'SUBSCRIPTION','60000000-0000-4000-8000-000000009001'::uuid,'MOB-POST','ACTIVE',timestamptz '2026-12-04 10:00:00+00',NULL::timestamptz),
    ('60000000-0000-4000-8000-000000000108'::uuid,'BASE_PLAN','60000000-0000-4000-8000-000000009001'::uuid,'POST-599','ACTIVE',timestamptz '2026-12-04 10:00:00+00',NULL::timestamptz)
)
INSERT INTO public.product_inventory
    (id,role,customer_id,billing_account_id,offering_id,catalog_revision,status,active_from,active_to)
SELECT f.id,f.role,'a0000000-0000-4000-8000-000000000001',f.account_id,o.id,
    'CAT-DEMO-1',f.status,f.starts,f.ends
FROM fixtures f JOIN public.product_offerings o ON o.offering_ref=f.ref;

INSERT INTO public.product_relationships
    (parent_id,child_id,customer_id,billing_account_id,relation,effective_from,effective_to)
SELECT v.parent_id,v.child_id,'a0000000-0000-4000-8000-000000000001',p.billing_account_id,
    c.role,c.active_from,c.active_to FROM (VALUES
    ('60000000-0000-4000-8000-000000000101'::uuid,'60000000-0000-4000-8000-000000000102'::uuid),
    ('60000000-0000-4000-8000-000000000101'::uuid,'60000000-0000-4000-8000-000000000103'::uuid),
    ('60000000-0000-4000-8000-000000000101'::uuid,'60000000-0000-4000-8000-000000000104'::uuid),
    ('60000000-0000-4000-8000-000000000105'::uuid,'60000000-0000-4000-8000-000000000106'::uuid),
    ('60000000-0000-4000-8000-000000000107'::uuid,'60000000-0000-4000-8000-000000000108'::uuid)
) AS v(parent_id,child_id)
JOIN public.product_inventory p ON p.id=v.parent_id
JOIN public.product_inventory c ON c.id=v.child_id;

INSERT INTO public.product_prices
    (product_id,charge_code,kind,net_amount,tax_amount,gross_amount,period,tax_rate_bps)
VALUES
    ('60000000-0000-4000-8000-000000000102','RENTAL','RECURRING',399.00,71.82,470.82,'MONTH',1800),
    ('60000000-0000-4000-8000-000000000103','RENTAL','RECURRING',470.00,84.60,554.60,'MONTH',1800),
    ('60000000-0000-4000-8000-000000000104','RENTAL','RECURRING',99.00,17.82,116.82,'MONTH',1800),
    ('60000000-0000-4000-8000-000000000106','RENTAL','RECURRING',299.00,53.82,352.82,'MONTH',1800),
    ('60000000-0000-4000-8000-000000000108','RENTAL','RECURRING',599.00,107.82,706.82,'MONTH',1800);

-- Isolated three-line family for M6 read verification on CRM-000003/BA-000003.
WITH fixtures(id,role,ref) AS (VALUES
    ('60000000-0000-4000-8000-000000000201'::uuid,'SUBSCRIPTION','MOB-POST'),
    ('60000000-0000-4000-8000-000000000202'::uuid,'BASE_PLAN','F899-P'),
    ('60000000-0000-4000-8000-000000000203'::uuid,'SUBSCRIPTION','MOB-POST'),
    ('60000000-0000-4000-8000-000000000204'::uuid,'BASE_PLAN','F899-M'),
    ('60000000-0000-4000-8000-000000000205'::uuid,'SUBSCRIPTION','MOB-POST'),
    ('60000000-0000-4000-8000-000000000206'::uuid,'BASE_PLAN','F899-M')
)
INSERT INTO public.product_inventory
    (id,role,customer_id,billing_account_id,offering_id,catalog_revision,status,active_from)
SELECT f.id,f.role,'a0000000-0000-4000-8000-000000000003',
    'a0000000-0000-4000-8002-000000000003',o.id,'CAT-DEMO-1','ACTIVE',
    timestamptz '2026-12-06 10:00:00+00'
FROM fixtures f JOIN public.product_offerings o ON o.offering_ref=f.ref;

INSERT INTO public.product_relationships
    (parent_id,child_id,customer_id,billing_account_id,relation,effective_from)
VALUES
    ('60000000-0000-4000-8000-000000000201','60000000-0000-4000-8000-000000000202',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8002-000000000003',
     'BASE_PLAN',timestamptz '2026-12-06 10:00:00+00'),
    ('60000000-0000-4000-8000-000000000203','60000000-0000-4000-8000-000000000204',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8002-000000000003',
     'BASE_PLAN',timestamptz '2026-12-06 10:00:00+00'),
    ('60000000-0000-4000-8000-000000000205','60000000-0000-4000-8000-000000000206',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8002-000000000003',
     'BASE_PLAN',timestamptz '2026-12-06 10:00:00+00');

INSERT INTO public.product_prices
    (product_id,charge_code,kind,net_amount,tax_amount,gross_amount,period,tax_rate_bps)
VALUES
    ('60000000-0000-4000-8000-000000000202','RENTAL','RECURRING',899.00,161.82,1060.82,'MONTH',1800),
    ('60000000-0000-4000-8000-000000000204','RENTAL','RECURRING',0.00,0.00,0.00,'MONTH',1800),
    ('60000000-0000-4000-8000-000000000206','RENTAL','RECURRING',0.00,0.00,0.00,'MONTH',1800);

INSERT INTO public.subscription_groups
    (id,customer_id,billing_account_id,group_offering_id,catalog_revision,shared_allowance_gb,status)
SELECT '60000000-0000-4000-8000-000000000240','a0000000-0000-4000-8000-000000000003',
    'a0000000-0000-4000-8002-000000000003',id,'CAT-DEMO-1',150,'ACTIVE'
FROM public.product_offerings WHERE offering_ref='FAMILY-899';

INSERT INTO public.subscription_group_members
    (group_id,subscription_id,customer_id,billing_account_id,member_role)
VALUES
    ('60000000-0000-4000-8000-000000000240','60000000-0000-4000-8000-000000000201',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8002-000000000003','PRIMARY'),
    ('60000000-0000-4000-8000-000000000240','60000000-0000-4000-8000-000000000203',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8002-000000000003','MEMBER'),
    ('60000000-0000-4000-8000-000000000240','60000000-0000-4000-8000-000000000205',
     'a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8002-000000000003','MEMBER');
