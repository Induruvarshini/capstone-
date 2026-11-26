import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient

from backend import main


class FixedEmbeddingModel:
    def encode(self, texts, **_):
        return np.tile(np.array([1.0, 0.0, 0.0], dtype=np.float32), (len(texts), 1))


class RagApiTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.database_patch = patch.object(
            main, "DATABASE_PATH", Path(self.temp_dir.name) / "test.db"
        )
        self.embedding_patch = patch.object(
            main, "get_embedding_model", return_value=FixedEmbeddingModel()
        )
        self.answer_patch = patch.object(
            main,
            "generate_grounded_answer",
            side_effect=lambda query, results: (
                main.ABSTENTION
                if query == "unanswerable"
                else f"{results[0]['row']['content'].split('.')[0]}. [1]"
            ),
        )
        self.database_patch.start()
        self.addCleanup(self.database_patch.stop)
        self.embedding_patch.start()
        self.addCleanup(self.embedding_patch.stop)
        self.answer_patch.start()
        self.addCleanup(self.answer_patch.stop)
        self.client = TestClient(main.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def test_chunking_keeps_passages_bounded_and_overlapping(self):
        page_text = " ".join(f"word{i}" for i in range(220))
        page = main.PageInput(page_number=1, text=page_text)
        chunks = main.chunk_pages([page], "doc-1")

        self.assertEqual([chunk["token_count"] for chunk in chunks], [120, 120, 30])
        first_words = chunks[0]["content"].split()
        second_words = chunks[1]["content"].split()
        self.assertEqual(first_words[-25:], second_words[:25])
        self.assertEqual(chunks[0]["char_start"], 0)
        self.assertEqual(chunks[0]["char_end"], len(" ".join(first_words)))

    def test_short_queries_prioritize_rare_exact_terms_over_semantic_distractors(self):
        connection = sqlite3.connect(":memory:")
        connection.row_factory = sqlite3.Row
        self.addCleanup(connection.close)
        connection.executescript(
            """
            CREATE TABLE chunks (
                id TEXT, document_id TEXT, chunk_index INTEGER, page_number INTEGER,
                content TEXT, embedding BLOB
            );
            INSERT INTO chunks VALUES (
                'resume', 'resume-doc', 0, 1, 'Narayana School SSC | CGPA: 10 / 10',
                X'00000000'
            );
            INSERT INTO chunks VALUES (
                'aws', 'aws-doc', 0, 258, 'Score performance and total exam score',
                X'0000803F'
            );
            """
        )
        rows = connection.execute("SELECT * FROM chunks").fetchall()
        query_embedding = np.array([1.0], dtype=np.float32)

        results = main.retrieve_chunks("ssc score", rows, query_embedding, 4)

        self.assertEqual([result["row"]["id"] for result in results], ["resume"])
        self.assertIn("SSC | CGPA: 10 / 10", results[0]["row"]["content"])

    def test_exact_query_phrase_outranks_a_semantic_only_match(self):
        connection = sqlite3.connect(":memory:")
        connection.row_factory = sqlite3.Row
        self.addCleanup(connection.close)
        exact_embedding = np.array([0.8, 0.6], dtype=np.float32)
        semantic_embedding = np.array([1.0, 0.0], dtype=np.float32)
        connection.execute(
            """
            CREATE TABLE chunks (
                id TEXT, document_id TEXT, chunk_index INTEGER, page_number INTEGER,
                content TEXT, embedding BLOB
            )
            """
        )
        connection.executemany(
            "INSERT INTO chunks VALUES (?, ?, 0, 1, ?, ?)",
            [
                (
                    "exact",
                    "exam",
                    "Candidate Score: 786. Pass/Fail: PASS.",
                    exact_embedding.tobytes(),
                ),
                (
                    "semantic",
                    "report",
                    "Candidate Score Performance is described in the competency report.",
                    semantic_embedding.tobytes(),
                ),
            ],
        )
        rows = connection.execute("SELECT * FROM chunks").fetchall()

        results = main.retrieve_chunks(
            "candidate score", rows, semantic_embedding, 2
        )

        self.assertEqual(results[0]["row"]["id"], "exact")

    def test_exact_phrase_excerpt_centers_the_answer_value(self):
        passage = (
            "Candidate: Example Person Exam Date: 1/1/2026 Candidate ID: ABC123 "
            "Registration Number: 123 Candidate Score: 786 Pass/Fail: PASS."
        )

        snippet = main.supporting_snippet("candidate score", passage, limit=60)

        self.assertIn("Candidate Score: 786", snippet)

    def test_short_numeric_query_finds_value_from_label_in_same_sentence(self):
        passage = (
            "Education KL University B.Tech CGPA: 9.3 / 10. "
            "Narayana School SSC | CGPA: 10 / 10."
        )

        answer = main.extract_exact_phrase_numeric_value("ssc score", passage)

        self.assertIsNotNone(answer)
        self.assertIn("SSC", answer)
        self.assertIn("10 / 10", answer)

    def test_generated_answer_must_be_supported_by_evidence(self):
        grounded = "KL University has a CGPA of 9.3 / 10."
        hallucinated = "The company revenue grew 500 percent."

        self.assertTrue(
            main.answer_is_grounded(
                grounded,
                "Education: KL University B.Tech CGPA: 9.3 / 10.",
            )
        )
        self.assertFalse(
            main.answer_is_grounded(
                hallucinated,
                "The candidate studied computer science at KL University.",
            )
        )

    def test_exact_numeric_answer_is_returned_without_generation(self):
        passage = (
            "Candidate: Example Person Exam Date: 1/1/2026 Candidate ID: ABC123 "
            "Registration Number: 123 Candidate Score: 786 Pass/Fail: PASS."
        )
        self.answer_patch.stop()
        with patch.object(
            main, "get_generation_model", side_effect=AssertionError("not needed")
        ):
            answer = main.generate_grounded_answer(
                "candidate score", [{"row": {"content": passage}}]
            )

        self.assertEqual(answer, "Candidate Score: 786 [1]")

    def test_answer_evidence_keeps_the_requested_value_and_drops_distant_text(self):
        passage = (
            "Education KL University B.Tech CGPA: 9.3 / 10. "
            "2023 – 2027 Narayana Junior College Intermediate Percentage: 89.5%. "
            "2021 – 2023 Narayana School SSC | CGPA: 10 / 10 2021 Projects "
            "Task Management System and other project details."
        )

        snippet = main.supporting_snippet("ssc score", passage, limit=50)

        self.assertIn("SSC | CGPA: 10 / 10", snippet)
        self.assertNotIn("Task Management System", snippet)

    def test_citation_only_generation_falls_back_to_relevant_evidence(self):
        prompts = []

        class CitationOnlyTokenizer:
            def __call__(self, prompt, **_kwargs):
                prompts.append(prompt)
                return {"input_ids": main.torch.tensor([[1]])}

            def decode(self, *_args, **_kwargs):
                return "[1]."

        class CitationOnlyModel:
            def generate(self, **_kwargs):
                return main.torch.tensor([[1]])

        passage = (
            "Education KL University B.Tech CGPA: 9.3 / 10. "
            "2023 – 2027 Narayana Junior College Intermediate Percentage: 89.5%. "
            "2021 – 2023 Narayana School SSC | CGPA: 10 / 10 2021 Projects "
            "Task Management System and other project details."
        )
        self.answer_patch.stop()
        with patch.object(
            main,
            "get_generation_model",
            return_value=(CitationOnlyTokenizer(), CitationOnlyModel()),
        ):
            answer = main.generate_grounded_answer(
                "ssc score",
                [
                    {"row": {"content": passage}},
                    {"row": {"content": "Irrelevant passage about exam score."}},
                ],
            )

        self.assertIn("SSC | CGPA: 10 / 10", answer)
        self.assertTrue(answer.endswith("[1]"))
        self.assertEqual(prompts, [])

    def test_schema_dashboard_exposes_all_requested_tables_and_columns(self):
        response = self.client.get("/api/schema")

        self.assertEqual(response.status_code, 200)
        tables = {table["name"]: table for table in response.json()["tables"]}
        self.assertEqual(
            set(tables),
            {
                "documents",
                "chunks",
                "queries",
                "citations",
                "retrieval_evaluations",
                "hard_negatives",
            },
        )
        self.assertEqual(
            [column["name"] for column in tables["documents"]["columns"]],
            [
                "id", "filename", "title", "author", "domain", "file_hash",
                "file_size", "page_count", "total_chars", "status",
                "error_message", "uploaded_at", "updated_at",
            ],
        )
        self.assertEqual(
            [column["name"] for column in tables["chunks"]["columns"]],
            [
                "id", "document_id", "chunk_index", "page_number", "section_title",
                "content", "token_count", "char_start", "char_end", "embedding",
                "embedding_model", "created_at",
            ],
        )
        self.assertEqual(
            [column["name"] for column in tables["queries"]["columns"]],
            [
                "id", "query_text", "answer", "retrieval_method", "top_k",
                "model_name", "status", "latency_ms", "created_at",
            ],
        )
        self.assertEqual(
            [column["name"] for column in tables["citations"]["columns"]],
            [
                "id", "query_id", "chunk_id", "citation_number",
                "relevance_score", "support_status", "created_at",
            ],
        )
        self.assertEqual(
            [column["name"] for column in tables["retrieval_evaluations"]["columns"]],
            [
                "id", "query_id", "metric_name", "metric_value", "evaluation_type",
                "evaluator_version", "created_at",
            ],
        )
        self.assertEqual(
            [column["name"] for column in tables["hard_negatives"]["columns"]],
            [
                "id", "query_text", "positive_chunk_id", "negative_chunk_id",
                "mining_method", "positive_score", "negative_score", "created_at",
            ],
        )
        self.assertTrue(all(column["type"] for table in tables.values() for column in table["columns"]))
        self.assertTrue(all(column["purpose"] for table in tables.values() for column in table["columns"]))

    def test_initialize_database_migrates_existing_tables(self):
        legacy_path = Path(self.temp_dir.name) / "legacy.db"
        connection = sqlite3.connect(legacy_path)
        try:
            connection.executescript(
                """
                CREATE TABLE documents (
                    id TEXT PRIMARY KEY, filename TEXT NOT NULL, file_size INTEGER NOT NULL,
                    page_count INTEGER NOT NULL, total_chars INTEGER NOT NULL,
                    status TEXT NOT NULL, uploaded_at TEXT NOT NULL
                );
                CREATE TABLE chunks (
                    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, chunk_index INTEGER NOT NULL,
                    page_number INTEGER NOT NULL, content TEXT NOT NULL, token_count INTEGER NOT NULL,
                    embedding BLOB, created_at TEXT NOT NULL
                );
                CREATE TABLE queries (
                    id TEXT PRIMARY KEY, query_text TEXT NOT NULL, answer TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                INSERT INTO documents VALUES ('legacy', 'legacy.pdf', 10, 1, 5, 'uploaded', 'now');
                """
            )
        finally:
            connection.close()

        with patch.object(main, "DATABASE_PATH", legacy_path):
            main.initialize_database()
            with main.connect_database() as connection:
                document = connection.execute(
                    "SELECT updated_at FROM documents WHERE id = 'legacy'"
                ).fetchone()
                tables = {
                    row["name"]
                    for row in connection.execute(
                        "SELECT name FROM sqlite_master WHERE type = 'table'"
                    )
                }

        self.assertEqual(document["updated_at"], "now")
        self.assertTrue(
            {"citations", "retrieval_evaluations", "hard_negatives"}.issubset(tables)
        )

    def test_search_requires_a_built_index(self):
        response = self.client.post("/api/search", json={"query": "revenue"})

        self.assertEqual(response.status_code, 409)
        self.assertIn("index is not ready", response.json()["detail"])

    def test_ssc_score_search_cites_resume_instead_of_score_only_passages(self):
        for filename, text in [
            ("resume.pdf", "Narayana School SSC | CGPA: 10 / 10."),
            ("exam.pdf", "Score Performance domain results. Total exam score."),
        ]:
            response = self.client.post(
                "/api/documents",
                json={
                    "filename": filename,
                    "file_size": len(text),
                    "page_count": 1,
                    "total_chars": len(text),
                    "pages": [{"page_number": 1, "text": text}],
                },
            )
            self.assertEqual(response.status_code, 200)

        self.assertEqual(self.client.post("/api/index/build").status_code, 200)

        result = self.client.post("/api/search", json={"query": "ssc score"})

        self.assertEqual(result.status_code, 200)
        self.assertIn("10 / 10", result.json()["answer"])
        self.assertEqual(
            [citation["filename"] for citation in result.json()["citations"]],
            ["resume.pdf"],
        )

    def test_candidate_score_search_puts_exact_score_passage_first(self):
        for filename, text in [
            ("exam.pdf", "Candidate Score: 786. Pass/Fail: PASS."),
            ("breakdown.pdf", "Candidate demonstrates performance based on the total exam score."),
        ]:
            response = self.client.post(
                "/api/documents",
                json={
                    "filename": filename,
                    "file_size": len(text),
                    "page_count": 1,
                    "total_chars": len(text),
                    "pages": [{"page_number": 1, "text": text}],
                },
            )
            self.assertEqual(response.status_code, 200)

        self.assertEqual(self.client.post("/api/index/build").status_code, 200)

        result = self.client.post("/api/search", json={"query": "candidate score"})

        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["citations"][0]["filename"], "exam.pdf")
        self.assertIn("Candidate Score: 786", result.json()["answer"])

    def test_upload_index_search_and_delete(self):
        uploaded = self.client.post(
            "/api/documents",
            json={
                "filename": "research.pdf",
                "file_size": 100,
                "page_count": 1,
                "total_chars": 86,
                "pages": [
                    {
                        "page_number": 3,
                        "text": "Revenue rose 12 percent. Operating costs were stable.",
                    }
                ],
            },
        )
        self.assertEqual(uploaded.status_code, 200)
        self.assertEqual(uploaded.json()["status"], "uploaded")

        indexed = self.client.post("/api/index/build")
        self.assertEqual(indexed.status_code, 200)
        self.assertEqual(indexed.json()["chunks"], 1)
        self.assertEqual(self.client.get("/api/documents").json()[0]["status"], "indexed")
        stored_chunk = self.client.get("/api/chunks").json()[0]
        self.assertEqual(stored_chunk["embedding_model"], main.EMBEDDING_MODEL_NAME)
        self.assertIsNotNone(stored_chunk["char_start"])
        self.assertIsNotNone(stored_chunk["char_end"])

        result = self.client.post("/api/search", json={"query": "revenue growth"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["answer"], "Revenue rose 12 percent. [1]")
        self.assertEqual(result.json()["citations"][0]["filename"], "research.pdf")
        self.assertEqual(result.json()["citations"][0]["page_number"], 3)
        self.assertEqual(
            result.json()["retrieved"][0]["chunk"]["content"],
            "Revenue rose 12 percent.",
        )
        query_id = result.json()["queryRecord"]["id"]
        with main.connect_database() as connection:
            query_row = connection.execute(
                "SELECT retrieval_method, top_k, model_name, status, latency_ms FROM queries WHERE id = ?",
                (query_id,),
            ).fetchone()
            citation_row = connection.execute(
                "SELECT citation_number, support_status FROM citations WHERE query_id = ?",
                (query_id,),
            ).fetchone()
        self.assertEqual(query_row["retrieval_method"], "hybrid")
        self.assertEqual(query_row["top_k"], 4)
        self.assertEqual(query_row["model_name"], main.GENERATION_MODEL_NAME)
        self.assertEqual(query_row["status"], "success")
        self.assertGreaterEqual(query_row["latency_ms"], 0)
        self.assertEqual(citation_row["citation_number"], 1)
        self.assertIn(citation_row["support_status"], {"supported", "weak"})

        deleted = self.client.delete(f"/api/documents/{uploaded.json()['id']}")
        self.assertEqual(deleted.status_code, 200)
        self.assertEqual(self.client.get("/api/documents").json(), [])

    def test_abstention_hides_weakly_matched_context(self):
        self.client.post(
            "/api/documents",
            json={
                "filename": "context.pdf",
                "file_size": 20,
                "page_count": 1,
                "total_chars": 35,
                "pages": [{"page_number": 1, "text": "The report covers quarterly revenue."}],
            },
        )
        self.client.post("/api/index/build")

        result = self.client.post("/api/search", json={"query": "unanswerable"})

        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["answer"], main.ABSTENTION)
        self.assertEqual(result.json()["citations"], [])
        self.assertEqual(result.json()["retrieved"], [])

    def test_tokenize_removes_stop_words_and_punctuation(self):
        tokens = main.tokenize("What is the revenue? Revenue rose by 12%!")

        self.assertEqual(tokens, ["revenue", "revenue", "rose"])

    def test_chunking_handles_multiple_pages_and_empty_page(self):
        pages = [
            main.PageInput(page_number=1, text="First page text"),
            main.PageInput(page_number=2, text=" "),
            main.PageInput(page_number=3, text="Third page text"),
        ]

        chunks = main.chunk_pages(pages, "multi-page")

        self.assertEqual([chunk["page_number"] for chunk in chunks], [1, 3])
        self.assertEqual(chunks[0]["chunk_index"], 0)
        self.assertEqual(chunks[1]["chunk_index"], 1)

    def test_chunking_trims_overlong_word_sequence(self):
        chunks = main.chunk_pages(
            [main.PageInput(page_number=1, text=" ".join(["term"] * 121))],
            "one-page",
        )

        self.assertEqual(len(chunks), 2)
        self.assertEqual(chunks[0]["token_count"], 120)
        self.assertEqual(chunks[1]["token_count"], 121 - 95)

    def test_supporting_snippet_handles_no_matching_terms(self):
        snippet = main.supporting_snippet(
            "quantum trading",
            "This passage discusses seasonal weather.",
            limit=30,
        )

        self.assertTrue(snippet)
        self.assertLessEqual(len(snippet), 33)

    def test_supporting_snippet_can_center_multiple_query_terms(self):
        passage = "Opening text. Operating profit margin was 18.5 percent. Closing text."

        snippet = main.supporting_snippet("operating profit margin", passage, limit=40)

        self.assertIn("Operating profit margin", snippet)
        self.assertIn("18.5", snippet)

    def test_numeric_extractor_handles_percent(self):
        value = main.extract_exact_phrase_numeric_value(
            "growth margin",
            "Growth Margin: 18.5%.",
        )

        self.assertIn("18.5%", value)

    def test_numeric_extractor_handles_decimal_number(self):
        value = main.extract_exact_phrase_numeric_value(
            "revenue",
            "Revenue: 12.75 crore.",
        )

        self.assertIn("12.75", value)

    def test_numeric_extractor_rejects_unrelated_number(self):
        value = main.extract_exact_phrase_numeric_value(
            "profit",
            "The report was dated 2026 and discussed revenue.",
        )

        self.assertIsNone(value)

    def test_answer_grounding_rejects_hallucinated_number(self):
        answer = "The profit was 900 crores."
        evidence = "The company recorded profit of 90 crores."

        self.assertFalse(main.answer_is_grounded(answer, evidence))

    def test_answer_grounding_accepts_evidence_terms(self):
        answer = "Operating profit increased this quarter."
        evidence = "Operating profit increased in the second quarter."

        self.assertTrue(main.answer_is_grounded(answer, evidence))

    def test_empty_health_response_reports_zero_rows(self):
        response = self.client.get("/api/health")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "ok")
        self.assertEqual(response.json()["documents"], 0)
        self.assertEqual(response.json()["chunks"], 0)
        self.assertFalse(response.json()["index_built"])

    def test_backend_root_page_is_available(self):
        response = self.client.get("/")

        self.assertEqual(response.status_code, 200)
        self.assertIn("Local PyTorch RAG backend", response.text)

    def test_blank_document_text_is_rejected(self):
        response = self.client.post(
            "/api/documents",
            json={
                "filename": "blank.pdf",
                "file_size": 0,
                "page_count": 1,
                "total_chars": 0,
                "pages": [{"page_number": 1, "text": "   "}],
            },
        )

        self.assertEqual(response.status_code, 422)
        self.assertIn("No readable text", response.json()["detail"])

    def test_delete_unknown_document_returns_404(self):
        response = self.client.delete("/api/documents/not-present")

        self.assertEqual(response.status_code, 404)
        self.assertIn("not found", response.json()["detail"].lower())

    def test_build_index_without_documents_returns_400(self):
        response = self.client.post("/api/index/build")

        self.assertEqual(response.status_code, 400)
        self.assertIn("Upload a document", response.json()["detail"])

    def test_search_rejects_empty_query(self):
        response = self.client.post("/api/search", json={"query": "   "})

        self.assertEqual(response.status_code, 422)

    def test_search_rejects_top_k_above_limit(self):
        response = self.client.post(
            "/api/search",
            json={"query": "revenue", "top_k": main.MAX_SEARCH_RESULTS + 1},
        )

        self.assertEqual(response.status_code, 422)

    def test_query_history_limit_is_enforced(self):
        response = self.client.get("/api/queries?limit=101")

        self.assertEqual(response.status_code, 422)

    def test_document_metadata_is_persisted(self):
        response = self.client.post(
            "/api/documents",
            json={
                "filename": "metadata.pdf",
                "title": "Quarterly Report",
                "author": "Finance Team",
                "domain": "Finance",
                "file_hash": "hash-123",
                "file_size": 25,
                "page_count": 2,
                "total_chars": 30,
                "pages": [{"page_number": 1, "text": "Quarterly revenue grew."}],
            },
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["title"], "Quarterly Report")
        self.assertEqual(body["author"], "Finance Team")
        self.assertEqual(body["domain"], "Finance")
        self.assertEqual(body["file_hash"], "hash-123")

    def test_document_with_metadata_is_listed(self):
        self.client.post(
            "/api/documents",
            json={
                "filename": "listed.docx",
                "file_size": 12,
                "page_count": 1,
                "total_chars": 18,
                "pages": [{"page_number": 1, "text": "A market report."}],
            },
        )

        documents = self.client.get("/api/documents").json()

        self.assertEqual(len(documents), 1)
        self.assertEqual(documents[0]["filename"], "listed.docx")
        self.assertEqual(documents[0]["status"], "uploaded")

    def test_chunks_endpoint_lists_indexed_chunk_metadata(self):
        self.client.post(
            "/api/documents",
            json={
                "filename": "chunks.pdf",
                "file_size": 20,
                "page_count": 1,
                "total_chars": 21,
                "pages": [{"page_number": 4, "text": "Net income increased steadily."}],
            },
        )

        chunks = self.client.get("/api/chunks").json()

        self.assertEqual(len(chunks), 1)
        self.assertEqual(chunks[0]["page_number"], 4)
        self.assertEqual(chunks[0]["content"], "Net income increased steadily.")

    def test_page_limit_keeps_only_two_chunks_per_page(self):
        connection = sqlite3.connect(":memory:")
        connection.row_factory = sqlite3.Row
        self.addCleanup(connection.close)
        connection.execute(
            """
            CREATE TABLE chunks (
                id TEXT, document_id TEXT, chunk_index INTEGER, page_number INTEGER,
                content TEXT, embedding BLOB
            )
            """
        )
        embedding = np.array([1.0], dtype=np.float32).tobytes()
        connection.executemany(
            "INSERT INTO chunks VALUES (?, 'doc', ?, 1, ?, ?)",
            [
                ("a", 0, "Revenue was 10.", embedding),
                ("b", 1, "Revenue was 20.", embedding),
                ("c", 2, "Revenue was 30.", embedding),
            ],
        )
        rows = connection.execute("SELECT * FROM chunks").fetchall()

        results = main.retrieve_chunks(
            "revenue",
            rows,
            np.array([1.0], dtype=np.float32),
            5,
        )

        self.assertLessEqual(len(results), 2)


if __name__ == "__main__":
    unittest.main()
