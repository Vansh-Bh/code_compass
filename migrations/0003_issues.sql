BEGIN;
ALTER TABLE repos ADD COLUMN IF NOT EXISTS issues_refreshed_at timestamp;
CREATE TABLE IF NOT EXISTS issues (
  id serial PRIMARY KEY,
  repo_id integer NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  number integer NOT NULL,
  title text NOT NULL,
  body text,
  labels jsonb NOT NULL,
  state text NOT NULL,
  clarity_score integer NOT NULL,
  difficulty_score integer NOT NULL,
  signals jsonb NOT NULL,
  fetched_at timestamp NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS issues_repo_number_idx ON issues(repo_id, number);
CREATE INDEX IF NOT EXISTS issues_repo_state_idx ON issues(repo_id, state);
COMMIT;
