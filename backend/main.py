from __future__ import annotations

import os
import re
import sqlite3
import threading
import time
import uuid
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import torch
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sentence_transformers import SentenceTransformer
from transformers import AutoModelForSeq2SeqLM, AutoTokenizer


BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR.parent / ".env")
DATABASE_PATH = Path(os.environ.get("RAG_DATABASE_PATH", BASE_DIR / "data" / "rag_pipeline.db"))
EMBEDDING_MODEL_NAME = os.environ.get("RAG_EMBEDDING_MODEL", "BAAI/bge-small-en-v1.5")
GENERATION_MODEL_NAME = os.environ.get("RAG_GENERATION_MODEL", "google/flan-t5-base")
CHUNK_WORDS = 120
CHUNK_OVERLAP = 25
MAX_SEARCH_RESULTS = 5
MIN_RELEVANCE = 0.25
ABSTENTION = "I couldn't find that in the uploaded documents."
TOKEN_PATTERN = re.compile(r"[a-z0-9]+")
SENTENCE_PATTERN = re.compile(r"(?<=[.!?])\s+")
SCHEMA_PURPOSES = {
    "documents": {
        "id": "Unique document ID",
        "filename": "Uploaded file name",
        "title": "Paper title, if available",
        "author": "Paper author, if available",
        "domain": "Research domain, e.g. AI or healthcare",
        "file_hash": "Hash used to detect duplicate files",
        "file_size": "File size in bytes",
        "page_count": "Number of pages",
        "total_chars": "Extracted character count",
        "status": "uploaded, processing, indexed, or failed",
        "error_message": "Processing error, if any",
        "uploaded_at": "Upload timestamp",
        "updated_at": "Last status update",
    },
    "chunks": {
        "id": "Unique chunk ID",
        "document_id": "Links to documents.id",
        "chunk_index": "Chunk position within document",
        "page_number": "Original document page",
        "section_title": "Section heading, if detected",
        "content": "Text passage used for retrieval",
        "token_count": "Number of tokens in the passage",
        "char_start": "Starting character offset, if tracked",
        "char_end": "Ending character offset, if tracked",
        "embedding": "Binary vector embedding",
        "embedding_model": "Model used to create the embedding",
        "created_at": "Chunk creation timestamp",
    },
    "queries": {
        "id": "Unique query ID",
        "query_text": "User's question",
        "answer": "Generated answer",
        "retrieval_method": "Retrieval approach used",
        "top_k": "Maximum number of passages requested",
        "model_name": "Answer-generation model",
        "status": "Query success or failure",
        "latency_ms": "Request processing time in milliseconds",
        "created_at": "Query timestamp",
    },
    "citations": {
        "id": "Unique citation ID",
        "query_id": "Links to queries.id",
        "chunk_id": "Links to chunks.id",
        "citation_number": "Citation order in the answer",
        "relevance_score": "Retrieval relevance score",
        "support_status": "Whether citation support has been verified",
        "created_at": "Citation creation timestamp",
    },
    "retrieval_evaluations": {
        "id": "Unique evaluation ID",
        "query_id": "Links to queries.id",
        "metric_name": "Metric, e.g. Recall@K, MRR, or nDCG@K",
        "metric_value": "Calculated metric value",
        "evaluation_type": "Retrieval or citation evaluation",
        "evaluator_version": "Evaluation logic version",
        "created_at": "Evaluation timestamp",
    },
    "hard_negatives": {
        "id": "Unique record ID",
        "query_text": "Query used for mining",
        "positive_chunk_id": "Relevant passage",
        "negative_chunk_id": "Difficult irrelevant passage",
        "mining_method": "How the negative was selected",
        "positive_score": "Positive passage score",
        "negative_score": "Negative passage score",
        "created_at": "Mining timestamp",
    },
}
STOP_WORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "for",
    "from", "had", "has", "have", "he", "her", "his", "i", "in", "is", "it",
    "its", "of", "on", "or", "our", "she", "that", "the", "their", "them",
    "there", "they", "this", "to", "was", "we", "were", "what", "when",
    "where", "which", "who", "will", "with", "you", "your",
}

_embedding_model: SentenceTransformer | None = None
_tokenizer: Any = None
_generation_model: Any = None
_model_lock = threading.Lock()


@contextmanager
def connect_database():
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize_database() -> None:
    with connect_database() as connection:
        connection.executescript(
            """
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                title TEXT,
                author TEXT,
                domain TEXT,
                file_hash TEXT,
                file_size INTEGER NOT NULL,
                page_count INTEGER NOT NULL,
                total_chars INTEGER NOT NULL,
                status TEXT NOT NULL,
                error_message TEXT,
                uploaded_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS chunks (
                id TEXT PRIMARY KEY,
                document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                chunk_index INTEGER NOT NULL,
                page_number INTEGER NOT NULL,
                section_title TEXT,
                content TEXT NOT NULL,
                token_count INTEGER NOT NULL,
                char_start INTEGER,
                char_end INTEGER,
                embedding BLOB,
                embedding_model TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS chunks_document_id ON chunks(document_id);
            CREATE TABLE IF NOT EXISTS queries (
                id TEXT PRIMARY KEY,
                query_text TEXT NOT NULL,
                answer TEXT NOT NULL,
                retrieval_method TEXT NOT NULL DEFAULT 'semantic',
                top_k INTEGER NOT NULL DEFAULT 4,
                model_name TEXT,
                status TEXT NOT NULL DEFAULT 'success',
                latency_ms INTEGER,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS citations (
                id TEXT PRIMARY KEY,
                query_id TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
                chunk_id TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
                citation_number INTEGER NOT NULL,
                relevance_score REAL NOT NULL,
                support_status TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS retrieval_evaluations (
                id TEXT PRIMARY KEY,
                query_id TEXT NOT NULL REFERENCES queries(id) ON DELETE CASCADE,
                metric_name TEXT NOT NULL,
                metric_value REAL NOT NULL,
                evaluation_type TEXT NOT NULL,
                evaluator_version TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS hard_negatives (
                id TEXT PRIMARY KEY,
                query_text TEXT NOT NULL,
                positive_chunk_id TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
                negative_chunk_id TEXT NOT NULL REFERENCES chunks(id) ON DELETE CASCADE,
                mining_method TEXT NOT NULL,
                positive_score REAL NOT NULL,
                negative_score REAL NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )
        migrations = {
            "documents": {
                "title": "TEXT",
                "author": "TEXT",
                "domain": "TEXT",
                "file_hash": "TEXT",
                "error_message": "TEXT",
                "updated_at": "TEXT",
            },
            "chunks": {
                "section_title": "TEXT",
                "char_start": "INTEGER",
                "char_end": "INTEGER",
                "embedding_model": "TEXT",
            },
            "queries": {
                "retrieval_method": "TEXT NOT NULL DEFAULT 'semantic'",
                "top_k": "INTEGER NOT NULL DEFAULT 4",
                "model_name": "TEXT",
                "status": "TEXT NOT NULL DEFAULT 'success'",
                "latency_ms": "INTEGER",
            },
        }
        for table, columns in migrations.items():
            existing_columns = {
                row["name"]
                for row in connection.execute(f"PRAGMA table_info({table})")
            }
            for column, definition in columns.items():
                if column not in existing_columns:
                    connection.execute(
                        f"ALTER TABLE {table} ADD COLUMN {column} {definition}"
                    )
        connection.execute(
            "UPDATE documents SET updated_at = uploaded_at WHERE updated_at IS NULL"
        )


@asynccontextmanager
async def lifespan(_: FastAPI):
    initialize_database()
    yield


app = FastAPI(
    title="Local PyTorch RAG API",
    description="Local document search and question answering powered by PyTorch.",
    version="1.0.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get(
        "RAG_ALLOWED_ORIGINS",
        "http://localhost:4200,http://127.0.0.1:4200,http://localhost:4201,http://127.0.0.1:4201",
    ).split(","),
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class PageInput(BaseModel):
    page_number: int = Field(ge=1)
    text: str


class DocumentInput(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    title: str | None = None
    author: str | None = None
    domain: str | None = None
    file_hash: str | None = None
    file_size: int = Field(ge=0)
    page_count: int = Field(ge=0)
    total_chars: int = Field(ge=0)
    pages: list[PageInput]


class SearchInput(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    top_k: int = Field(default=4, ge=1, le=MAX_SEARCH_RESULTS)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def chunk_pages(pages: list[PageInput], document_id: str) -> list[dict[str, Any]]:
    chunks: list[dict[str, Any]] = []
    chunk_index = 0
    step = CHUNK_WORDS - CHUNK_OVERLAP

    for page in pages:
        word_matches = list(re.finditer(r"\S+", page.text))
        words = [match.group() for match in word_matches]
        for start in range(0, len(words), step):
            end = min(start + CHUNK_WORDS, len(words))
            content = " ".join(words[start:end]).strip()
            if not content:
                continue
            chunks.append(
                {
                    "id": str(uuid.uuid4()),
                    "document_id": document_id,
                    "chunk_index": chunk_index,
                    "page_number": page.page_number,
                    "content": content,
                    "token_count": end - start,
                    "char_start": word_matches[start].start(),
                    "char_end": word_matches[end - 1].end(),
                    "created_at": now_iso(),
                }
            )
            chunk_index += 1
            if end >= len(words):
                break
    return chunks


def get_embedding_model() -> SentenceTransformer:
    global _embedding_model
    if _embedding_model is None:
        with _model_lock:
            if _embedding_model is None:
                _embedding_model = SentenceTransformer(EMBEDDING_MODEL_NAME, device="cpu")
    return _embedding_model


def get_generation_model() -> tuple[Any, Any]:
    global _tokenizer, _generation_model
    if _tokenizer is None or _generation_model is None:
        with _model_lock:
            if _tokenizer is None or _generation_model is None:
                _tokenizer = AutoTokenizer.from_pretrained(GENERATION_MODEL_NAME)
                _generation_model = AutoModelForSeq2SeqLM.from_pretrained(
                    GENERATION_MODEL_NAME
                ).to("cpu")
                _generation_model.eval()
    return _tokenizer, _generation_model


def tokenize(text: str) -> list[str]:
    return [
        token
        for token in TOKEN_PATTERN.findall(text.lower())
        if len(token) > 2 and token not in STOP_WORDS
    ]


def extract_exact_phrase_numeric_value(query: str, text: str) -> str | None:
    query_terms = list(dict.fromkeys(tokenize(query)))
    if not query_terms:
        return None
    matches = [
        match
        for match in TOKEN_PATTERN.finditer(text.lower())
        if len(match.group()) > 2 and match.group() not in STOP_WORDS
    ]
    content_terms = [match.group() for match in matches]
    for index in range(len(content_terms) - len(query_terms) + 1):
        if content_terms[index : index + len(query_terms)] != query_terms:
            continue
        phrase_end = matches[index + len(query_terms) - 1].end()
        value_match = re.match(
            r"\s*[:=]?\s*\d+(?:[.,]\d+)*(?:\s*/\s*\d+)?%?",
            text[phrase_end:],
        )
        if value_match:
            answer_end = phrase_end + value_match.end()
            return text[matches[index].start() : answer_end].strip()

    sentence_matches = [
        sentence.strip()
        for sentence in re.split(r"(?<=[.!?])\s+|[\n;]", text)
        if sentence.strip()
    ]
    for sentence in sentence_matches:
        sentence_terms = set(tokenize(sentence))
        overlap = sentence_terms & set(query_terms)
        if not overlap:
            continue
        number_matches = list(
            re.finditer(
                r"(?<![A-Za-z0-9])(?:\d+(?:[.,]\d+)*(?:\s*/\s*\d+)?%?)(?![A-Za-z0-9])",
                sentence,
            )
        )
        if not number_matches:
            continue
        label_match = next(
            (
                match
                for term in overlap
                for match in re.finditer(re.escape(term), sentence.lower())
            ),
            None,
        )
        if label_match is not None:
            number_match = next(
                (
                    match
                    for match in number_matches
                    if match.start() >= label_match.end()
                ),
                number_matches[-1],
            )
            start = label_match.start()
            end = number_match.end()
            candidate = sentence[start:end].strip(" \t\r\n.,;:")
            if candidate:
                return candidate
        number_match = number_matches[0]
        candidate = sentence[max(0, number_match.start() - 60):number_match.end()].strip(" \t\r\n.,;:")
        if candidate:
            return candidate
    return None


def lexical_scores(query: str, contents: list[str]) -> list[float]:
    query_terms = list(dict.fromkeys(tokenize(query)))
    if not query_terms:
        return [0.0] * len(contents)

    document_terms = [tokenize(content) for content in contents]
    unique_document_terms = [set(terms) for terms in document_terms]
    document_frequency = {
        term: sum(term in terms for terms in unique_document_terms)
        for term in query_terms
    }
    average_length = (
        sum(len(terms) for terms in document_terms) / max(len(document_terms), 1)
    )
    average_length = max(average_length, 1.0)
    raw_scores: list[float] = []
    for terms in document_terms:
        frequencies: dict[str, int] = {}
        for term in terms:
            frequencies[term] = frequencies.get(term, 0) + 1
        score = 0.0
        for term in query_terms:
            frequency = frequencies.get(term, 0)
            if not frequency:
                continue
            df = document_frequency[term]
            inverse_frequency = np.log(
                1.0 + (len(document_terms) - df + 0.5) / (df + 0.5)
            )
            score += inverse_frequency * (frequency * 2.2) / (
                frequency + 1.2 * (0.25 + 0.75 * len(terms) / average_length)
            )
        raw_scores.append(float(score))

    normalized_bm25 = [score / (score + 2.0) for score in raw_scores]
    inverse_frequencies = {
        term: float(
            np.log(
                1.0
                + (len(document_terms) - document_frequency[term] + 0.5)
                / (document_frequency[term] + 0.5)
            )
        )
        for term in query_terms
    }
    total_inverse_frequency = sum(inverse_frequencies.values())
    return [
        0.75
        * sum(
            inverse_frequencies[term]
            for term in query_terms
            if term in terms
        )
        / total_inverse_frequency
        + 0.25 * bm25_score
        for terms, bm25_score in zip(unique_document_terms, normalized_bm25)
    ]


def retrieve_chunks(
    query: str, rows: list[sqlite3.Row], query_embedding: np.ndarray, top_k: int
) -> list[dict[str, Any]]:
    contents = [row["content"] for row in rows]
    lexical = lexical_scores(query, contents)
    query_terms = list(dict.fromkeys(tokenize(query)))
    unique_document_terms = [set(tokenize(content)) for content in contents]
    content_tokens = [tokenize(content) for content in contents]
    document_frequency = {
        term: sum(term in terms for terms in unique_document_terms)
        for term in query_terms
    }
    anchor_term = None
    if len(query_terms) <= 3:
        matched_terms = [term for term in query_terms if document_frequency[term] > 0]
        if matched_terms:
            anchor_term = min(matched_terms, key=lambda term: document_frequency[term])

    candidates: list[dict[str, Any]] = []
    for row, lexical_score, terms, tokens in zip(
        rows, lexical, unique_document_terms, content_tokens
    ):
        if anchor_term is not None and anchor_term not in terms:
            continue
        vector = np.frombuffer(row["embedding"], dtype=np.float32)
        if vector.shape != query_embedding.shape:
            continue
        cosine = float(np.dot(query_embedding, vector))
        exact_phrase = any(
            tokens[index : index + len(query_terms)] == query_terms
            for index in range(len(tokens) - len(query_terms) + 1)
        ) if query_terms else False
        overlap = len(set(query_terms) & terms) / max(len(query_terms), 1)
        exact_value = bool(extract_exact_phrase_numeric_value(query, row["content"]))
        if len(query_terms) <= 3:
            evidence_match = overlap >= 0.34 or exact_phrase or exact_value
            if not evidence_match and lexical_score < 0.35:
                continue
        elif overlap == 0 and lexical_score < 0.25 and cosine < MIN_RELEVANCE:
            continue
        if cosine < MIN_RELEVANCE and lexical_score == 0 and not (exact_phrase or exact_value):
            continue
        score = (
            0.30 * max(cosine, 0.0)
            + 0.35 * lexical_score
            + 0.10 * exact_phrase
            + 0.25 * exact_value
            + 0.15 * overlap
        )
        candidates.append(
            {
                "row": row,
                "score": score,
                "terms": terms,
            }
        )

    candidates.sort(key=lambda result: result["score"], reverse=True)
    selected: list[dict[str, Any]] = []
    page_counts: dict[tuple[str, int], int] = {}
    for candidate in candidates:
        row = candidate["row"]
        page_key = (row["document_id"], row["page_number"])
        if page_counts.get(page_key, 0) >= 2:
            continue
        is_duplicate = any(
            previous["row"]["document_id"] == row["document_id"]
            and len(candidate["terms"] & previous["terms"])
            / max(len(candidate["terms"] | previous["terms"]), 1)
            > 0.78
            for previous in selected
        )
        if is_duplicate:
            continue
        selected.append(candidate)
        page_counts[page_key] = page_counts.get(page_key, 0) + 1
        if len(selected) >= top_k:
            break
    return selected


def supporting_snippet(query: str, text: str, limit: int = 420) -> str:
    query_terms = list(dict.fromkeys(tokenize(query)))
    if query_terms:
        sentences = [
            sentence.strip()
            for sentence in SENTENCE_PATTERN.split(text)
            if sentence.strip()
        ]
        best_sentence: tuple[tuple[int, int], str] | None = None
        for sentence in sentences:
            sentence_tokens = tokenize(sentence)
            has_exact_phrase = any(
                sentence_tokens[index : index + len(query_terms)] == query_terms
                for index in range(len(sentence_tokens) - len(query_terms) + 1)
            )
            overlap = len(set(query_terms) & set(sentence_tokens))
            if overlap:
                score = (int(has_exact_phrase), overlap)
                if best_sentence is None or score > best_sentence[0]:
                    best_sentence = (score, sentence)
        if best_sentence is not None:
            text = best_sentence[1]

    matches = [
        match
        for match in TOKEN_PATTERN.finditer(text.lower())
        if len(match.group()) > 2 and match.group() not in STOP_WORDS
    ]
    content_terms = [match.group() for match in matches]
    anchor_start = 0
    anchor_end = min(len(text), limit)

    if query_terms:
        exact_start = next(
            (
                index
                for index in range(len(content_terms) - len(query_terms) + 1)
                if content_terms[index : index + len(query_terms)] == query_terms
            ),
            None,
        )
        if exact_start is not None:
            anchor_start = matches[exact_start].start()
            anchor_end = matches[exact_start + len(query_terms) - 1].end()
        else:
            present_terms = set(query_terms) & set(content_terms)
            if present_terms:
                counts: dict[str, int] = {}
                left = 0
                best_window: tuple[int, int, int] | None = None
                for right, term in enumerate(content_terms):
                    if term in present_terms:
                        counts[term] = counts.get(term, 0) + 1
                    while len(counts) == len(present_terms):
                        span = matches[right].end() - matches[left].start()
                        if best_window is None or span < best_window[2]:
                            best_window = (left, right, span)
                        left_term = content_terms[left]
                        if left_term in present_terms:
                            counts[left_term] -= 1
                            if counts[left_term] == 0:
                                del counts[left_term]
                        left += 1
                if best_window is not None:
                    anchor_start = matches[best_window[0]].start()
                    anchor_end = matches[best_window[1]].end()
                else:
                    first_match = next(
                        match for match in matches if match.group() in present_terms
                    )
                    anchor_start = first_match.start()
                    anchor_end = first_match.end()

    anchor_length = anchor_end - anchor_start
    start = max(0, anchor_start - max(0, (limit - anchor_length) // 2))
    end = min(len(text), start + limit)
    start = max(0, end - limit)
    excerpt = text[start:end].strip()
    return ("…" if start else "") + excerpt + ("…" if end < len(text) else "")


def answer_is_grounded(answer: str, evidence_text: str) -> bool:
    answer_numbers = set(re.findall(r"\d+(?:[.,]\d+)*(?:\s*/\s*\d+)?%?", answer))
    evidence_numbers = set(
        re.findall(r"\d+(?:[.,]\d+)*(?:\s*/\s*\d+)?%?", evidence_text)
    )
    if answer_numbers and not answer_numbers.issubset(evidence_numbers):
        return False

    answer_terms = set(tokenize(answer))
    evidence_terms = set(tokenize(evidence_text))
    if not answer_terms:
        return bool(answer.strip())
    overlap = len(answer_terms & evidence_terms) / len(answer_terms)
    return overlap >= 0.55


def generate_grounded_answer(query: str, results: list[dict[str, Any]]) -> str:
    if len(tokenize(query)) <= 3:
        for rank, item in enumerate(results, start=1):
            exact_value = extract_exact_phrase_numeric_value(
                query, item["row"]["content"]
            )
            if exact_value:
                return f"{exact_value} [{rank}]"

    evidence_limit = 100 if len(tokenize(query)) <= 3 else 280
    answer_results = results[:1] if len(tokenize(query)) <= 3 else results
    evidence = "\n".join(
        f"[{rank}] {supporting_snippet(query, item['row']['content'], limit=evidence_limit)}"
        for rank, item in enumerate(answer_results, start=1)
    )
    prompt = (
        "Answer the user's question using only the evidence below. "
        "Give only the requested fact in one short sentence of at most 20 words. "
        "Do not include unrelated facts or repeat the surrounding passage. "
        "Preserve the requested value and its label as written. "
        "Cite the answer using source labels exactly as shown, "
        "for example [1]. Do not repeat the passages. Do not infer missing facts. "
        f"If the evidence does not answer the question, reply exactly: {ABSTENTION}\n\n"
        f"Question: {query}\n\nEvidence:\n{evidence}\n\nAnswer:"
    )
    tokenizer, model = get_generation_model()
    inputs = tokenizer(prompt, return_tensors="pt", truncation=True, max_length=768)
    with torch.inference_mode():
        output = model.generate(
            **inputs,
            max_new_tokens=128,
            num_beams=4,
            do_sample=False,
            no_repeat_ngram_size=3,
        )
    answer = tokenizer.decode(output[0], skip_special_tokens=True).strip()
    answer = re.sub(r"\s+", " ", answer)
    if not answer or ABSTENTION.lower() in answer.lower():
        return ABSTENTION

    evidence_text = "\n".join(
        supporting_snippet(query, item["row"]["content"], limit=280)
        for item in answer_results
    )
    if not answer_is_grounded(answer_text := re.sub(r"\[\d+\]", "", answer).strip(), evidence_text):
        return (
            f"{supporting_snippet(query, answer_results[0]['row']['content'], limit=50)} [1]"
        )

    valid_ranks = set(range(1, len(answer_results) + 1))
    answer_ranks = {int(rank) for rank in re.findall(r"\[(\d+)\]", answer)}
    answer_text = re.sub(r"\[\d+\]", "", answer).strip(" \t\r\n.,;:")
    if not answer_text:
        return f"{supporting_snippet(query, answer_results[0]['row']['content'], limit=50)} [1]"
    if not answer_ranks or not answer_ranks.issubset(valid_ranks):
        return f"{supporting_snippet(query, answer_results[0]['row']['content'])} [1]"

    sentences = SENTENCE_PATTERN.split(answer)
    if len(sentences) > 1:
        answer = sentences[0].strip()
    return answer


def document_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "filename": row["filename"],
        "title": row["title"],
        "author": row["author"],
        "domain": row["domain"],
        "file_hash": row["file_hash"],
        "file_size": row["file_size"],
        "page_count": row["page_count"],
        "total_chars": row["total_chars"],
        "status": row["status"],
        "error_message": row["error_message"],
        "uploaded_at": row["uploaded_at"],
        "updated_at": row["updated_at"],
    }


def chunk_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "document_id": row["document_id"],
        "chunk_index": row["chunk_index"],
        "page_number": row["page_number"],
        "section_title": row["section_title"],
        "content": row["content"],
        "token_count": row["token_count"],
        "char_start": row["char_start"],
        "char_end": row["char_end"],
        "embedding_model": row["embedding_model"],
        "created_at": row["created_at"],
    }


def index_is_built(connection: sqlite3.Connection) -> bool:
    counts = connection.execute(
        """
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END) AS embedded
        FROM chunks
        """
    ).fetchone()
    return bool(counts["total"] and counts["total"] == counts["embedded"])


@app.get("/")
def dashboard() -> Any:
    from fastapi.responses import HTMLResponse

    return HTMLResponse(
        """
        <!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <title>Local RAG Backend Dashboard</title>
            <style>
              :root { color-scheme: dark; font-family: Inter, system-ui, sans-serif; background: #0b1120; color: #e8eef9; }
              * { box-sizing: border-box; }
              body { max-width: 1180px; margin: 0 auto; padding: 38px 24px 64px; }
              h1 { margin: 0 0 8px; font-size: clamp(26px, 4vw, 36px); }
              h2 { margin: 36px 0 8px; font-size: 23px; }
              p, small { color: #a9b8ce; }
              .subtitle { margin-top: 0; }
              .grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(190px,1fr)); gap: 14px; margin: 26px 0; }
              .card, details { background: #131d2e; border: 1px solid #293850; border-radius: 12px; }
              .card { padding: 18px; min-width: 0; }
              .value { font-size: 22px; font-weight: 700; margin-top: 9px; overflow-wrap: anywhere; }
              .links { display: flex; flex-wrap: wrap; gap: 10px; }
              a { display: inline-block; color: white; text-decoration: none; background: #5145cd; border-radius: 8px; padding: 10px 14px; }
              a:hover { background: #6558e8; }
              #schema { display: grid; gap: 12px; margin-top: 18px; }
              details { overflow: hidden; }
              summary { cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 17px 19px; font-weight: 650; }
              summary code { color: #c4bfff; font-size: 15px; }
              .row-count { color: #9eacc1; font-size: 13px; font-weight: 400; white-space: nowrap; }
              .table-wrap { overflow-x: auto; border-top: 1px solid #293850; }
              table { width: 100%; border-collapse: collapse; min-width: 570px; text-align: left; }
              th, td { padding: 11px 16px; border-bottom: 1px solid #202e42; vertical-align: top; }
              th { color: #9eacc1; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
              td { font-size: 14px; }
              td:first-child code { color: #d7d2ff; }
              td:nth-child(2) { color: #9ec9ff; white-space: nowrap; }
              td:last-child { color: #b7c3d5; }
              tr:last-child td { border-bottom: 0; }
              #schema-state { padding: 14px 0; }
              @media (max-width: 560px) { body { padding: 26px 15px 48px; } summary { padding: 15px; } }
            </style>
          </head>
          <body>
            <h1>Local PyTorch RAG backend</h1>
            <p class="subtitle">Service health and the live SQLite database schema for your local retrieval pipeline.</p>
            <div class="grid">
              <section class="card"><small>Backend</small><div class="value" id="backend">Checking…</div></section>
              <section class="card"><small>Documents / chunks</small><div class="value" id="counts">Checking…</div></section>
              <section class="card"><small>Search index</small><div class="value" id="index">Checking…</div></section>
              <section class="card"><small>PyTorch answer model</small><div class="value" id="model">Checking…</div></section>
            </div>
            <div class="links">
              <a href="/docs">Interactive API docs</a>
              <a href="/api/health">Health JSON</a>
            </div>
            <h2>Database tables</h2>
            <p>Expand a table to see every column, SQLite type, purpose, and current row count.</p>
            <div id="schema-state">Loading database schema…</div>
            <div id="schema"></div>
            <script>
              const setText = (id, value) => {
                document.getElementById(id).textContent = value;
              };
              const renderSchema = (tables) => {
                const container = document.getElementById('schema');
                for (const table of tables) {
                  const details = document.createElement('details');
                  details.open = true;
                  const summary = document.createElement('summary');
                  const name = document.createElement('code');
                  const count = document.createElement('span');
                  name.textContent = table.name;
                  count.className = 'row-count';
                  count.textContent = table.row_count + (table.row_count === 1 ? ' row' : ' rows');
                  summary.append(name, count);
                  details.append(summary);

                  const wrapper = document.createElement('div');
                  wrapper.className = 'table-wrap';
                  const columns = document.createElement('table');
                  const head = document.createElement('thead');
                  const headerRow = document.createElement('tr');
                  for (const label of ['Column', 'Type', 'Purpose']) {
                    const cell = document.createElement('th');
                    cell.textContent = label;
                    headerRow.appendChild(cell);
                  }
                  head.appendChild(headerRow);
                  columns.appendChild(head);

                  const body = document.createElement('tbody');
                  for (const column of table.columns) {
                    const row = document.createElement('tr');
                    const columnName = document.createElement('td');
                    const code = document.createElement('code');
                    const type = document.createElement('td');
                    const purpose = document.createElement('td');
                    code.textContent = column.name;
                    type.textContent = column.type;
                    purpose.textContent = column.purpose;
                    columnName.appendChild(code);
                    row.append(columnName, type, purpose);
                    body.appendChild(row);
                  }
                  columns.appendChild(body);
                  wrapper.appendChild(columns);
                  details.appendChild(wrapper);
                  container.appendChild(details);
                }
                setText('schema-state', tables.length + ' tables · schema read directly from SQLite');
              };

              Promise.all([
                fetch('/api/health').then(response => {
                  if (!response.ok) throw new Error('Health check failed');
                  return response.json();
                }),
                fetch('/api/schema').then(response => {
                  if (!response.ok) throw new Error('Schema request failed');
                  return response.json();
                })
              ])
                .then(([health, schema]) => {
                  document.getElementById('backend').textContent = 'Online';
                  document.getElementById('counts').textContent = health.documents + ' / ' + health.chunks;
                  document.getElementById('index').textContent = health.index_built ? 'Ready' : 'Not built';
                  document.getElementById('model').textContent = health.generation_model;
                  renderSchema(schema.tables);
                })
                .catch(error => {
                  setText('backend', 'Unavailable');
                  setText('counts', '—');
                  setText('index', '—');
                  setText('model', '—');
                  setText('schema-state', error.message + '. Refresh to try again.');
                });
            </script>
          </body>
        </html>
        """
    )


@app.get("/api/health")
def health() -> dict[str, Any]:
    with connect_database() as connection:
        documents = connection.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
        chunks = connection.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
        built = index_is_built(connection)
    return {
        "status": "ok",
        "documents": documents,
        "chunks": chunks,
        "index_built": built,
        "embedding_model": EMBEDDING_MODEL_NAME,
        "generation_model": GENERATION_MODEL_NAME,
        "device": "cpu",
    }


@app.get("/api/schema")
def database_schema() -> dict[str, Any]:
    tables = []
    with connect_database() as connection:
        for table_name, purposes in SCHEMA_PURPOSES.items():
            columns = {
                column["name"]: column
                for column in connection.execute(
                    f"PRAGMA table_info({table_name})"
                )
            }
            row_count = connection.execute(
                f"SELECT COUNT(*) FROM {table_name}"
            ).fetchone()[0]
            tables.append(
                {
                    "name": table_name,
                    "row_count": row_count,
                    "columns": [
                        {
                            "name": column_name,
                            "type": columns[column_name]["type"],
                            "purpose": purpose,
                        }
                        for column_name, purpose in purposes.items()
                    ],
                }
            )
    return {"tables": tables}


@app.get("/api/documents")
def list_documents() -> list[dict[str, Any]]:
    with connect_database() as connection:
        rows = connection.execute(
            "SELECT * FROM documents ORDER BY uploaded_at DESC"
        ).fetchall()
    return [document_dict(row) for row in rows]


@app.get("/api/chunks")
def list_chunks() -> list[dict[str, Any]]:
    with connect_database() as connection:
        rows = connection.execute(
            "SELECT * FROM chunks ORDER BY document_id, chunk_index"
        ).fetchall()
    return [chunk_dict(row) for row in rows]


@app.post("/api/documents")
def add_document(payload: DocumentInput) -> dict[str, Any]:
    if not any(page.text.strip() for page in payload.pages):
        raise HTTPException(
            status_code=422,
            detail="No readable text was extracted from this document.",
        )
    document_id = str(uuid.uuid4())
    uploaded_at = now_iso()
    document = {
        "id": document_id,
        "filename": Path(payload.filename).name,
        "title": payload.title,
        "author": payload.author,
        "domain": payload.domain,
        "file_hash": payload.file_hash,
        "file_size": payload.file_size,
        "page_count": payload.page_count,
        "total_chars": payload.total_chars,
        "status": "uploaded",
        "error_message": None,
        "uploaded_at": uploaded_at,
        "updated_at": uploaded_at,
    }
    chunks = chunk_pages(payload.pages, document_id)
    try:
        with connect_database() as connection:
            connection.execute(
                """
                INSERT INTO documents (
                    id, filename, title, author, domain, file_hash, file_size,
                    page_count, total_chars, status, error_message, uploaded_at, updated_at
                )
                VALUES (
                    :id, :filename, :title, :author, :domain, :file_hash, :file_size,
                    :page_count, :total_chars, :status, :error_message, :uploaded_at, :updated_at
                )
                """,
                document,
            )
            connection.executemany(
                """
                INSERT INTO chunks (
                    id, document_id, chunk_index, page_number, section_title, content,
                    token_count, char_start, char_end, created_at
                )
                VALUES (
                    :id, :document_id, :chunk_index, :page_number, NULL, :content,
                    :token_count, :char_start, :char_end, :created_at
                )
                """,
                chunks,
            )
    except sqlite3.Error as error:
        raise HTTPException(status_code=500, detail=f"Could not save document: {error}") from error
    return document


@app.delete("/api/documents/{document_id}")
def remove_document(document_id: str) -> dict[str, bool]:
    with connect_database() as connection:
        cursor = connection.execute("DELETE FROM documents WHERE id = ?", (document_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Document not found.")
    return {"deleted": True}


@app.post("/api/index/build")
def build_index() -> dict[str, int]:
    with connect_database() as connection:
        chunks = connection.execute(
            "SELECT id, content FROM chunks ORDER BY document_id, chunk_index"
        ).fetchall()
        if not chunks:
            raise HTTPException(status_code=400, detail="Upload a document before building the search index.")
        model = get_embedding_model()
        contents = [row["content"] for row in chunks]
        embeddings = model.encode(
            contents,
            batch_size=32,
            convert_to_numpy=True,
            normalize_embeddings=True,
            show_progress_bar=False,
        )
        connection.executemany(
            "UPDATE chunks SET embedding = ?, embedding_model = ? WHERE id = ?",
            [
                (
                    np.asarray(embedding, dtype=np.float32).tobytes(),
                    EMBEDDING_MODEL_NAME,
                    row["id"],
                )
                for row, embedding in zip(chunks, embeddings)
            ],
        )
        connection.execute(
            "UPDATE documents SET status = 'indexed', error_message = NULL, updated_at = ?",
            (now_iso(),),
        )
    return {"documents": len({row["id"] for row in list_documents()}), "chunks": len(chunks)}


@app.post("/api/search")
def search(payload: SearchInput) -> dict[str, Any]:
    query = payload.query.strip()
    if not query:
        raise HTTPException(status_code=422, detail="Enter a question to search.")

    started_at = time.perf_counter()
    with connect_database() as connection:
        if not index_is_built(connection):
            raise HTTPException(
                status_code=409,
                detail="The search index is not ready. Upload documents and build the index first.",
            )
        rows = connection.execute(
            """
            SELECT c.*, d.filename
            FROM chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE c.embedding IS NOT NULL
            """
        ).fetchall()
        query_embedding = get_embedding_model().encode(
            [f"Represent this sentence for searching relevant passages: {query}"],
            convert_to_numpy=True,
            normalize_embeddings=True,
            show_progress_bar=False,
        )[0]
        results = retrieve_chunks(query, rows, query_embedding, payload.top_k)
        answer = (
            generate_grounded_answer(query, results)
            if results
            else ABSTENTION
        )
        if answer == ABSTENTION:
            results = []
        query_id = str(uuid.uuid4())
        created_at = now_iso()
        latency_ms = round((time.perf_counter() - started_at) * 1000)
        connection.execute(
            """
            INSERT INTO queries (
                id, query_text, answer, retrieval_method, top_k, model_name,
                status, latency_ms, created_at
            )
            VALUES (?, ?, ?, 'hybrid', ?, ?, 'success', ?, ?)
            """,
            (
                query_id,
                query,
                answer,
                payload.top_k,
                GENERATION_MODEL_NAME,
                latency_ms,
                created_at,
            ),
        )

        citations: list[dict[str, Any]] = []
        retrieved: list[dict[str, Any]] = []
        for rank, result in enumerate(results, start=1):
            row = result["row"]
            snippet = supporting_snippet(query, row["content"])
            query_terms = set(tokenize(query))
            snippet_terms = set(tokenize(snippet))
            overlap = (
                len(query_terms & snippet_terms) / max(len(query_terms), 1)
                if query_terms
                else 0.0
            )
            support_status = (
                "supported"
                if bool(extract_exact_phrase_numeric_value(query, snippet))
                or overlap >= 0.5
                else "weak"
            )
            citation = {
                "id": str(uuid.uuid4()),
                "query_id": query_id,
                "document_id": row["document_id"],
                "chunk_id": row["id"],
                "rank": rank,
                "score": result["score"],
                "snippet": snippet,
                "page_number": row["page_number"],
                "filename": row["filename"],
            }
            connection.execute(
                """
                INSERT INTO citations (
                    id, query_id, chunk_id, citation_number, relevance_score,
                    support_status, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    citation["id"],
                    query_id,
                    row["id"],
                    rank,
                    result["score"],
                    support_status,
                    created_at,
                ),
            )
            document = {
                "id": row["document_id"],
                "filename": row["filename"],
                "file_size": 0,
                "page_count": 0,
                "total_chars": 0,
                "status": "indexed",
                "uploaded_at": "",
            }
            chunk = chunk_dict(row)
            chunk["content"] = snippet
            citations.append(citation)
            retrieved.append(
                {
                    "chunk": chunk,
                    "document": document,
                    "score": result["score"],
                    "rank": rank,
                }
            )

    return {
        "queryRecord": {
            "id": query_id,
            "query_text": query,
            "answer": answer,
            "created_at": created_at,
        },
        "citations": citations,
        "retrieved": retrieved,
        "answer": answer,
    }


@app.get("/api/queries")
def query_history(limit: int = Query(default=20, ge=1, le=100)) -> list[dict[str, Any]]:
    with connect_database() as connection:
        rows = connection.execute(
            "SELECT id, query_text, answer, created_at FROM queries ORDER BY created_at DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [dict(row) for row in rows]
