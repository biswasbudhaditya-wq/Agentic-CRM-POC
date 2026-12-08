-- Run once per cluster. Grant this group only to a dedicated billing login.
CREATE ROLE agentic_crm_billing_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
