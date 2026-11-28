import { LitElement, html, css } from 'lit';
import { property } from 'lit/decorators.js';

export class BookingConfirmation extends LitElement {
  @property({ type: Object }) appointmentData: any = null;
  @property({ type: Object }) result: any = null;
  @property({ type: String }) customerName = '';
  @property({ type: String }) customerEmail = '';

  static styles = css`
    :host { display: block; }
    .confirmation-container {
      text-align: center;
      padding: 8px 0;
      overflow-wrap: anywhere;
    }
    .success-icon {
      width: 64px;
      height: 64px;
      background: color-mix(in srgb, var(--booking-success, #067647) 12%, #fff);
      color: var(--booking-success, #067647);
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 16px;
      animation: pop 0.4s cubic-bezier(.2,.9,.3,1.3);
    }
    .success-icon svg { width: 34px; height: 34px; }
    @keyframes pop { from { transform: scale(0.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .success-icon { animation: none; } }
    .confirmation-title {
      margin: 0 0 6px;
      font-size: 1.5rem;
      font-weight: 700;
      color: var(--booking-text, #1f2933);
      outline: none;
    }
    .confirmation-subtitle {
      margin: 0 0 24px;
      color: var(--booking-muted, #667085);
      line-height: 1.5;
    }
    .appointment-details {
      background: var(--booking-surface-alt, #f6f7f9);
      border: 1px solid var(--booking-border, #e4e7ec);
      border-radius: 12px;
      padding: 8px 16px;
      margin-bottom: 16px;
      text-align: left;
    }
    .detail-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding: 12px 0;
      border-bottom: 1px solid var(--booking-border, #e4e7ec);
      gap: 16px;
    }
    .detail-row:last-child { border-bottom: none; }
    .detail-label { color: var(--booking-muted, #667085); flex-shrink: 0; font-size: 0.9rem; }
    .detail-value { color: var(--booking-text, #1f2933); font-weight: 600; text-align: right; }
    .email-notice {
      background: var(--booking-primary-soft, #eef4ff);
      border-radius: 12px;
      padding: 14px 16px;
      display: flex;
      align-items: flex-start;
      gap: 12px;
      text-align: left;
    }
    .email-notice svg { width: 20px; height: 20px; color: var(--booking-primary, #1769ff); flex-shrink: 0; margin-top: 2px; }
    .email-notice-text { color: var(--booking-text, #1f2933); font-size: 0.92rem; line-height: 1.45; }
    .done-button {
      width: 100%;
      min-height: 48px;
      background: var(--booking-primary, #1769ff);
      color: var(--booking-on-primary, #fff);
      border: none;
      padding: 12px 24px;
      border-radius: 10px;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.2s;
      margin-top: 24px;
      box-sizing: border-box;
    }
    .done-button:hover { background: var(--booking-primary-hover, #0d47a1); }
    .done-button:focus-visible { outline: 2px solid var(--booking-primary, #1769ff); outline-offset: 2px; }
    @media (max-width: 480px) {
      .confirmation-title { font-size: 1.3rem; }
      .detail-row { flex-direction: column; align-items: flex-start; gap: 2px; padding: 10px 0; }
      .detail-value { text-align: left; }
    }
  `;

  firstUpdated() {
    // Move focus to the heading so screen readers announce the result and keyboard users land in context.
    this.renderRoot.querySelector<HTMLElement>('.confirmation-title')?.focus({ preventScroll: true });
  }

  private formatDate(timestamp: string): string {
    const date = new Date(timestamp);
    const options: Intl.DateTimeFormatOptions = {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric'
    };
    return date.toLocaleDateString('en-US', options);
  }

  private formatTime(timestamp: string): string {
    const date = new Date(timestamp);
    return date.toLocaleTimeString('en-US', { 
      hour: 'numeric', 
      minute: '2-digit', 
      hour12: true 
    });
  }

  private handleDone() {
    this.dispatchEvent(new CustomEvent('booking-done', {
      bubbles: true,
      composed: true
    }));
  }

  render() {
    if (!this.result) return html``;

    // Don't add 'Z' since the dateTime is already in the customer's local timezone
    const appointmentTimestamp = this.appointmentData?.startDateTime?.dateTime;

    return html`
      <div class="confirmation-container">
        <div class="success-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
        </div>

        <h2 class="confirmation-title" tabindex="-1">Booking confirmed</h2>
        <p class="confirmation-subtitle">
          You're all set. We look forward to seeing you!
        </p>

        <div class="appointment-details">
                    <div class="detail-row">
            <span class="detail-label">Date</span>
            <span class="detail-value">${this.formatDate(appointmentTimestamp)}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Time</span>
            <span class="detail-value">${this.formatTime(appointmentTimestamp)}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Name</span>
            <span class="detail-value">${this.customerName}</span>
          </div>
        </div>

        <div class="email-notice">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M20,8L12,13L4,8V6L12,11L20,6M20,4H4C2.89,4 2,4.89 2,6V18A2,2 0 0,0 4,20H20A2,2 0 0,0 22,18V6C22,4.89 21.1,4 20,4Z" />
          </svg>
          <div class="email-notice-text">
            A confirmation email has been sent to <strong>${this.customerEmail}</strong> with all the appointment details.
          </div>
        </div>

        <button class="done-button" @click=${this.handleDone}>
          Done
        </button>
      </div>
    `;
  }
}

customElements.define('booking-confirmation', BookingConfirmation);