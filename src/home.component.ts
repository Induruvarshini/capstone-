import { Component, inject } from '@angular/core';
import { PipelineState } from './pipeline-state';
import { fetchBackendHealth, fetchChunks, fetchDocuments } from './data.service';

@Component({
  selector: 'app-home',
  template: `
    <div class="home">
      <section class="hero">
        <div class="hero-badge">
          <span class="badge-dot"></span>
          Retrieval-Augmented Generation Pipeline
        </div>
        <h1 class="hero-title">Ask your PDFs anything.</h1>
        <p class="hero-subtitle">
          Upload documents, build a search index, and get answers with citations.
          Your documents stay on this computer while a separate PyTorch backend builds the search index and answers questions.
        </p>
        <div class="hero-actions">
          <button class="btn btn-primary" (click)="state.goTo('upload')">
            Get Started
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M5 12h14M12 5l7 7-7 7"/>
            </svg>
          </button>
          <button class="btn btn-ghost" (click)="state.goTo('search')">
            Try a Search
          </button>
        </div>
      </section>

      <section class="pipeline-overview">
        <h2 class="section-title">How it works</h2>
        <div class="pipeline-cards">
          @for (step of overview; track step.id) {
            <div class="pipeline-card" (click)="state.goTo(step.id)">
              <div class="card-icon" [style.--accent]="step.color">
                <span [innerHTML]="step.svg"></span>
              </div>
              <div class="card-step">Step {{ step.num }}</div>
              <h3 class="card-title">{{ step.title }}</h3>
              <p class="card-desc">{{ step.desc }}</p>
            </div>
          }
        </div>
      </section>

      <section class="stats-bar">
        <div class="stat">
          <div class="stat-value">{{ state.documentCount() }}</div>
          <div class="stat-label">Documents</div>
        </div>
        <div class="stat-divider"></div>
        <div class="stat">
          <div class="stat-value">{{ state.chunkCount() }}</div>
          <div class="stat-label">Text Chunks</div>
        </div>
        <div class="stat-divider"></div>
        <div class="stat">
          <div class="stat-value">{{ state.indexBuilt() ? 'Ready' : 'Not built' }}</div>
          <div class="stat-label">Index Status</div>
        </div>
      </section>
    </div>
  `,
  styles: [`
    .home { max-width: 960px; margin: 0 auto; padding: 0 24px 60px; }
    .hero { text-align: center; padding: 80px 0 60px; }
    .hero-badge {
      display: inline-flex; align-items: center; gap: 8px;
      background: var(--surface-2); border: 1px solid var(--border);
      padding: 8px 16px; border-radius: var(--radius-full);
      font-size: 13px; font-weight: 500; color: var(--text-secondary);
      margin-bottom: 28px; box-shadow: var(--shadow-sm);
    }
    .badge-dot {
      width: 8px; height: 8px; border-radius: 50%;
      background: var(--success-gradient); animation: pulse 2s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.5; transform: scale(0.8); }
    }
    .hero-title {
      font-size: clamp(36px, 6vw, 56px); font-weight: 800;
      letter-spacing: -0.03em; line-height: 1.1;
      color: var(--text-primary); margin: 0 0 20px;
    }
    .hero-subtitle {
      font-size: 18px; line-height: 1.6; color: var(--text-secondary);
      max-width: 580px; margin: 0 auto 36px;
    }
    .hero-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
    .btn {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 14px 28px; border-radius: var(--radius-md); font-size: 15px;
      font-weight: 600; cursor: pointer; border: none; transition: all var(--transition-normal);
    }
    .btn-primary { 
      background: var(--primary-gradient); color: white; 
      box-shadow: var(--shadow-md);
    }
    .btn-primary:hover { 
      transform: translateY(-2px); box-shadow: var(--shadow-lg), var(--shadow-glow);
    }
    .btn-ghost { 
      background: transparent; color: var(--text-primary); 
      border: 1px solid var(--border); 
    }
    .btn-ghost:hover { 
      background: var(--surface-2); border-color: var(--primary); 
      color: var(--primary);
    }
    .section-title {
      font-size: 24px; font-weight: 700; letter-spacing: -0.02em;
      color: var(--text-primary); margin: 0 0 32px; text-align: center;
    }
    .pipeline-cards {
      display: grid; grid-template-columns: repeat(5, 1fr); gap: 16px;
    }
    @media (max-width: 900px) { .pipeline-cards { grid-template-columns: repeat(2, 1fr); } }
    @media (max-width: 560px) { .pipeline-cards { grid-template-columns: 1fr; } }
    .pipeline-card {
      background: var(--surface-1); border: 1px solid var(--border);
      border-radius: var(--radius-lg); padding: 28px 20px; cursor: pointer;
      transition: all var(--transition-normal); position: relative; overflow: hidden;
      box-shadow: var(--shadow-sm);
    }
    .pipeline-card::before {
      content: ''; position: absolute; top: 0; left: 0; right: 0; height: 3px;
      background: var(--accent, var(--primary)); opacity: 0; transition: opacity var(--transition-normal);
    }
    .pipeline-card:hover { 
      border-color: var(--primary); 
      transform: translateY(-4px); 
      box-shadow: var(--shadow-lg);
    }
    .pipeline-card:hover::before { opacity: 1; }
    .card-icon {
      width: 48px; height: 48px; border-radius: var(--radius-md);
      background: color-mix(in srgb, var(--accent) 12%, transparent);
      display: flex; align-items: center; justify-content: center;
      margin-bottom: 16px; color: var(--accent); transition: transform var(--transition-normal);
    }
    .pipeline-card:hover .card-icon { transform: scale(1.1); }
    .card-step { font-size: 12px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .card-title { font-size: 16px; font-weight: 700; color: var(--text-primary); margin: 6px 0 8px; }
    .card-desc { font-size: 13px; line-height: 1.5; color: var(--text-secondary); margin: 0; }
    .stats-bar {
      display: flex; align-items: center; justify-content: center; gap: 0;
      background: var(--surface-1); border: 1px solid var(--border);
      border-radius: var(--radius-xl); padding: 32px; margin-top: 48px;
      box-shadow: var(--shadow-md);
    }
    .stat { text-align: center; padding: 0 40px; }
    .stat-value { 
      font-size: 36px; font-weight: 800; 
      background: var(--primary-gradient); -webkit-background-clip: text; -webkit-text-fill-color: transparent;
      letter-spacing: -0.02em; 
    }
    .stat-label { font-size: 13px; color: var(--text-muted); margin-top: 4px; font-weight: 500; }
    .stat-divider { width: 1px; height: 48px; background: var(--border); }
    @media (max-width: 600px) {
      .stats-bar { flex-direction: column; gap: 16px; }
      .stat-divider { width: 100%; height: 1px; }
      .stat { padding: 0; }
    }
  `],
})
export class Home {
  state = inject(PipelineState);

  overview = [
    { id: 'upload' as const, num: 1, title: 'Upload Documents', desc: 'Drag and drop PDF or Word files. Text is extracted automatically.', color: '#6366f1', svg: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>` },
    { id: 'index' as const, num: 2, title: 'Build Search Index', desc: 'Creates a local semantic search index with the PyTorch embedding model.', color: '#10b981', svg: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>` },
    { id: 'search' as const, num: 3, title: 'Search Documents', desc: 'Find relevant passages from your files and inspect their source pages.', color: '#f59e0b', svg: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>` },
    { id: 'retrieved' as const, num: 4, title: 'Citation Verification', desc: 'Citation sufficiency verification ensures high-quality evidence.', color: '#8b5cf6', svg: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4L12 14.01l-3-3"/></svg>` },
    { id: 'answer' as const, num: 5, title: 'Answer + Citations', desc: 'Get synthesized answers with document names and page citations.', color: '#ef4444', svg: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>` },
  ];

  constructor() {
    void this.loadLocalSummary();
  }

  private async loadLocalSummary(): Promise<void> {
    try {
      const [documents, chunks, health] = await Promise.all([
        fetchDocuments(),
        fetchChunks(),
        fetchBackendHealth(),
      ]);
      this.state.documentCount.set(documents.length);
      this.state.chunkCount.set(chunks.length);
      this.state.indexBuilt.set(health.index_built);
    } catch {
      // The upload and index screens display the detailed storage errors.
    }
  }
}
