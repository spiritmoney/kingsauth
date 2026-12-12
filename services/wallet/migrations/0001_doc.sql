-- The wallet service keeps its records as JSON documents by kind and id:
-- developers, login codes, sessions, projects, usage events, payments,
-- invoices, settings and the audit log. Usage events are one row each,
-- keyed "<project>:<event id>", so a repeated report counts once.
CREATE TABLE IF NOT EXISTS doc (
  kind text NOT NULL,
  id   text NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS doc_data_idx ON doc USING gin (data jsonb_path_ops);
