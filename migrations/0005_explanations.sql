BEGIN;
CREATE TABLE IF NOT EXISTS explanations (
 id serial PRIMARY KEY,
 issue_id integer NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
 cache_key text NOT NULL,
 revision text NOT NULL,
 content jsonb NOT NULL,
 evidence jsonb NOT NULL,
 created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS explanations_issue_cache_idx ON explanations(issue_id, cache_key);
COMMIT;
