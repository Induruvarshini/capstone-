import { Component, inject } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { PipelineState } from './pipeline-state';
import { Home } from './home.component';
import { Upload } from './upload.component';
import { IndexPage } from './index.component';
import { Search } from './search.component';
import { Retrieved } from './retrieved.component';
import { Answer } from './answer.component';
import { environment } from './environments/environment';

@Component({
  selector: 'app-root',
  imports: [Home, Upload, IndexPage, Search, Retrieved, Answer],
  template: `
    <div class="app-shell">
      <header class="app-header">
        <div class="header-inner">
          <div class="logo" (click)="state.goTo('home')">
            <div class="logo-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
              </svg>
            </div>
            <span class="logo-text">RAG Pipeline</span>
          </div>
          <a class="backend-link" [href]="backendDashboardUrl" target="_blank" rel="noopener noreferrer">
            Backend dashboard
          </a>
          <nav class="stepper">
            @for (step of state.steps; track step.id; let i = $index) {
              <div class="step-item" [class.active]="state.currentStep() === step.id" [class.completed]="isCompleted(step.id)" (click)="state.goTo(step.id)">
                <span class="step-num">{{ i }}</span>
                <span class="step-label">{{ step.label }}</span>
              </div>
            }
          </nav>
        </div>
      </header>

      <main class="app-main">
        @switch (state.currentStep()) {
          @case ('home') { <app-home /> }
          @case ('upload') { <app-upload /> }
          @case ('index') { <app-index /> }
          @case ('search') { <app-search /> }
          @case ('retrieved') { <app-retrieved /> }
          @case ('answer') { <app-answer /> }
        }
      </main>
    </div>
  `,
  styles: [`
    .app-shell { min-height: 100vh; display: flex; flex-direction: column; }
    .app-header {
      position: sticky; top: 0; z-index: 100;
      background: color-mix(in srgb, var(--bg) 85%, transparent);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
    }
    .header-inner { max-width: 1200px; margin: 0 auto; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; height: 64px; gap: 24px; }
    .logo { display: flex; align-items: center; gap: 10px; cursor: pointer; flex-shrink: 0; }
    .logo-icon { color: var(--primary); display: flex; }
    .logo-text { font-size: 16px; font-weight: 800; color: var(--text-primary); letter-spacing: -0.02em; }
    .backend-link { color: var(--primary); font-size: 13px; font-weight: 600; text-decoration: none; white-space: nowrap; }
    .backend-link:hover { text-decoration: underline; }
    .stepper { display: flex; align-items: center; gap: 2px; overflow-x: auto; scrollbar-width: none; }
    .stepper::-webkit-scrollbar { display: none; }
    .step-item {
      display: flex; align-items: center; gap: 6px; padding: 6px 12px;
      border-radius: 8px; cursor: pointer; transition: all 0.15s;
      white-space: nowrap; font-size: 13px;
    }
    .step-item:hover { background: var(--surface-2); }
    .step-item.active { background: var(--primary); }
    .step-item.active .step-num, .step-item.active .step-label { color: white; }
    .step-item.completed .step-num { background: var(--success); color: white; }
    .step-num {
      width: 20px; height: 20px; border-radius: 6px;
      background: var(--surface-2); color: var(--text-muted);
      font-size: 11px; font-weight: 700;
      display: flex; align-items: center; justify-content: center;
      transition: all 0.15s;
    }
    .step-item.active .step-num { background: rgba(255,255,255,0.2); color: white; }
    .step-label { color: var(--text-secondary); font-weight: 500; }
    .step-item.active .step-label { color: white; font-weight: 600; }
    .app-main { flex: 1; padding: 40px 0; }
    @media (max-width: 768px) {
      .header-inner { gap: 12px; }
      .logo-text { display: none; }
      .step-label { display: none; }
      .step-item { padding: 4px; }
      .step-num { width: 28px; height: 28px; font-size: 12px; }
    }
  `],
})
export class App {
  state = inject(PipelineState);
  backendDashboardUrl = environment.backendUrl;

  isCompleted(stepId: string): boolean {
    const order = ['home', 'upload', 'index', 'search', 'retrieved', 'answer'];
    const currentIdx = order.indexOf(this.state.currentStep());
    const stepIdx = order.indexOf(stepId);
    return stepIdx < currentIdx;
  }
}

bootstrapApplication(App, {
  providers: [
    { provide: PipelineState },
  ],
});
