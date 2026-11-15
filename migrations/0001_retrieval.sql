-- Additive upgrade for existing installations; run before starting the new worker.
BEGIN;
ALTER TABLE repos ADD COLUMN IF NOT EXISTS analyzed_revision text;
CREATE TABLE IF NOT EXISTS file_contents (
  file_id integer PRIMARY KEY REFERENCES repo_files(id) ON DELETE CASCADE,
  revision text NOT NULL, content_hash text NOT NULL, content text NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  id serial PRIMARY KEY,
  repo_id integer NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  file_id integer NOT NULL REFERENCES repo_files(id) ON DELETE CASCADE,
  symbol_id integer REFERENCES symbols(id) ON DELETE CASCADE,
  source_type text NOT NULL, revision text NOT NULL,
  line_start integer NOT NULL, line_end integer NOT NULL, content text NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_repo_id_idx ON chunks(repo_id);
COMMIT;
