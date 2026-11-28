import { LitElement, html, css } from 'lit';
import { property, state } from 'lit/decorators.js';

export class ErrorDisplay extends LitElement {
  @property({ type: String }) title = 'Error';
  @property({ type: String }) message = '';
  @property({ type: Boolean }) isRetrying = false;
  @property({ type: Number }) retryCount = 0;
  @property({ type: Number }) maxRetries = 3;
  @property({ type: Boolean }) showRetryButton = true;
  @property({ type: Boolean }) showResetButton = false;
  @property({ type: String }) retryButtonText = 'Try Again';
  @property({ type: String }) resetButtonText = 'Reset & Retry';

  static styles = css`
    :host { display: block; }
    .error-container {
      padding: 24px 20px;
      text-align: center;
      background: var(--booking-danger-bg, #fef3f2);
      border: 1px solid var(--booking-danger-border, #fecdca);
      border-radius: 12px;
    }
    .error-icon { width: 36px; height: 36px; margin: 0 auto 8px; color: var(--booking-danger, #b42318); }
    .error-title {
      color: var(--booking-danger, #b42318);
      font-weight: 700;
      font-size: 1.1rem;
      margin-bottom: 6px;
    }
    .error-message {
      color: #55160c;
      margin-bottom: 16px;
      line-height: 1.45;
      font-size: 0.95rem;
      overflow-wrap: anywhere;
    }
    .error-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }
    .retry-button {
      min-height: 44px;
      padding: 10px 22px;
      border: none;
      border-radius: 10px;
      cursor: pointer;
      font: inherit;
      font-weight: 600;
      background: var(--booking-primary, #1769ff);
      color: var(--booking-on-primary, #fff);
      transition: background 0.2s;
    }
    .retry-button:hover:not(:disabled) { background: var(--booking-primary-hover, #0d47a1); }
    .retry-button:focus-visible { outline: 2px solid var(--booking-primary, #1769ff); outline-offset: 2px; }
    .retry-button:disabled { opacity: 0.55; cursor: not-allowed; }
    .retry-info { font-size: 0.85rem; color: var(--booking-muted, #667085); margin-top: 10px; }
  `;

  private handleRetry() {
    this.dispatchEvent(new CustomEvent('retry', {
      bubbles: true,
      composed: true
    }));
  }

  private handleReset() {
    this.dispatchEvent(new CustomEvent('reset', {
      bubbles: true,
      composed: true
    }));
  }

  render() {
    const canRetry = this.retryCount < this.maxRetries;
    
    return html`
      <div class="error-container" role="alert">
        <svg class="error-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M13,17H11V15H13V17M13,13H11V7H13V13Z"/></svg>
        <div class="error-title">
          ${this.isRetrying ? 'Retrying...' : this.title}
        </div>
        <div class="error-message">
          ${this.message}
        </div>
        ${this.showRetryButton ? html`
          <div class="error-actions">
            ${canRetry ? html`
              <button 
                class="retry-button" 
                @click=${this.handleRetry}
                ?disabled=${this.isRetrying}>
                ${this.isRetrying ? 'Retrying...' : this.retryButtonText}
              </button>
            ` : this.showResetButton ? html`
              <button class="retry-button" @click=${this.handleReset}>
                ${this.resetButtonText}
              </button>
            ` : ''}
          </div>
        ` : ''}
        ${this.showRetryButton && (this.retryCount > 0 || !canRetry) ? html`
          <div class="retry-info">
            ${canRetry ? html`
              Attempt ${this.retryCount} of ${this.maxRetries}
            ` : html`
              Maximum retry attempts reached. ${this.showResetButton ? 'You can reset and try again.' : ''}
            `}
          </div>
        ` : ''}
      </div>
    `;
  }
}

customElements.define('error-display', ErrorDisplay);