import { LitElement, html, css } from 'lit';
import { property } from 'lit/decorators.js';
import { parseISODuration } from '../utils/isoDuration';

export class BookingServiceInfo extends LitElement {
  @property({ type: Object }) business: any = null;
  @property({ type: Array }) services: any[] = [];
  @property({ type: String }) icon: string = '';

  static styles = css`
    :host { display: block; }
    .info {
      display: flex;
      gap: 16px;
      align-items: center;
    }
    .avatar {
      width: 56px;
      height: 56px;
      border-radius: 12px;
      background: var(--booking-surface-alt, #f6f7f9);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 2rem;
      flex-shrink: 0;
      object-fit: cover;
    }
    .details { flex: 1; min-width: 0; }
    .title {
      font-weight: 700;
      font-size: 1.2rem;
      line-height: 1.25;
      color: var(--booking-text, #1f2933);
    }
    .desc {
      color: var(--booking-muted, #667085);
      font-size: 0.95rem;
      margin: 4px 0 0 0;
      line-height: 1.45;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 10px;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 10px;
      border-radius: 999px;
      background: var(--booking-primary-soft, #eef4ff);
      color: var(--booking-text, #1f2933);
      font-size: 0.85rem;
      font-weight: 600;
    }
    .chip svg { width: 14px; height: 14px; color: var(--booking-primary, #1769ff); }
    @media (max-width: 400px) {
      .info { gap: 12px; align-items: flex-start; }
      .avatar { width: 48px; height: 48px; font-size: 1.7rem; }
    }
  `;

  renderAvatar() {
    // Allow: absolute URLs, relative paths, or emoji
    if (this.icon) {
      // If icon is an absolute URL (http/https), use <img>
      if (this.icon.startsWith('http://') || this.icon.startsWith('https://')) {
        return html`<img class="avatar" src="${this.icon}" alt="" />`;
      }
      // If icon is a relative path (starts with / or ./ or ../), use <img>
      if (
        this.icon.startsWith('/') ||
        this.icon.startsWith('./') ||
        this.icon.startsWith('../')
      ) {
        return html`<img class="avatar" src="${this.icon}" alt="" />`;
      }
      // Otherwise, treat as emoji/text
      return html`<div class="avatar emoji">${this.icon}</div>`;
    }
    // fallback
    return html`<div class="avatar emoji">💇‍♂️</div>`;
  }

  render() {
    if (!this.business) return html``;
    const service = this.services[0] || {};
    const durationObj = parseISODuration(service.defaultDuration || 'PT0M');
    let durationStr = '';
    if (durationObj.value > 0) {
      durationStr = `${durationObj.value} ${durationObj.unit}`;
    }
    const price = Number(service.defaultPrice);
    const priceStr = service.defaultPrice == null || Number.isNaN(price) ? '' : price === 0 ? 'Free' : `$${service.defaultPrice}`;
    return html`
      <div class="info">
        ${this.renderAvatar()}
        <div class="details">
          <div class="title">${service.displayName || 'Service'}</div>
          ${service.description ? html`<p class="desc">${service.description}</p>` : ''}
          ${priceStr || durationStr ? html`
            <div class="meta">
              ${durationStr ? html`<span class="chip"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M16.2,16.2L11,13V7H12.5V12.2L17,14.7L16.2,16.2Z" /></svg>${durationStr}</span>` : ''}
              ${priceStr ? html`<span class="chip">${priceStr}</span>` : ''}
            </div>` : ''}
        </div>
      </div>
    `;
  }
}
customElements.define('booking-service-info', BookingServiceInfo);