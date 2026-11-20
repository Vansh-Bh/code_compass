BEGIN;
CREATE TABLE IF NOT EXISTS pr_evidence (
 id serial PRIMARY KEY,
 repo_id integer NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
 number integer NOT NULL,
 fingerprint text NOT NULL,
 report jsonb NOT NULL,
 fetched_at timestamp NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS pr_evidence_repo_number_idx ON pr_evidence(repo_id,number);
CREATE TABLE IF NOT EXISTS issue_pr_reviews (
 id serial PRIMARY KEY,
 issue_id integer NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
 evidence_id integer NOT NULL REFERENCES pr_evidence(id) ON DELETE CASCADE,
 fingerprint text NOT NULL,
 report jsonb NOT NULL,
 note text NOT NULL,
 reviewed_at timestamp NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS issue_pr_reviews_pair_idx ON issue_pr_reviews(issue_id,evidence_id);
COMMIT;
