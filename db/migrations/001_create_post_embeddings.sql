CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE post_embeddings (
  post_id BIGINT PRIMARY KEY,
  category TEXT NOT NULL CHECK (
    category IN ('BOOK', 'CLOTH', 'ELECTRONIC', 'TOYS')
  ),
  content_hash VARCHAR(64) NOT NULL,
  embedding VECTOR(768) NOT NULL,
  embedding_model TEXT NOT NULL,
  embedding_version TEXT NOT NULL,
  source_updated_at TIMESTAMPTZ,
  indexed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX idx_post_embeddings_active_category
ON post_embeddings (category)
WHERE is_active = TRUE;
