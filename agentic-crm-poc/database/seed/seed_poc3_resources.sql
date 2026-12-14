-- Stable fictional digits generated once for the PoC; never use for provisioning.
-- Public resource_ref remains the deterministic reservation order key.
INSERT INTO public.resource_inventory(id,resource_ref,resource_type,synthetic_identifier)
SELECT ('b2a30000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
    'SIM-' || lpad(n::text,6,'0'),'SIM',identifier
FROM unnest(ARRAY[
    '605214700360794','956251099333966','724705890789840','007143213367840',
    '458453850238515','968850296956693','508674560457807','106933664935719'
]) WITH ORDINALITY AS fixture(identifier,n)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.resource_inventory(id,resource_ref,resource_type,synthetic_identifier)
SELECT ('b2a40000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,
    'MSISDN-' || lpad(n::text,6,'0'),'MSISDN',identifier
FROM unnest(ARRAY[
    '4706267890','8307044188','2959443298','8567964193',
    '9438505586','8352901267','9363688971','2225012708'
]) WITH ORDINALITY AS fixture(identifier,n)
ON CONFLICT (id) DO NOTHING;
