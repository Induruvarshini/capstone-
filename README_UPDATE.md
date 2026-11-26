# Local PyTorch RAG application

This app uses an Angular interface and a separate local FastAPI backend. The backend uses PyTorch models for semantic retrieval and answer generation, and SQLite for local document/query persistence. It does not require Supabase or an OpenAI API key.

## Start on Windows

Install the Python dependencies once:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r backend\requirements.txt
```

The first build/search downloads the embedding model (`BAAI/bge-small-en-v1.5`) and answer model (`google/flan-t5-base`) from Hugging Face. This can take several minutes and needs internet access and disk space. Inference runs locally on CPU by default.

Install JavaScript dependencies and start both the Angular app and Python backend together:

```powershell
npm install
npm start
```

Open the app at <http://localhost:4200/>. Use the **Backend dashboard** link or visit <http://127.0.0.1:8001/> for the separate backend status page. Interactive API documentation is at <http://127.0.0.1:8001/docs>.

The backend dashboard also shows the live SQLite columns, types, descriptions, and row counts for `documents`, `chunks`, `queries`, `citations`, `retrieval_evaluations`, and `hard_negatives`. Evaluation and hard-negative tables remain empty until those workflows add records.

For backend-only development, run `npm run start:backend`. For frontend-only development, run `npm run start:frontend`.

## Use

1. Upload PDF or Word documents.
2. Build the search index. Embeddings and document chunks are saved in `backend\data\rag_pipeline.db`.
3. Ask a specific question. Retrieval prioritizes exact query phrases and nearby values, and short fact lookups use only the strongest passage as answer context. Exact phrase-and-number matches are returned directly from the document with a citation; otherwise the local answer model uses the retrieved evidence. When the evidence is insufficient, it abstains instead of returning a whole passage.

The dashboard and API run only on your computer by default. The downloaded models are cached by Hugging Face outside the project folder. You can override `RAG_DATABASE_PATH`, `RAG_EMBEDDING_MODEL`, `RAG_GENERATION_MODEL`, or `RAG_ALLOWED_ORIGINS` in a root `.env` file.

## Model behavior

RAG is a retrieval-and-generation pipeline rather than a single PyTorch model: BGE finds relevant passages, and FLAN-T5 produces a concise answer from those passages. Citations point to the uploaded filename and page. No model can guarantee a perfect answer; check the cited passages for important financial or research decisions.
