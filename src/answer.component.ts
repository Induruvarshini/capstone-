import { Component, inject } from '@angular/core';
import { PipelineState } from './pipeline-state';

@Component({
  selector: 'app-answer',
  template: `
    <div class="answer-page">
      <div class="page-header">
        <h1 class="page-title">Answer + Citations</h1>
        <p class="page-desc">A synthesized answer from the retrieved passages, with source citations.</p>
      </div>

      <div class="query-banner">
        <span class="query-label">Query:</span>
        <span class="query-text">{{ state.lastQuery() }}</span>
      </div>

      @if (!state.lastAnswer()) {
        <div class="empty-state">
          <p>No answer yet. Run a search to generate an answer.</p>
          <button class="btn btn-ghost" (click)="state.goTo('search')">Go to Search</button>
        </div>
      } @else {
        <div class="answer-card">
          <div class="answer-header">
            <div class="answer-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a7 7 0 0 1 7 7c0 2.38-1.19 4.47-3 5.74V17a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-2.26C6.19 13.47 5 11.38 5 9a7 7 0 0 1 7-7z"/><path d="M9 21h6"/></svg>
            </div>
            <h2 class="answer-title">Answer</h2>
          </div>
          <div class="answer-body">
            @for (line of answerLines(); track $index) {
              <p>{{ line }}</p>
            }
          </div>
        </div>

        @if (state.lastCitations().length > 0) {
          <div class="citations-section">
            <h2 class="section-title">Citations</h2>
            <div class="citation-list">
              @for (cit of state.lastCitations(); track cit.id) {
                <div class="citation-card">
                  <div class="citation-header">
                    <span class="citation-rank">[{{ cit.rank }}]</span>
                    <span class="citation-filename">{{ cit.filename }}</span>
                    <span class="citation-page">Page {{ cit.page_number }}</span>
                    <span class="citation-score">{{ (cit.score * 100).toFixed(1) }}% match</span>
                  </div>
                  <p class="citation-snippet">{{ cit.snippet }}</p>
                </div>
              }
            </div>
          </div>
        }

        <div class="page-footer">
          <button class="btn btn-ghost" (click)="state.goTo('search')">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
            New Search
          </button>
          <button class="btn btn-primary" (click)="state.goTo('home')">Done</button>
        </div>
      }
    </div>
  `,
  styles: [`
    .answer-page { max-width: 760px; margin: 0 auto; padding: 0 24px 60px; }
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
    .answer-card { 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-xl); padding: 28px; box-shadow: var(--shadow-md);
    }
    .answer-header { display: flex; align-items: center; gap: 12px; margin-bottom: 20px; }
    .answer-icon { color: var(--primary); }
    .answer-title { font-size: 20px; font-weight: 700; color: var(--text-primary); margin: 0; }
    .answer-body { font-size: 15px; line-height: 1.7; color: var(--text-primary); }
    .answer-body p { margin: 0 0 12px; }
    .answer-body p:last-child { margin-bottom: 0; }
    .citations-section { margin-top: 32px; }
    .section-title { font-size: 20px; font-weight: 700; color: var(--text-primary); margin: 0 0 16px; }
    .citation-list { display: flex; flex-direction: column; gap: 12px; }
    .citation-card { 
      background: var(--surface-1); border: 1px solid var(--border); 
      border-radius: var(--radius-md); padding: 16px 20px; 
      transition: all var(--transition-normal); box-shadow: var(--shadow-sm);
    }
    .citation-card:hover { 
      border-color: var(--primary); 
      box-shadow: var(--shadow-md);
      transform: translateX(4px);
    }
    .citation-header { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
    .citation-rank { 
      font-size: 13px; font-weight: 800; color: var(--primary); 
      background: var(--primary-gradient); -webkit-background-clip: text; -webkit-text-fill-color: transparent;
    }
    .citation-filename { font-size: 13px; font-weight: 600; color: var(--text-primary); }
    .citation-page { 
      font-size: 12px; color: var(--text-muted); background: var(--surface-2); 
      padding: 4px 10px; border-radius: var(--radius-full); border: 1px solid var(--border);
    }
    .citation-score { 
      font-size: 12px; color: var(--success); font-weight: 600; margin-left: auto; 
      background: color-mix(in srgb, var(--success) 10%, transparent);
      padding: 4px 10px; border-radius: var(--radius-full);
    }
    .citation-snippet { font-size: 13px; line-height: 1.6; color: var(--text-secondary); margin: 0; }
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
export class Answer {
  state = inject(PipelineState);

  answerLines(): string[] {
    const raw = this.state.lastAnswer() || '';
    return raw.split('\n').filter((line) => line.trim().length > 0);
  }
}
