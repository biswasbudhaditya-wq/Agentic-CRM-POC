-- Additive PoC 3 quality correction. Preserve V001/V002 and all historical bill meanings.
-- A monotonic account-wide revision detects same-ID updates and ABA corrections
-- across invoices, components and every authoritative follow-up evidence table.
CREATE TABLE public.billing_evidence_revisions (
    billing_account_id uuid PRIMARY KEY REFERENCES public.billing_accounts(id),
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
INSERT INTO public.billing_evidence_revisions(billing_account_id)
SELECT id FROM public.billing_accounts;
REVOKE ALL ON public.billing_evidence_revisions FROM PUBLIC, agentic_crm_app;
GRANT SELECT ON public.billing_evidence_revisions TO agentic_crm_billing_reader;

CREATE FUNCTION public.bump_billing_evidence_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE old_account uuid; new_account uuid;
BEGIN
    IF TG_OP <> 'INSERT' THEN old_account := OLD.billing_account_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_account := NEW.billing_account_id; END IF;
    -- Lock both accounts in stable order if a privileged correction moves evidence.
    INSERT INTO public.billing_evidence_revisions(billing_account_id,revision)
      SELECT account,1 FROM (SELECT DISTINCT account FROM unnest(ARRAY[old_account,new_account]) account
                            WHERE account IS NOT NULL ORDER BY account) accounts
      ON CONFLICT (billing_account_id) DO UPDATE
        SET revision = public.billing_evidence_revisions.revision + 1;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.bump_billing_evidence_revision() FROM PUBLIC;

DO $$ DECLARE source_table text;
BEGIN
  FOREACH source_table IN ARRAY ARRAY['billing_invoices','billing_charge_components','billing_invoice_lines',
    'billing_usage_events','billing_discount_applications','billing_order_changes','billing_subscription_snapshots']
  LOOP
    EXECUTE format('CREATE TRIGGER billing_revision_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.bump_billing_evidence_revision()',source_table);
  END LOOP;
END $$;
