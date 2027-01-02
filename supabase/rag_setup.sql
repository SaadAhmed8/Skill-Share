-- ============================================================================
-- Skill-Share (NED University) - Help Section RAG Vector Database Setup
-- Run directly in Supabase Dashboard -> SQL Editor -> New query -> Run.
-- ============================================================================

-- 1. Enable pgvector extension
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. Help Documents (source metadata)
CREATE TABLE IF NOT EXISTS public.help_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'General',
  section text NOT NULL DEFAULT 'Overview',
  version text NOT NULL DEFAULT '1.0',
  source_path text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Help Chunks (vector embeddings + generated full-text tsvector for hybrid search)
-- Default dimension: 768 (Gemini text-embedding-004).
-- If switching to OpenAI text-embedding-3-small (1536 dims), alter embedding to vector(1536).
CREATE TABLE IF NOT EXISTS public.help_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.help_documents(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  token_count integer NOT NULL DEFAULT 0 CHECK (token_count >= 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  embedding vector(768) NOT NULL,
  fts tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_help_chunks_doc_index UNIQUE (document_id, chunk_index)
);

-- HNSW index for fast approximate cosine similarity search
CREATE INDEX IF NOT EXISTS idx_help_chunks_embedding_hnsw
  ON public.help_chunks
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

-- GIN index for hybrid full-text keyword ranking
CREATE INDEX IF NOT EXISTS idx_help_chunks_fts_gin
  ON public.help_chunks
  USING GIN (fts);

CREATE INDEX IF NOT EXISTS idx_help_chunks_document_id
  ON public.help_chunks (document_id);

-- 4. Help Analytics (query logs, retrieved chunk IDs, rate limiting, and user feedback)
CREATE TABLE IF NOT EXISTS public.help_analytics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  client_key text NOT NULL,
  question text NOT NULL,
  answer text NOT NULL,
  retrieved_chunk_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  helpful boolean,
  latency_ms integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_help_analytics_client_created
  ON public.help_analytics (client_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_help_analytics_helpful
  ON public.help_analytics (helpful, created_at DESC);

-- 5. Hybrid Search RPC: combines cosine vector similarity (75%) + keyword ts_rank_cd (25%)
CREATE OR REPLACE FUNCTION public.match_help_chunks(
  query_embedding vector(768),
  query_text text DEFAULT '',
  match_threshold double precision DEFAULT 0.45,
  match_count integer DEFAULT 5
)
RETURNS TABLE (
  chunk_id uuid,
  document_id uuid,
  title text,
  category text,
  section text,
  content text,
  metadata jsonb,
  similarity double precision,
  keyword_rank double precision,
  combined_score double precision
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH scored AS (
    SELECT
      hc.id AS chunk_id,
      hc.document_id,
      hd.title,
      hd.category,
      COALESCE(hc.metadata ->> 'section', hd.section) AS section,
      hc.content,
      hc.metadata,
      (1.0 - (hc.embedding <=> query_embedding))::double precision AS similarity,
      CASE
        WHEN trim(COALESCE(query_text, '')) = '' THEN 0.0::double precision
        ELSE LEAST(
          1.0,
          ts_rank_cd(hc.fts, websearch_to_tsquery('english', query_text))::double precision
        )
      END AS keyword_rank
    FROM public.help_chunks hc
    JOIN public.help_documents hd ON hd.id = hc.document_id
  )
  SELECT
    s.chunk_id,
    s.document_id,
    s.title,
    s.category,
    s.section,
    s.content,
    s.metadata,
    s.similarity,
    s.keyword_rank,
    ((s.similarity * 0.75) + (s.keyword_rank * 0.25))::double precision AS combined_score
  FROM scored s
  WHERE s.similarity >= match_threshold
     OR s.keyword_rank >= 0.15
  ORDER BY combined_score DESC
  LIMIT GREATEST(1, LEAST(match_count, 20));
$$;

-- 6. Row-Level Security & Grants
ALTER TABLE public.help_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.help_analytics ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.help_documents TO anon, authenticated;
GRANT SELECT ON public.help_chunks TO anon, authenticated;
GRANT SELECT, UPDATE ON public.help_analytics TO authenticated;
GRANT EXECUTE ON FUNCTION public.match_help_chunks(vector, text, double precision, integer) TO anon, authenticated;

DROP POLICY IF EXISTS "help_documents_read_all" ON public.help_documents;
CREATE POLICY "help_documents_read_all" ON public.help_documents
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "help_chunks_read_all" ON public.help_chunks;
CREATE POLICY "help_chunks_read_all" ON public.help_chunks
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "help_analytics_admin_read" ON public.help_analytics;
CREATE POLICY "help_analytics_admin_read" ON public.help_analytics
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "help_analytics_owner_feedback" ON public.help_analytics;
CREATE POLICY "help_analytics_owner_feedback" ON public.help_analytics
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
