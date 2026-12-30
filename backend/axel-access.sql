CREATE TABLE IF NOT EXISTS labs.axel_access (
 subject text PRIMARY KEY, rules jsonb NOT NULL DEFAULT '{}', version int NOT NULL DEFAULT 1,
 screen_hash text, updated_at timestamptz NOT NULL DEFAULT now()
); GRANT SELECT, INSERT, UPDATE ON labs.axel_access TO launchline_labs_app;
