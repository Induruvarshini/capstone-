import type {
  ChunkRecord,
  CitationRecord,
  DocumentRecord,
  QueryRecord,
  RetrievedChunk,
} from './models';
import { extractPdf } from './pdf.service';
import { extractWord, extractWordPages } from './word.service';
import { environment } from './environments/environment';

interface BackendHealth {
  status: string;
  documents: number;
  chunks: number;
  index_built: boolean;
  embedding_model: string;
  generation_model: string;
  device: string;
}

interface ExtractedPages {
  pages: Array<{ pageNumber: number; text: string }>;
  totalChars: number;
  pageCount: number;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${environment.backendUrl}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(
      `The local RAG backend is unavailable at ${environment.backendUrl}. Start the Python backend and try again.${reason}`,
    );
  }

  let result: { detail?: string };
  try {
    result = await response.json() as { detail?: string };
  } catch (error) {
    const reason = error instanceof Error ? ` ${error.message}` : '';
    throw new Error(`The backend returned an invalid response.${reason}`);
  }
  if (!response.ok) {
    throw new Error(result?.detail ?? `Backend request failed (${response.status}).`);
  }
  return result as T;
}

export function fetchBackendHealth(): Promise<BackendHealth> {
  return request<BackendHealth>('/api/health');
}

export function fetchDocuments(): Promise<DocumentRecord[]> {
  return request<DocumentRecord[]>('/api/documents');
}

export function fetchChunks(): Promise<ChunkRecord[]> {
  return request<ChunkRecord[]>('/api/chunks');
}

export async function uploadDocument(file: File): Promise<DocumentRecord> {
  const fileType = file.type.toLowerCase();
  const filename = file.name.toLowerCase();
  let extracted: ExtractedPages;

  if (fileType === 'application/pdf' || filename.endsWith('.pdf')) {
    extracted = await extractPdf(file);
  } else if (
    fileType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    fileType === 'application/msword' ||
    filename.endsWith('.docx') ||
    filename.endsWith('.doc')
  ) {
    const wordData = await extractWord(file);
    extracted = {
      pageCount: wordData.pageCount,
      totalChars: wordData.totalChars,
      pages: extractWordPages(wordData.text),
    };
  } else {
    throw new Error(`Unsupported file type: ${fileType}. Please upload PDF or Word documents.`);
  }

  return request<DocumentRecord>('/api/documents', {
    method: 'POST',
    body: JSON.stringify({
      filename: file.name,
      file_size: file.size,
      page_count: extracted.pageCount,
      total_chars: extracted.totalChars,
      pages: extracted.pages.map((page) => ({
        page_number: page.pageNumber,
        text: page.text,
      })),
    }),
  });
}

export async function buildSearchIndex(): Promise<{ documents: number; chunks: number }> {
  return request<{ documents: number; chunks: number }>('/api/index/build', {
    method: 'POST',
  });
}

export function searchQuery(
  query: string,
  topK = 4,
): Promise<{
  queryRecord: QueryRecord;
  citations: CitationRecord[];
  retrieved: RetrievedChunk[];
  answer: string;
}> {
  return request('/api/search', {
    method: 'POST',
    body: JSON.stringify({ query, top_k: topK }),
  });
}

export function fetchQueryHistory(limit = 20): Promise<QueryRecord[]> {
  return request<QueryRecord[]>(`/api/queries?limit=${limit}`);
}

export async function deleteDocument(id: string): Promise<void> {
  await request<{ deleted: boolean }>(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
