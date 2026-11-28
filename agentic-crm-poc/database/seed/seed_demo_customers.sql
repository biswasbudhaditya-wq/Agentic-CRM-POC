-- Reserve predictable UUIDs for fixtures so reruns preserve their identities.
CREATE TEMP TABLE demo_fixture_rows ON COMMIT DROP AS
SELECT
    n,
    ('a0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid AS customer_id,
    ('a0000000-0000-4000-8001-' || lpad(n::text, 12, '0'))::uuid AS address_id,
    ('a0000000-0000-4000-8002-' || lpad(n::text, 12, '0'))::uuid AS account_id,
    lpad(n::text, 6, '0') AS display_number,
    CASE n
        WHEN 1 THEN 'Rahul Das'
        WHEN 2 THEN 'Priya Sen'
        WHEN 4 THEN 'Priya Sen'
        ELSE given_names[1 + (n - 1) % 10] || ' ' || surnames[1 + (n - 1) / 10]
    END AS full_name,
    '202555' || lpad((100 + CASE WHEN n = 3 THEN 2 ELSE n END)::text, 4, '0') AS mobile
FROM generate_series(1, 50) AS series(n)
CROSS JOIN (VALUES (
    ARRAY['Anil', 'Beena', 'Charu', 'Dev', 'Ela', 'Farah', 'Gita', 'Hari', 'Ira', 'Jai'],
    ARRAY['Bose', 'Kapoor', 'Menon', 'Patel', 'Shah']
)) AS names(given_names, surnames);

INSERT INTO public.customers (id, customer_ref, full_name, mobile, email, identity_ref)
SELECT customer_id, 'CRM-' || display_number, full_name, mobile,
    'customer' || n || '@example.invalid', 'DEMO-SEED' || display_number
FROM demo_fixture_rows
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.customer_addresses (id, customer_id, line1, city, country_code)
SELECT address_id, customer_id, n || ' Demo Lane', 'Example City', 'US'
FROM demo_fixture_rows
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.billing_accounts (id, account_ref, customer_id, billing_address_id)
SELECT account_id, 'BA-' || display_number, customer_id, address_id
FROM demo_fixture_rows
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM demo_fixture_rows AS fixture
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.customers AS customer
            JOIN public.customer_addresses AS address ON address.customer_id = customer.id
            JOIN public.billing_accounts AS account
                ON account.customer_id = customer.id AND account.billing_address_id = address.id
            WHERE customer.id = fixture.customer_id
                AND customer.customer_ref = 'CRM-' || fixture.display_number
                AND customer.identity_ref = 'DEMO-SEED' || fixture.display_number
                AND address.id = fixture.address_id
                AND account.id = fixture.account_id
                AND account.account_ref = 'BA-' || fixture.display_number
        )
    ) THEN
        RAISE EXCEPTION 'Existing records conflict with the demo fixture identities or links';
    END IF;
END;
$$;
