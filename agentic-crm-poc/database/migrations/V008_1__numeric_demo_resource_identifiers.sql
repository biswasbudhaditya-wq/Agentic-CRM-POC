-- Owner-requested display correction after V008 was applied to the demo.
-- Update only the original, unclaimed 16-row fictional pool; fail closed otherwise.
DO $$
DECLARE changed integer;
BEGIN
    IF (SELECT count(*) FROM public.resource_inventory) <> 16 OR
       EXISTS (SELECT 1 FROM public.resource_inventory WHERE status <> 'AVAILABLE') OR
       EXISTS (SELECT 1 FROM public.resource_reservations) OR
       EXISTS (SELECT 1 FROM public.resource_assignments) THEN
        RAISE EXCEPTION 'numeric demo resource update requires the untouched V008 pool' USING ERRCODE='23514';
    END IF;

    UPDATE public.resource_inventory AS i
       SET synthetic_identifier=fixture.identifier,
           version=i.version + CASE WHEN i.synthetic_identifier=fixture.identifier THEN 0 ELSE 1 END
      FROM (VALUES
        ('SIM-000001','DEMO-SIM-000001','605214700360794'),
        ('SIM-000002','DEMO-SIM-000002','956251099333966'),
        ('SIM-000003','DEMO-SIM-000003','724705890789840'),
        ('SIM-000004','DEMO-SIM-000004','007143213367840'),
        ('SIM-000005','DEMO-SIM-000005','458453850238515'),
        ('SIM-000006','DEMO-SIM-000006','968850296956693'),
        ('SIM-000007','DEMO-SIM-000007','508674560457807'),
        ('SIM-000008','DEMO-SIM-000008','106933664935719'),
        ('MSISDN-000001','DEMO-NUMBER-000001','4706267890'),
        ('MSISDN-000002','DEMO-NUMBER-000002','8307044188'),
        ('MSISDN-000003','DEMO-NUMBER-000003','2959443298'),
        ('MSISDN-000004','DEMO-NUMBER-000004','8567964193'),
        ('MSISDN-000005','DEMO-NUMBER-000005','9438505586'),
        ('MSISDN-000006','DEMO-NUMBER-000006','8352901267'),
        ('MSISDN-000007','DEMO-NUMBER-000007','9363688971'),
        ('MSISDN-000008','DEMO-NUMBER-000008','2225012708')
      ) AS fixture(resource_ref,prior_identifier,identifier)
     WHERE i.resource_ref=fixture.resource_ref
       AND i.synthetic_identifier IN (fixture.prior_identifier,fixture.identifier);
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed <> 16 THEN
        RAISE EXCEPTION 'numeric demo resource update matched only %s of 16 rows',changed USING ERRCODE='23514';
    END IF;
END;
$$;

-- Flush V008's deferred row checks before altering this table in the same transaction.
SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE public.resource_inventory ADD CONSTRAINT resource_identifier_length_check CHECK (
    (resource_type='MSISDN' AND synthetic_identifier ~ '^[0-9]{10}$') OR
    (resource_type='SIM' AND synthetic_identifier ~ '^[0-9]{15}$')
);
