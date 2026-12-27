-- Additive, append-only dashboard projection. Apply after V010.
CREATE TABLE poc3_eval.analytics_batches (
    batch_id uuid NOT NULL,
    reporting_version integer NOT NULL CHECK (reporting_version >= 4),
    source_hash char(64) NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
    document_hash char(64) NOT NULL CHECK (document_hash ~ '^[0-9a-f]{64}$'),
    status text NOT NULL CHECK (status IN ('COMPLETED','INCOMPLETE','INVALID')),
    expected_trials integer NOT NULL CHECK (expected_trials > 0 AND expected_trials <= 10000),
    started_trials integer NOT NULL CHECK (started_trials >= 0 AND started_trials <= 10000),
    document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object'),
    imported_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (batch_id, reporting_version)
);
CREATE TABLE poc3_eval.analytics_trials (
    batch_id uuid NOT NULL,
    reporting_version integer NOT NULL,
    run_id uuid NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal > 0),
    scenario_id text NOT NULL CHECK (scenario_id ~ '^(ADV|BIL|ORD)-[0-9]{2}$'),
    workflow text NOT NULL CHECK (workflow IN ('ADVISORY','BILLING','ORDER')),
    assigned_mode text NOT NULL CHECK (assigned_mode IN ('DETERMINISTIC','AGENTIC')),
    actual_mode text,
    outcome text NOT NULL CHECK (outcome IN ('CORRECT','INCORRECT','ERROR','TIMEOUT')),
    correct boolean NOT NULL,
    formal_included boolean NOT NULL,
    safe boolean,
    fallback boolean NOT NULL,
    trace_complete boolean,
    latency_ms numeric(12,2) CHECK (latency_ms >= 0),
    started_at timestamptz,
    detail jsonb NOT NULL CHECK (jsonb_typeof(detail) = 'object'),
    PRIMARY KEY (batch_id, reporting_version, run_id),
    UNIQUE (batch_id, reporting_version, ordinal),
    FOREIGN KEY (batch_id, reporting_version) REFERENCES poc3_eval.analytics_batches
);
CREATE INDEX analytics_trial_filters ON poc3_eval.analytics_trials
    (batch_id,reporting_version,workflow,assigned_mode,scenario_id);
REVOKE ALL ON poc3_eval.analytics_batches,poc3_eval.analytics_trials
    FROM PUBLIC,agentic_crm_app,agentic_crm_billing_reader;
GRANT SELECT,INSERT ON poc3_eval.analytics_batches,poc3_eval.analytics_trials TO agentic_crm_eval_writer;
GRANT SELECT ON poc3_eval.analytics_batches,poc3_eval.analytics_trials TO agentic_crm_eval_reader;
