-- Apply with psql --single-transaction after the PoC 1 seed and V002.
-- Allocate stable UUIDs by table family, scenario ordinal, and slot within a scenario.
CREATE OR REPLACE FUNCTION pg_temp.poc2_id(family integer, scenario integer, slot integer)
RETURNS uuid LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT ('b2000000-0000-4000-' || family::text || '-'
        || lpad(scenario::text, 6, '0') || lpad(slot::text, 6, '0'))::uuid
$$;

CREATE TEMP TABLE fixture_accounts ON COMMIT DROP AS
SELECT scenario, account.id AS account_id
FROM generate_series(1, 15) AS cases(scenario)
JOIN public.billing_accounts AS account ON account.account_ref = 'BA-' || lpad((scenario + 30)::text, 6, '0')
JOIN public.customers AS customer ON customer.id = account.customer_id
    AND customer.customer_ref = 'CRM-' || lpad((scenario + 30)::text, 6, '0')
WHERE account.id = ('a0000000-0000-4000-8002-' || lpad((scenario + 30)::text, 12, '0'))::uuid
    AND customer.id = ('a0000000-0000-4000-8000-' || lpad((scenario + 30)::text, 12, '0'))::uuid
    AND account.status = 'ACTIVE';

DO $$
BEGIN
    IF (SELECT count(*) FROM fixture_accounts) <> 15 THEN
        RAISE EXCEPTION 'PoC 2 requires the canonical demo customer and account bindings for BA-000031 through BA-000045';
    END IF;
END;
$$;

-- NULL denotes an absent line. Slots keep the same component ID across invoice periods.
CREATE TEMP TABLE fixture_charges ON COMMIT DROP AS
SELECT scenario, slot, category, label, previous_amount, current_amount
FROM (VALUES
    (1, 600.00), (2, 720.00), (3, 100.00), (4, 640.00), (5, 50.00),
    (6, 100.00), (7, 560.00), (8, 560.00), (9, 600.00), (10, 600.00),
    (11, 600.00), (12, 100.00), (13, 570.00), (14, 630.00), (15, 690.00)
) AS base(scenario, amount)
CROSS JOIN LATERAL (VALUES (1, 'OTHER', 'Base charges', amount, amount)) AS charge(slot, category, label, previous_amount, current_amount)
UNION ALL
SELECT scenario, 2, 'ROAMING_USAGE', 'Roaming usage', previous_amount, current_amount
FROM (VALUES (1, NULL, 120.00), (4, NULL, 80.00), (5, NULL, 150.00), (7, NULL, 40.00),
    (8, 40.00, NULL), (9, NULL, 120.00), (10, NULL, 120.00), (11, NULL, 120.00),
    (13, NULL, 120.00), (14, NULL, 90.00), (15, NULL, 30.00)) AS roaming(scenario, previous_amount, current_amount)
UNION ALL
SELECT scenario, 3, 'DISCOUNT', 'Promotional discount', previous_amount, NULL
FROM (VALUES (2, -120.00), (4, -40.00), (14, -30.00), (15, -90.00)) AS discounts(scenario, previous_amount)
UNION ALL
SELECT scenario, 4, 'RECURRING', 'Monthly plan', previous_amount, current_amount
FROM (VALUES (3, 500.00, 620.00), (5, 550.00, 500.00), (6, 500.00, 620.00),
    (12, 500.00, 620.00)) AS plans(scenario, previous_amount, current_amount)
UNION ALL
SELECT scenario, slot, 'OTHER', label, previous_amount, current_amount
FROM (VALUES (5, 5, 'Other charge', NULL, 20.00), (7, 5, 'Other charge', 40.00, NULL),
    (13, 5, 'Other charge', NULL, 30.00), (13, 6, 'Other adjustment', 30.00, NULL)
) AS other(scenario, slot, label, previous_amount, current_amount);

CREATE TEMP TABLE fixture_periods ON COMMIT DROP AS
SELECT scenario, account_id, period_slot, status, period_start, (period_start + INTERVAL '1 month')::date AS period_end
FROM fixture_accounts
CROSS JOIN LATERAL (VALUES
    (1, 'FINALIZED', CASE WHEN scenario = 10 THEN DATE '2026-08-01' ELSE DATE '2026-09-01' END),
    (2, 'FINALIZED', DATE '2026-10-01'),
    (3, 'DRAFT', DATE '2026-11-01')
) AS period(period_slot, status, period_start)
WHERE (period_slot <> 1 OR scenario <> 9) AND (period_slot <> 3 OR scenario = 1);

CREATE TEMP TABLE fixture_lines ON COMMIT DROP AS
SELECT period.*, charge.slot, charge.category,
    CASE period_slot WHEN 1 THEN previous_amount ELSE current_amount END AS amount
FROM fixture_periods AS period
JOIN fixture_charges AS charge USING (scenario)
WHERE CASE period_slot WHEN 1 THEN previous_amount ELSE current_amount END IS NOT NULL;

CREATE TEMP TABLE billing_invoices (LIKE public.billing_invoices) ON COMMIT DROP;
INSERT INTO pg_temp.billing_invoices
SELECT pg_temp.poc2_id(8001, scenario, period_slot), account_id,
    'P2-INV-' || lpad(scenario::text, 2, '0') || '-' || to_char(period_start, 'YYYYMM'),
    period_start, period_end, status, 'INR', sum(amount)
FROM fixture_lines
GROUP BY scenario, account_id, period_slot, period_start, period_end, status;

CREATE TEMP TABLE billing_charge_components (LIKE public.billing_charge_components) ON COMMIT DROP;
INSERT INTO pg_temp.billing_charge_components
SELECT pg_temp.poc2_id(8002, scenario, slot), account_id, category, label
FROM fixture_charges JOIN fixture_accounts USING (scenario);

CREATE TEMP TABLE billing_invoice_lines (LIKE public.billing_invoice_lines) ON COMMIT DROP;
INSERT INTO pg_temp.billing_invoice_lines
SELECT pg_temp.poc2_id(8003, scenario, period_slot * 100 + slot), account_id,
    pg_temp.poc2_id(8001, scenario, period_slot), pg_temp.poc2_id(8002, scenario, slot), amount
FROM fixture_lines;

CREATE TEMP TABLE billing_usage_events (LIKE public.billing_usage_events) ON COMMIT DROP;
INSERT INTO pg_temp.billing_usage_events
SELECT pg_temp.poc2_id(8004, scenario, event_slot), account_id,
    pg_temp.poc2_id(8003, scenario, period_slot * 100 + slot), period_start + (8 + event_slot),
    'ROAMING', CASE WHEN scenario = 11 AND event_slot = 2 THEN amount / 2 - 10.00 ELSE amount / 2 END
FROM fixture_lines CROSS JOIN generate_series(1, 2) AS event(event_slot)
WHERE category = 'ROAMING_USAGE' AND status = 'FINALIZED';

CREATE TEMP TABLE billing_discount_applications (LIKE public.billing_discount_applications) ON COMMIT DROP;
INSERT INTO pg_temp.billing_discount_applications
SELECT pg_temp.poc2_id(8005, scenario, 1), account_id,
    pg_temp.poc2_id(8003, scenario, period_slot * 100 + slot), amount, period_start, period_end
FROM fixture_lines WHERE category = 'DISCOUNT';

CREATE TEMP TABLE billing_order_changes (LIKE public.billing_order_changes) ON COMMIT DROP;
INSERT INTO pg_temp.billing_order_changes
SELECT pg_temp.poc2_id(8006, scenario, 1), account_id, pg_temp.poc2_id(8002, scenario, slot),
    CASE WHEN scenario <> 12 THEN DATE '2026-09-29' END, DATE '2026-10-01',
    CASE WHEN scenario = 12 THEN 'PENDING' ELSE 'COMPLETED' END, previous_amount, current_amount
FROM fixture_charges JOIN fixture_accounts USING (scenario)
WHERE category = 'RECURRING' AND scenario <> 6;

CREATE TEMP TABLE billing_subscription_snapshots (LIKE public.billing_subscription_snapshots) ON COMMIT DROP;
INSERT INTO pg_temp.billing_subscription_snapshots
SELECT pg_temp.poc2_id(8007, scenario, period_slot), account_id,
    pg_temp.poc2_id(8001, scenario, period_slot), pg_temp.poc2_id(8002, scenario, slot),
    'P2-PLAN-' || amount::text, amount, period_start,
    CASE WHEN period_slot = 2 AND scenario <> 6 THEN pg_temp.poc2_id(8006, scenario, 1) END
FROM fixture_lines WHERE category = 'RECURRING';

-- Insert in FK order. Match every stored row in both directions to detect drift and extra records.
DO $$
DECLARE
    relation text;
    differs boolean;
BEGIN
    FOREACH relation IN ARRAY ARRAY['billing_invoices', 'billing_charge_components', 'billing_invoice_lines',
        'billing_usage_events', 'billing_discount_applications', 'billing_order_changes', 'billing_subscription_snapshots']
    LOOP
        EXECUTE format('INSERT INTO public.%1$I SELECT * FROM pg_temp.%1$I ON CONFLICT (id) DO NOTHING', relation);
        EXECUTE format($check$
            WITH actual AS (
                SELECT row.* FROM public.%1$I AS row JOIN pg_temp.fixture_accounts AS fixture
                    ON fixture.account_id = row.billing_account_id
            )
            SELECT EXISTS (SELECT * FROM pg_temp.%1$I EXCEPT SELECT * FROM actual)
                OR EXISTS (SELECT * FROM actual EXCEPT SELECT * FROM pg_temp.%1$I)
        $check$, relation) INTO differs;
        IF differs THEN
            RAISE EXCEPTION 'Existing records conflict with canonical PoC 2 fixtures in %', relation;
        END IF;
    END LOOP;
END;
$$;
