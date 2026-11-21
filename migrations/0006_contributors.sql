BEGIN;
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  username text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_idx ON users(username);

CREATE TABLE IF NOT EXISTS user_sessions (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS user_sessions_user_idx ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS user_sessions_expiry_idx ON user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  languages jsonb NOT NULL,
  backend_level integer NOT NULL,
  git_level integer NOT NULL,
  open_source_level integer NOT NULL,
  CONSTRAINT user_profiles_levels_check CHECK (
    backend_level BETWEEN 0 AND 3 AND git_level BETWEEN 0 AND 3 AND open_source_level BETWEEN 0 AND 3
  )
);

CREATE TABLE IF NOT EXISTS contributions (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  repo_id integer NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  issue_number integer NOT NULL,
  issue_title text NOT NULL,
  difficulty_score integer NOT NULL,
  status text NOT NULL DEFAULT 'bookmarked',
  notes text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT contributions_status_check CHECK (
    status IN ('bookmarked', 'analyzing', 'in_progress', 'pr_opened', 'merged', 'abandoned')
  ),
  CONSTRAINT contributions_bounds_check CHECK (
    issue_number > 0 AND difficulty_score BETWEEN 0 AND 100 AND length(notes) <= 4000 AND version > 0
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS contributions_user_issue_idx ON contributions(user_id, repo_id, issue_number);
CREATE INDEX IF NOT EXISTS contributions_repo_idx ON contributions(repo_id);
COMMIT;
