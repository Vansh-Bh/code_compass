-- Apply after 0001_retrieval.sql. The host must provide the pgvector extension.
BEGIN;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS chunk_embeddings (
  chunk_id integer NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  profile text NOT NULL,
  dimensions integer NOT NULL,
  embedding vector NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT chunk_embeddings_key UNIQUE(chunk_id, profile),
  CONSTRAINT chunk_embeddings_dimensions CHECK(vector_dims(embedding) = dimensions)
);
COMMIT;
