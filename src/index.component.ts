import { Component, inject, signal } from '@angular/core';
import { PipelineState } from './pipeline-state';
import { buildSearchIndex, fetchBackendHealth, fetchDocuments, fetchChunks } from './data.service';
import type { DocumentRecord, ChunkRecord } from './models';

@Component({
  selector: 'app-index',
  template: `
    <div class="index-page">
      <div class="page-header">
        <h1 class="page-title">Build Index</h1>
        <p class="page-desc">Build a local semantic index with the PyTorch embedding model. The model downloads the first time you build the index.</p>
      </div>

      @if (error()) {
        <div class="error-banner">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          {{ error() }}
        </div>
      }

      <div class="index-status-card">
        <div class="status-grid">
          <div class="status-item">
            <div class="status-value">{{ documents().length }}</div>
            <div class="status-label">Documents</div>
          </div>
          <div class="status-item">
            <div class="status-value">{{ chunks().length }}</div>
            <div class="status-label">Chunks</div>
          </div>
          <div class="status-item">
            <div class="status-value">{{ state.indexBuilt() ? 'Ready' : 'Not built' }}</div>
            <div class="status-label">Index Status</div>
          </div>
        </div>

        <button class="btn btn-primary build-btn" [disabled]="building()" (click)="onBuild()">
          @if (building()) {
            <div class="btn-spinner"></div>
            Building...
          } @else {
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
            {{ state.indexBuilt() ? 'Rebuild Index' : 'Build Index' }}
          }
        </button>
      </div>

      @if (state.indexBuilt() && !building()) {
        <div class="success-banner">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4 12 14.01l-3-3"/></svg>
          <div>
            <div class="success-title">Index built successfully</div>
            <div class="success-desc">{{ chunks().length }} chunks indexed across {{ documents().length }} documents. Ready for search.</div>
          </div>
        </div>
      }

      @if (chunks().length > 0) {
        <div class="chunks-section">
          <h2 class="section-title">Chunk Preview</h2>
          <div class="chunk-list">
            @for (chunk of chunks().slice(0, 8); track chunk.id) {
              <div class="chunk-card">
                <div class="chunk-header">
                  <span class="chunk-badge">Chunk {{ chunk.chunk_index }}</span>
                  <span class="chunk-page">Page {{ chunk.page_number }}</span>
                  <span class="chunk-tokens">{{ chunk.token_count }} tokens</span>
                </div>
                <p class="chunk-content">{{ chunk.content.slice(0, 200) }}{{ chunk.content.length > 200 ? '...' : '' }}</p>
              </div>
            }
          </div>
          @if (chunks().length > 8) {
            <p class="more-chunks">+ {{ chunks().length - 8 }} more chunks</p>
          }
        </div>
      }

      @if (state.indexBuilt()) {
        <div class="page-footer">
          <button class="btn btn-primary" (click)="state.goTo('search')">
            Continue to Search
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
          </button>
        </div>
      }
    </div>
  `,
  styles: [`
    .index-page { max-width: 720px; margin: 0 auto; padding: 0 24px 60px; }
    .page-header { margin-bottom: 32px; }
    .page-title { font-size: 32px; font-weight: 800; letter-spacing: -0.02em; color: var(--text-primary); margin: 0 0 8px; }
    .page-desc { font-size: 16px; color: var(--text-secondary); margin: 0; line-height: 1.6; }
    .error-banner { 
      display: flex; align-items: center; gap: 10px; 
      background: color-mix(in srgb, var(--error) 10%, transparent); 
      border: 1px solid color-mix(in srgb, var(--error) 30%, transparent); 
      color: var(--error); border-radius: var(--radius-md); padding: 14px 18px; margin-bottom: 16px; font-size: 14px;
      box-shadow: var(--shadow-sm);
    }
    .index-status-card { 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-xl); padding: 32px; box-shadow: var(--shadow-md);
    }
    .status-grid { display: flex; justify-content: space-around; margin-bottom: 28px; }
    .status-item { text-align: center; }
    .status-value { 
      font-size: 42px; font-weight: 800; 
      background: var(--primary-gradient); -webkit-background-clip: text; -webkit-text-fill-color: transparent;
      letter-spacing: -0.02em; 
    }
    .status-label { font-size: 13px; color: var(--text-muted); margin-top: 4px; font-weight: 500; }
    .build-btn { width: 100%; justify-content: center; }
    .btn { 
      display: inline-flex; align-items: center; gap: 8px; padding: 14px 24px; 
      border-radius: var(--radius-md); font-size: 15px; font-weight: 600; 
      cursor: pointer; border: none; transition: all var(--transition-normal);
    }
    .btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn-primary { 
      background: var(--primary-gradient); color: white; 
      box-shadow: var(--shadow-md);
    }
    .btn-primary:hover:not(:disabled) { 
      transform: translateY(-2px); box-shadow: var(--shadow-lg), var(--shadow-glow);
    }
    .btn-primary:active { transform: translateY(0); }
    .btn-spinner { width: 18px; height: 18px; border: 2px solid rgba(255,255,255,0.3); border-top-color: white; border-radius: 50%; animation: spin 0.7s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .success-banner { 
      display: flex; align-items: flex-start; gap: 14px; 
      background: color-mix(in srgb, var(--success) 10%, transparent); 
      border: 1px solid color-mix(in srgb, var(--success) 30%, transparent); 
      color: var(--success); border-radius: var(--radius-md); padding: 18px 20px; margin-top: 16px;
      box-shadow: var(--shadow-sm);
    }
    .success-title { font-weight: 700; font-size: 15px; }
    .success-desc { font-size: 13px; opacity: 0.8; margin-top: 2px; }
    .chunks-section { margin-top: 40px; }
    .section-title { font-size: 20px; font-weight: 700; color: var(--text-primary); margin: 0 0 16px; }
    .chunk-list { display: flex; flex-direction: column; gap: 12px; }
    .chunk-card { 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-md); padding: 16px; transition: all var(--transition-normal);
      box-shadow: var(--shadow-sm);
    }
    .chunk-card:hover { 
      border-color: var(--primary); 
      box-shadow: var(--shadow-md);
      transform: translateX(4px);
    }
    .chunk-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
    .chunk-badge { 
      background: var(--primary-gradient); color: white; 
      padding: 4px 12px; border-radius: var(--radius-full); font-size: 11px; font-weight: 600; 
    }
    .chunk-page { color: var(--text-muted); font-size: 12px; }
    .chunk-tokens { color: var(--text-muted); font-size: 12px; margin-left: auto; }
    .chunk-content { font-size: 13px; line-height: 1.6; color: var(--text-secondary); margin: 0; }
    .more-chunks { text-align: center; color: var(--text-muted); font-size: 13px; margin-top: 12px; }
    .page-footer { display: flex; justify-content: flex-end; margin-top: 32px; }
  `],
})
export class IndexPage {
  state = inject(PipelineState);

  building = signal(false);
  error = signal('');
  documents = signal<DocumentRecord[]>([]);
  chunks = signal<ChunkRecord[]>([]);

  constructor() {
    this.loadData();
  }

  async loadData() {
    try {
      const [docs, chunks, health] = await Promise.all([
        fetchDocuments(),
        fetchChunks(),
        fetchBackendHealth(),
      ]);
      this.documents.set(docs);
      this.chunks.set(chunks);
      this.state.documentCount.set(docs.length);
      this.state.chunkCount.set(chunks.length);
      this.state.indexBuilt.set(health.index_built);
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  async onBuild() {
    this.building.set(true);
    this.error.set('');
    try {
      const result = await buildSearchIndex();
      this.state.documentCount.set(result.documents);
      this.state.chunkCount.set(result.chunks);
      this.state.indexBuilt.set(true);
      await this.loadData();
    } catch (e: any) {
      this.error.set(e.message);
    } finally {
      this.building.set(false);
    }
  }
}
