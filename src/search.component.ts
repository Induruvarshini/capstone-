import { Component, inject, signal } from '@angular/core';
import { PipelineState } from './pipeline-state';
import { searchQuery, fetchBackendHealth, fetchQueryHistory } from './data.service';
import type { QueryRecord } from './models';

@Component({
  selector: 'app-search',
  template: `
    <div class="search-page">
      <div class="page-header">
        <h1 class="page-title">Search Query</h1>
        <p class="page-desc">Ask a focused question. The local RAG model returns a concise, cited answer grounded in your documents.</p>
      </div>

      @if (!state.indexBuilt()) {
        <div class="warning-banner">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>
          <div>
            @if (state.documentCount() === 0) {
              <div class="warning-title">No documents to search</div>
              <div class="warning-desc">Upload your documents to this local backend first. Previous Supabase documents are not imported automatically.</div>
              <button class="link-btn" (click)="state.goTo('upload')">Go to Upload</button>
            } @else {
              <div class="warning-title">Search index not built</div>
              <div class="warning-desc">Build the PyTorch search index before searching.</div>
              <button class="link-btn" (click)="state.goTo('index')">Go to Build Index</button>
            }
          </div>
        </div>
      }

      @if (error()) {
        <div class="error-banner">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          {{ error() }}
        </div>
      }

      <div class="search-box">
        <div class="search-input-row">
          <svg class="search-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
          <input
            type="text"
            class="search-input"
            placeholder="Ask a question about your documents..."
            [value]="query()"
            (input)="onInput($event)"
            (keydown.enter)="onSearch()"
            [disabled]="searching()"
          />
          <button class="btn btn-primary" [disabled]="searching() || !query().trim() || !state.indexBuilt()" (click)="onSearch()">
            @if (searching()) {
              <div class="btn-spinner"></div>
            } @else {
              Search
            }
          </button>
        </div>
        <div class="suggestions">
          @for (s of suggestions; track s) {
            <button class="suggestion-chip" (click)="query.set(s); onSearch()">{{ s }}</button>
          }
        </div>
      </div>

      @if (history().length > 0) {
        <div class="history-section">
          <h2 class="section-title">Recent Searches</h2>
          <div class="history-list">
            @for (h of history(); track h.id) {
              <div class="history-item" (click)="query.set(h.query_text); onSearch()">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
                <span class="history-text">{{ h.query_text }}</span>
                <span class="history-time">{{ formatTime(h.created_at) }}</span>
              </div>
            }
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .search-page { max-width: 720px; margin: 0 auto; padding: 0 24px 60px; }
    .page-header { margin-bottom: 32px; }
    .page-title { font-size: 32px; font-weight: 800; letter-spacing: -0.02em; color: var(--text-primary); margin: 0 0 8px; }
    .page-desc { font-size: 16px; color: var(--text-secondary); margin: 0; line-height: 1.6; }
    .warning-banner { 
      display: flex; align-items: flex-start; gap: 14px; 
      background: color-mix(in srgb, var(--warning) 10%, transparent); 
      border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent); 
      color: var(--warning); border-radius: var(--radius-md); padding: 18px 20px; margin-bottom: 16px;
      box-shadow: var(--shadow-sm);
    }
    .warning-title { font-weight: 700; font-size: 15px; }
    .warning-desc { font-size: 13px; opacity: 0.8; margin-top: 2px; }
    .link-btn { background: none; border: none; color: var(--warning); font-weight: 600; font-size: 13px; cursor: pointer; text-decoration: underline; margin-top: 6px; padding: 0; }
    .error-banner { 
      display: flex; align-items: center; gap: 10px; 
      background: color-mix(in srgb, var(--error) 10%, transparent); 
      border: 1px solid color-mix(in srgb, var(--error) 30%, transparent); 
      color: var(--error); border-radius: var(--radius-md); padding: 14px 18px; margin-bottom: 16px; font-size: 14px;
      box-shadow: var(--shadow-sm);
    }
    .search-box { 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-xl); padding: 24px; box-shadow: var(--shadow-md);
    }
    .search-input-row { 
      display: flex; align-items: center; gap: 10px; 
      background: var(--surface-2); border: 1px solid var(--border); 
      border-radius: var(--radius-md); padding: 4px 4px 4px 16px; 
      transition: all var(--transition-normal);
    }
    .search-input-row:focus-within { 
      border-color: var(--primary); 
      box-shadow: 0 0 0 3px rgba(99, 102, 241, 0.1);
    }
    .search-icon { color: var(--text-muted); flex-shrink: 0; transition: color var(--transition-fast); }
    .search-input-row:focus-within .search-icon { color: var(--primary); }
    .search-input { flex: 1; border: none; background: transparent; font-size: 15px; padding: 12px 0; outline: none; color: var(--text-primary); }
    .search-input::placeholder { color: var(--text-muted); }
    .btn { 
      display: inline-flex; align-items: center; gap: 6px; padding: 12px 20px; 
      border-radius: var(--radius-md); font-size: 14px; font-weight: 600; 
      cursor: pointer; border: none; transition: all var(--transition-normal); white-space: nowrap;
    }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .btn-primary { 
      background: var(--primary-gradient); color: white; 
      box-shadow: var(--shadow-sm);
    }
    .btn-primary:hover:not(:disabled) { 
      transform: translateY(-1px); box-shadow: var(--shadow-md), var(--shadow-glow);
    }
    .btn-primary:active { transform: translateY(0); }
    .btn-spinner { width: 16px; height: 16px; border: 2px solid rgba(255,255,255,0.3); border-top-color: white; border-radius: 50%; animation: spin 0.7s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .suggestions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
    .suggestion-chip { 
      background: var(--surface-2); border: 1px solid var(--border); 
      border-radius: var(--radius-full); padding: 8px 16px; font-size: 13px; 
      color: var(--text-secondary); cursor: pointer; transition: all var(--transition-fast);
    }
    .suggestion-chip:hover { 
      border-color: var(--primary); color: var(--primary); 
      background: color-mix(in srgb, var(--primary) 10%, var(--surface-2));
      transform: translateY(-1px);
    }
    .history-section { margin-top: 40px; }
    .section-title { font-size: 20px; font-weight: 700; color: var(--text-primary); margin: 0 0 16px; }
    .history-list { display: flex; flex-direction: column; gap: 8px; }
    .history-item { 
      display: flex; align-items: center; gap: 10px; 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-md); padding: 12px 16px; cursor: pointer; 
      transition: all var(--transition-normal);
    }
    .history-item:hover { 
      border-color: var(--primary); 
      transform: translateX(4px);
      box-shadow: var(--shadow-sm);
    }
    .history-item svg { color: var(--text-muted); flex-shrink: 0; transition: color var(--transition-fast); }
    .history-item:hover svg { color: var(--primary); }
    .history-text { flex: 1; font-size: 14px; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .history-time { font-size: 12px; color: var(--text-muted); flex-shrink: 0; }
  `],
})
export class Search {
  state = inject(PipelineState);

  query = signal('');
  searching = signal(false);
  error = signal('');
  history = signal<QueryRecord[]>([]);

  suggestions = [
    'What is the main topic?',
    'Summarize the key points',
    'What are the conclusions?',
  ];

  constructor() {
    this.loadHistory();
    void this.loadIndexStatus();
  }

  private async loadIndexStatus(): Promise<void> {
    try {
      const health = await fetchBackendHealth();
      this.state.indexBuilt.set(health.index_built);
      this.state.documentCount.set(health.documents);
      this.state.chunkCount.set(health.chunks);
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Could not connect to the RAG backend.');
    }
  }

  async loadHistory() {
    try {
      const h = await fetchQueryHistory();
      this.history.set(h);
    } catch {
      // ignore
    }
  }

  onInput(e: Event) {
    this.query.set((e.target as HTMLInputElement).value);
  }

  async onSearch() {
    const q = this.query().trim();
    if (!q || this.searching()) return;
    if (!this.state.indexBuilt()) {
      this.error.set(this.state.documentCount() === 0
        ? 'Upload documents before searching.'
        : 'Build the search index before searching.');
      return;
    }
    this.searching.set(true);
    this.error.set('');
    try {
      const result = await searchQuery(q);
      this.state.lastQuery.set(q);
      this.state.lastAnswer.set(result.answer);
      this.state.lastCitations.set(result.citations);
      this.state.lastRetrieved.set(result.retrieved);
      await this.loadHistory();
      this.state.goTo('answer');
    } catch (e: any) {
      this.error.set(e instanceof Error ? e.message : 'Search failed. Please try again.');
    } finally {
      this.searching.set(false);
    }
  }

  formatTime(iso: string): string {
    const d = new Date(iso);
    const now = new Date();
    const diff = (now.getTime() - d.getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return d.toLocaleDateString();
  }
}
