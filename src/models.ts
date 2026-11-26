export interface DocumentRecord {
  id: string;
  filename: string;
  file_size: number;
  page_count: number;
  total_chars: number;
  status: string;
  uploaded_at: string;
}

export interface ChunkRecord {
  id: string;
  document_id: string;
  chunk_index: number;
  page_number: number;
  content: string;
  token_count: number;
  created_at: string;
}

export interface QueryRecord {
  id: string;
  query_text: string;
  answer: string | null;
  created_at: string;
}

export interface CitationRecord {
  id: string;
  query_id: string;
  document_id: string;
  chunk_id: string;
  rank: number;
  score: number;
  snippet: string;
  page_number: number;
  filename: string;
}

export interface RetrievedChunk {
  chunk: ChunkRecord;
  document: DocumentRecord;
  score: number;
  rank: number;
}

export interface SearchResult {
  query: string;
  answer: string;
  citations: CitationRecord[];
  retrieved: RetrievedChunk[];
}
