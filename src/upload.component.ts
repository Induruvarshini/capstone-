import { Component, inject, signal } from '@angular/core';
import { PipelineState } from './pipeline-state';
import { uploadDocument, fetchBackendHealth, fetchDocuments, deleteDocument } from './data.service';
import type { DocumentRecord } from './models';

@Component({
  selector: 'app-upload',
  template: `
    <div class="upload-page">
      <div class="page-header">
        <h1 class="page-title">Upload Documents</h1>
        <p class="page-desc">Upload PDF or Word files. Text is extracted here, then saved by the local Python backend.</p>
      </div>

      <div
        class="dropzone"
        [class.dragover]="isDragOver()"
        (dragover)="onDragOver($event)"
        (dragleave)="onDragLeave($event)"
        (drop)="onDrop($event)"
        (click)="fileInput.click()"
      >
        <input #fileInput type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" multiple hidden (change)="onFileSelect($event)" />
        <div class="dropzone-content">
          <div class="dropzone-icon">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>
            </svg>
          </div>
          <p class="dropzone-text">Drop PDF or Word files here or <span class="link">browse</span></p>
          <p class="dropzone-hint">Supports PDF, DOC, and DOCX files</p>
        </div>
      </div>

      @if (uploading()) {
        <div class="upload-progress">
          <div class="spinner"></div>
          <span>Processing {{ currentFile() }}...</span>
        </div>
      }

      @if (error()) {
        <div class="error-banner">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
          {{ error() }}
        </div>
      }

      <div class="documents-section">
        <div class="section-row">
          <h2 class="section-title">Uploaded Documents</h2>
          <span class="count-badge">{{ documents().length }}</span>
        </div>

        @if (documents().length === 0) {
          <div class="empty-state">
            <p>No documents uploaded yet. Upload a PDF to get started.</p>
          </div>
        } @else {
          <div class="doc-list">
            @for (doc of documents(); track doc.id) {
              <div class="doc-card">
                <div class="doc-icon">
                  @if (doc.filename.endsWith('.pdf')) {
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>
                    </svg>
                  } @else {
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                      <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>
                    </svg>
                  }
                </div>
                <div class="doc-info">
                  <div class="doc-name">{{ doc.filename }}</div>
                  <div class="doc-meta">
                    <span>{{ formatSize(doc.file_size) }}</span>
                    <span class="dot">·</span>
                    <span>{{ doc.page_count }} pages</span>
                    <span class="dot">·</span>
                    <span>{{ doc.total_chars.toLocaleString() }} chars</span>
                    <span class="status-pill" [class.indexed]="doc.status === 'indexed'">{{ doc.status }}</span>
                  </div>
                </div>
                <button class="delete-btn" (click)="onDelete(doc)" title="Delete document">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
              </div>
            }
          </div>
        }
      </div>

      @if (documents().length > 0) {
        <div class="page-footer">
          <button class="btn btn-primary" (click)="state.goTo('index')">
            Continue to Build Index
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
          </button>
        </div>
      }
    </div>
  `,
  styles: [`
    .upload-page { max-width: 720px; margin: 0 auto; padding: 0 24px 60px; }
    .page-header { margin-bottom: 32px; }
    .page-title { font-size: 32px; font-weight: 800; letter-spacing: -0.02em; color: var(--text-primary); margin: 0 0 8px; }
    .page-desc { font-size: 16px; color: var(--text-secondary); margin: 0; line-height: 1.6; }
    .dropzone {
      border: 2px dashed var(--border); border-radius: var(--radius-xl); padding: 56px 24px;
      text-align: center; cursor: pointer; transition: all var(--transition-normal);
      background: var(--surface-1); position: relative; overflow: hidden;
    }
    .dropzone::before {
      content: ''; position: absolute; top: 0; left: 0; right: 0; bottom: 0;
      background: var(--primary-gradient); opacity: 0; transition: opacity var(--transition-normal);
      z-index: 0;
    }
    .dropzone:hover { border-color: var(--primary); background: var(--surface-2); transform: translateY(-2px); box-shadow: var(--shadow-lg); }
    .dropzone:hover::before { opacity: 0.05; }
    .dropzone.dragover { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 10%, var(--surface-1)); transform: scale(1.02); box-shadow: var(--shadow-glow); }
    .dropzone-content { position: relative; z-index: 1; }
    .dropzone-icon { color: var(--primary); margin-bottom: 16px; transition: transform var(--transition-normal); }
    .dropzone:hover .dropzone-icon { transform: scale(1.1); }
    .dropzone-text { font-size: 16px; color: var(--text-primary); margin: 0 0 4px; font-weight: 500; }
    .dropzone-hint { font-size: 13px; color: var(--text-muted); margin: 0; }
    .link { color: var(--primary); font-weight: 600; transition: color var(--transition-fast); }
    .link:hover { color: var(--primary-dark); }
    .upload-progress {
      display: flex; align-items: center; gap: 12px;
      background: var(--surface-1); border: 1px solid var(--border);
      border-radius: var(--radius-md); padding: 16px 20px; margin-top: 16px;
      font-size: 14px; color: var(--text-secondary); box-shadow: var(--shadow-sm);
    }
    .spinner {
      width: 18px; height: 18px; border: 2px solid var(--border);
      border-top-color: var(--primary); border-radius: 50%; animation: spin 0.7s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    .error-banner {
      display: flex; align-items: center; gap: 10px;
      background: color-mix(in srgb, var(--error) 10%, transparent);
      border: 1px solid color-mix(in srgb, var(--error) 30%, transparent);
      color: var(--error); border-radius: var(--radius-md); padding: 14px 18px; margin-top: 16px; font-size: 14px;
      box-shadow: var(--shadow-sm);
    }
    .notice-banner {
      background: color-mix(in srgb, var(--warning) 12%, var(--surface-1));
      border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
      color: var(--text-primary); border-radius: var(--radius-md); padding: 14px 18px;
      margin-top: 16px; font-size: 14px; line-height: 1.5;
    }
    .documents-section { margin-top: 40px; }
    .section-row { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; }
    .section-title { font-size: 20px; font-weight: 700; color: var(--text-primary); margin: 0; }
    .count-badge { 
      background: var(--primary-gradient); border: none; border-radius: var(--radius-full); 
      padding: 4px 12px; font-size: 13px; font-weight: 600; color: white; 
      box-shadow: var(--shadow-sm);
    }
    .empty-state { 
      text-align: center; padding: 32px; color: var(--text-muted); font-size: 14px; 
      background: var(--surface-1); border: 1px dashed var(--border); 
      border-radius: var(--radius-lg); box-shadow: var(--shadow-sm);
    }
    .doc-list { display: flex; flex-direction: column; gap: 12px; }
    .doc-card {
      display: flex; align-items: center; gap: 14px;
      background: var(--surface-1); border: 1px solid var(--border);
      border-radius: var(--radius-md); padding: 16px; transition: all var(--transition-normal);
      box-shadow: var(--shadow-sm);
    }
    .doc-card:hover { 
      border-color: var(--primary); 
      box-shadow: var(--shadow-md);
      transform: translateX(4px);
    }
    .doc-icon { color: var(--primary); flex-shrink: 0; transition: transform var(--transition-normal); }
    .doc-card:hover .doc-icon { transform: scale(1.1); }
    .doc-info { flex: 1; min-width: 0; }
    .doc-name { font-size: 15px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .doc-meta { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-muted); margin-top: 4px; flex-wrap: wrap; }
    .dot { opacity: 0.5; }
    .status-pill {
      background: var(--warning-gradient); color: white;
      padding: 4px 10px; border-radius: var(--radius-full); font-size: 11px; font-weight: 600; text-transform: capitalize;
      box-shadow: var(--shadow-sm);
    }
    .status-pill.indexed { background: var(--success-gradient); }
    .delete-btn {
      background: transparent; border: none; color: var(--text-muted);
      cursor: pointer; padding: 8px; border-radius: var(--radius-sm); transition: all var(--transition-fast); flex-shrink: 0;
    }
    .delete-btn:hover { background: color-mix(in srgb, var(--error) 10%, transparent); color: var(--error); transform: scale(1.1); }
    .page-footer { display: flex; justify-content: flex-end; margin-top: 32px; }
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
    .btn-primary:active { transform: translateY(0); }
  `],
})
export class Upload {
  state = inject(PipelineState);

  isDragOver = signal(false);
  uploading = signal(false);
  currentFile = signal('');
  error = signal('');
  documents = signal<DocumentRecord[]>([]);

  constructor() {
    this.loadDocuments();
  }

  async loadDocuments() {
    try {
      const [docs, health] = await Promise.all([fetchDocuments(), fetchBackendHealth()]);
      this.documents.set(docs);
      this.state.documentCount.set(docs.length);
      this.state.chunkCount.set(health.chunks);
      this.state.indexBuilt.set(health.index_built);
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  onDragOver(e: DragEvent) { e.preventDefault(); this.isDragOver.set(true); }
  onDragLeave(e: DragEvent) { e.preventDefault(); this.isDragOver.set(false); }

  onDrop(e: DragEvent) {
    e.preventDefault();
    this.isDragOver.set(false);
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => 
      f.type === 'application/pdf' ||
      f.type === 'application/msword' ||
      f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      f.name.endsWith('.pdf') ||
      f.name.endsWith('.doc') ||
      f.name.endsWith('.docx')
    );
    this.processFiles(files);
  }

  onFileSelect(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    this.processFiles(files);
    input.value = '';
  }

  async processFiles(files: File[]) {
    if (files.length === 0) return;
    this.error.set('');
    for (const file of files) {
      this.uploading.set(true);
      this.currentFile.set(file.name);
      try {
        await uploadDocument(file);
      } catch (e: any) {
        this.error.set(`Failed to process "${file.name}": ${e.message}`);
      }
    }
    this.uploading.set(false);
    this.currentFile.set('');
    await this.loadDocuments();
  }

  async onDelete(doc: DocumentRecord) {
    try {
      await deleteDocument(doc.id);
      await this.loadDocuments();
    } catch (e: any) {
      this.error.set(e.message);
    }
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
}
