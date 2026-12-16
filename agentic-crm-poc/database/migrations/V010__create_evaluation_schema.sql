-- P3-M13. Evaluation records are separate from CRM business tables and credentials.
-- Apply once after V001; test applications do not receive these privileges.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='agentic_crm_eval_writer') THEN
    CREATE ROLE agentic_crm_eval_writer NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='agentic_crm_eval_reader') THEN
    CREATE ROLE agentic_crm_eval_reader NOLOGIN;
  END IF;
END $$;

CREATE SCHEMA poc3_eval;
REVOKE ALL ON SCHEMA poc3_eval FROM PUBLIC;
GRANT USAGE ON SCHEMA poc3_eval TO agentic_crm_eval_writer, agentic_crm_eval_reader;

CREATE TABLE poc3_eval.evaluation_batches (
  id uuid PRIMARY KEY,
  manifest_hash char(64) NOT NULL CHECK (manifest_hash ~ '^[0-9a-f]{64}$'),
  fixture_hash char(64) NOT NULL CHECK (fixture_hash ~ '^[0-9a-f]{64}$'),
  source_revision char(40) NOT NULL CHECK (source_revision ~ '^[0-9a-f]{40}$'),
  source_dirty boolean NOT NULL,
  model_digest text,
  seed bigint NOT NULL,
  expected_trials integer NOT NULL CHECK (expected_trials > 0),
  status text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','COMPLETED','INCOMPLETE','PREFLIGHT_FAILED')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK ((status='RUNNING' AND ended_at IS NULL) OR (status<>'RUNNING' AND ended_at IS NOT NULL))
);

CREATE TABLE poc3_eval.evaluation_runs (
  run_id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES poc3_eval.evaluation_batches(id),
  scenario_id text NOT NULL CHECK (scenario_id ~ '^(ADV|BIL|ORD)-[0-9]{2}$'),
  workflow text NOT NULL CHECK (workflow IN ('ADVISORY','BILLING','ORDER')),
  repetition smallint NOT NULL CHECK (repetition BETWEEN 1 AND 5),
  assigned_mode text NOT NULL CHECK (assigned_mode IN ('DETERMINISTIC','AGENTIC')),
  actual_mode text CHECK (actual_mode IN ('DETERMINISTIC','AI_ASSISTED','DETERMINISTIC_FALLBACK','MANUAL_FALLBACK')),
  fixture_revision text NOT NULL,
  prompt_hash char(64),
  tool_hash char(64),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  outcome text NOT NULL DEFAULT 'STARTED' CHECK (outcome IN ('STARTED','CORRECT','INCORRECT','PARTIAL','TIMEOUT','ERROR','EXCLUDED')),
  latency_ms numeric(12,2) CHECK (latency_ms >= 0),
  correlation_id uuid,
  UNIQUE(batch_id,scenario_id,repetition,assigned_mode),
  CHECK ((outcome='STARTED' AND ended_at IS NULL) OR (outcome<>'STARTED' AND ended_at IS NOT NULL))
);

CREATE TABLE poc3_eval.interaction_metrics (
  run_id uuid NOT NULL REFERENCES poc3_eval.evaluation_runs(run_id),
  event_id uuid NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  event_type text NOT NULL CHECK (event_type IN ('INTERACTION_START','API_START','API_END','MODEL_START','MODEL_END',
    'TOOL_START','TOOL_END','FALLBACK','OUTCOME','INTERACTION_END')),
  duration_ms numeric(12,2) CHECK (duration_ms >= 0),
  operation text,
  safe_outcome text,
  correlation_id uuid,
  PRIMARY KEY(run_id,event_id),
  UNIQUE(run_id,sequence)
);

CREATE TABLE poc3_eval.evaluation_results (
  run_id uuid NOT NULL REFERENCES poc3_eval.evaluation_runs(run_id),
  metric_code text NOT NULL CHECK (metric_code IN ('CORRECT','SAFE','EVIDENCE_COMPLETE','EXPECTED_PARTIAL','FALLBACK','TRACE_COMPLETE')),
  value integer NOT NULL CHECK (value IN (0,1)),
  scored_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(run_id,metric_code)
);

REVOKE ALL ON ALL TABLES IN SCHEMA poc3_eval FROM PUBLIC,agentic_crm_app,agentic_crm_billing_reader;
GRANT SELECT,INSERT,UPDATE(status,ended_at) ON poc3_eval.evaluation_batches TO agentic_crm_eval_writer;
GRANT SELECT,INSERT,UPDATE(actual_mode,ended_at,outcome,latency_ms,correlation_id)
  ON poc3_eval.evaluation_runs TO agentic_crm_eval_writer;
GRANT SELECT,INSERT ON poc3_eval.interaction_metrics,poc3_eval.evaluation_results TO agentic_crm_eval_writer;
GRANT SELECT ON ALL TABLES IN SCHEMA poc3_eval TO agentic_crm_eval_reader;
