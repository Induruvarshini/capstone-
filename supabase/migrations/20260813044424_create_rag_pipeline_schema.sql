/*
# RAG Pipeline Schema (single-tenant, no auth)

## Overview
Creates the data model for a Retrieval-Augmented Generation (RAG) pipeline:
documents are uploaded, split into chunks, indexed, and searched to produce
answers with citations.

## New Tables

1. `documents`
   - `id` (uuid, primary key)
   - `filename` (text, not null) — original uploaded PDF filename
   - `file_size` (bigint) — size in bytes
   - `page_count` (int) — number of pages in the PDF
   - `total_chars` (int) — total extracted text length
   - `status` (text) — 'uploaded' | 'indexed'
   - `uploaded_at` (timestamptz)

2. `chunks`
   - `id` (uuid, primary key)
   - `document_id` (uuid FK → documents, cascade delete)
   - `chunk_index` (int) — ordinal position within the document
   - `page_number` (int) — page this chunk came from
   - `content` (text, not null) — the text of this chunk
   - `token_count` (int) — approximate token count
   - `created_at` (timestamptz)

3. `queries`
   - `id` (uuid, primary key)
   - `query_text` (text, not null) — the user's search question
   - `answer` (text) — generated answer
   - `created_at` (timestamptz)

4. `citations`
   - `id` (uuid, primary key)
   - `query_id` (uuid FK → queries, cascade delete)
   - `document_id` (uuid FK → documents)
   - `chunk_id` (uuid FK → chunks)
   - `rank` (int) — retrieval rank (1 = most relevant)
   - `score` (float) — similarity/relevance score
   - `snippet` (text) — the matched text snippet
   - `page_number` (int) — page cited
   - `filename` (text) — document filename at time of query

## Security
- RLS enabled on all tables.
- Single-tenant (no sign-in): policies use `TO anon, authenticated` so the
  anon-key frontend can read and write. Data is intentionally shared/public.
*/

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename text NOT NULL,
  file_size bigint NOT NULL DEFAULT 0,
  page_count int NOT NULL DEFAULT 0,
  total_chars int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'uploaded',
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_documents" ON documents;
CREATE POLICY "anon_select_documents" ON documents FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_documents" ON documents;
CREATE POLICY "anon_insert_documents" ON documents FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_documents" ON documents;
CREATE POLICY "anon_update_documents" ON documents FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_documents" ON documents;
CREATE POLICY "anon_delete_documents" ON documents FOR DELETE
  TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index int NOT NULL DEFAULT 0,
  page_number int NOT NULL DEFAULT 1,
  content text NOT NULL,
  token_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chunks_document_id ON chunks(document_id);

ALTER TABLE chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_chunks" ON chunks;
CREATE POLICY "anon_select_chunks" ON chunks FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_chunks" ON chunks;
CREATE POLICY "anon_insert_chunks" ON chunks FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_chunks" ON chunks;
CREATE POLICY "anon_update_chunks" ON chunks FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_chunks" ON chunks;
CREATE POLICY "anon_delete_chunks" ON chunks FOR DELETE
  TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS queries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  query_text text NOT NULL,
  answer text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE queries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_queries" ON queries;
CREATE POLICY "anon_select_queries" ON queries FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_queries" ON queries;
CREATE POLICY "anon_insert_queries" ON queries FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_queries" ON queries;
CREATE POLICY "anon_update_queries" ON queries FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_queries" ON queries;
CREATE POLICY "anon_delete_queries" ON queries FOR DELETE
  TO anon, authenticated USING (true);

CREATE TABLE IF NOT EXISTS citations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  query_id uuid NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_id uuid NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
  rank int NOT NULL DEFAULT 0,
  score float NOT NULL DEFAULT 0,
  snippet text NOT NULL DEFAULT '',
  page_number int NOT NULL DEFAULT 1,
  filename text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_citations_query_id ON citations(query_id);

ALTER TABLE citations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_citations" ON citations;
CREATE POLICY "anon_select_citations" ON citations FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_citations" ON citations;
CREATE POLICY "anon_insert_citations" ON citations FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_citations" ON citations;
CREATE POLICY "anon_update_citations" ON citations FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_citations" ON citations;
CREATE POLICY "anon_delete_citations" ON citations FOR DELETE
  TO anon, authenticated USING (true);