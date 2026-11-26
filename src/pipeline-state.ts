import { Injectable, signal } from '@angular/core';

export type StepId = 'home' | 'upload' | 'index' | 'search' | 'retrieved' | 'answer';

export interface Step {
  id: StepId;
  label: string;
  icon: string;
}

@Injectable({ providedIn: 'root' })
export class PipelineState {
  currentStep = signal<StepId>('home');
  documentCount = signal(0);
  chunkCount = signal(0);
  indexBuilt = signal(false);
  lastQuery = signal('');
  lastAnswer = signal('');
  lastCitations = signal<any[]>([]);
  lastRetrieved = signal<any[]>([]);

  steps: Step[] = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'upload', label: 'Upload PDFs', icon: 'upload' },
    { id: 'index', label: 'Build Index', icon: 'index' },
    { id: 'search', label: 'Search Query', icon: 'search' },
    { id: 'retrieved', label: 'Retrieved Documents', icon: 'retrieved' },
    { id: 'answer', label: 'Answer + Citations', icon: 'answer' },
  ];

  goTo(step: StepId): void {
    this.currentStep.set(step);
  }

  next(): void {
    const order: StepId[] = ['home', 'upload', 'index', 'search', 'retrieved', 'answer'];
    const i = order.indexOf(this.currentStep());
    if (i < order.length - 1) this.goTo(order[i + 1]);
  }

  prev(): void {
    const order: StepId[] = ['home', 'upload', 'index', 'search', 'retrieved', 'answer'];
    const i = order.indexOf(this.currentStep());
    if (i > 0) this.goTo(order[i - 1]);
  }
}
