import { Component, inject } from '@angular/core';
import { PipelineState } from './pipeline-state';

@Component({
  selector: 'app-retrieved',
  template: `
    <div class="retrieved-page">
      <div class="page-header">
        <h1 class="page-title">Retrieved Documents</h1>
        <p class="page-desc">The most relevant text passages ranked by your search query, with source pages for verification.</p>
      </div>

      <div class="query-banner">
        <span class="query-label">Query:</span>
        <span class="query-text">{{ state.lastQuery() }}</span>
      </div>

      @if (state.lastRetrieved().length === 0) {
        <div class="empty-state">
          <p>No matching passages were found in your indexed documents. Upload a document containing the answer or try different search terms.</p>
          <button class="btn btn-ghost" (click)="state.goTo('search')">Go to Search</button>
          <button class="btn btn-primary" (click)="state.goTo('index')">Check Index</button>
        </div>
      } @else {
        <div class="results-list">
          @for (item of state.lastRetrieved(); track $index) {
            <div class="result-card">
              <div class="result-header">
                <span class="rank-badge" [style.--rank]="item.rank">#{{ item.rank }}</span>
                <div class="result-meta">
                  <span class="result-filename">{{ item.document?.filename || item.chunk?.document_id?.slice(0, 8) }}</span>
                  <span class="result-page">Page {{ item.chunk?.page_number }}</span>
                </div>
                <div class="score-bar">
                  <div class="score-fill" [style.width.%]="getScorePercent(item.score)"></div>
                </div>
                <span class="score-value">{{ (item.score * 100).toFixed(1) }}%</span>
              </div>
              <p class="result-content">{{ item.chunk?.content }}</p>
            </div>
          }
        </div>

        <div class="page-footer">
          <button class="btn btn-ghost" (click)="state.goTo('search')">Back to Search</button>
          <button class="btn btn-primary" (click)="state.goTo('answer')">
            View Answer + Citations
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
          </button>
        </div>
      }
    </div>
  `,
  styles: [`
    .retrieved-page { max-width: 800px; margin: 0 auto; padding: 0 24px 60px; }
    .page-header { margin-bottom: 32px; }
    .page-title { font-size: 32px; font-weight: 800; letter-spacing: -0.02em; color: var(--text-primary); margin: 0 0 8px; }
    .page-desc { font-size: 16px; color: var(--text-secondary); margin: 0; line-height: 1.6; }
    .query-banner { 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-md); padding: 16px 20px; margin-bottom: 24px; 
      display: flex; align-items: center; gap: 10px; box-shadow: var(--shadow-sm);
    }
    .query-label { font-size: 13px; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .query-text { font-size: 15px; color: var(--text-primary); font-weight: 500; }
    .empty-state { 
      text-align: center; padding: 48px; color: var(--text-muted); font-size: 14px; 
      background: var(--surface-1); border: 1px dashed var(--border); 
      border-radius: var(--radius-lg); box-shadow: var(--shadow-sm);
    }
    .empty-state p { margin: 0 0 16px; }
    .results-list { display: flex; flex-direction: column; gap: 12px; }
    .result-card { 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-lg); padding: 20px; 
      transition: all var(--transition-normal); box-shadow: var(--shadow-sm);
    }
    .result-card:hover { 
      border-color: var(--primary); 
      box-shadow: var(--shadow-md);
      transform: translateX(4px);
    }
    .result-header { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
    .rank-badge {
      width: 32px; height: 32px; border-radius: var(--radius-sm); flex-shrink: 0;
      display: flex; align-items: center; justify-content: center;
      font-size: 13px; font-weight: 800; color: white;
      background: var(--primary-gradient);
      box-shadow: var(--shadow-sm);
    }
    .result-meta { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
    .result-filename { font-size: 13px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .result-page { font-size: 11px; color: var(--text-muted); }
    .score-bar { width: 100px; height: 6px; background: var(--surface-2); border-radius: var(--radius-full); overflow: hidden; }
    .score-fill { height: 100%; background: var(--primary-gradient); border-radius: var(--radius-full); transition: width 0.5s; }
    .score-value { 
      font-size: 13px; font-weight: 700; color: var(--primary); 
      min-width: 50px; text-align: right;
      background: color-mix(in srgb, var(--primary) 10%, transparent);
      padding: 4px 8px; border-radius: var(--radius-sm);
    }
    .result-content { font-size: 14px; line-height: 1.6; color: var(--text-secondary); margin: 0; }
    .page-footer { display: flex; justify-content: space-between; margin-top: 32px; gap: 12px; }
    .btn { 
      display: inline-flex; align-items: center; gap: 8px; padding: 12px 24px; 
      border-radius: var(--radius-md); font-size: 14px; font-weight: 600; 
      cursor: pointer; border: none; transition: all var(--transition-normal);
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
  `],
})
export class Retrieved {
  state = inject(PipelineState);

  getScorePercent(score: number): number {
    return Math.min(Math.max(score * 100, 0), 100);
  }
}
