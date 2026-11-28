import { LitElement, html, css } from 'lit';
import { property } from 'lit/decorators.js';

interface TimeSlot {
  time: string;
  available: boolean;
  staffIds?: string[];
}

export class BookingTimeSlot extends LitElement {
  @property({ type: Array }) times: TimeSlot[] = [];
  @property({ type: String }) selectedTime = '';

  static styles = css`
    :host { display: block; }
    .slots {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
      gap: 10px;
    }
    .slot {
      min-height: 44px;
      padding: 10px 12px;
      border-radius: 10px;
      background: var(--booking-surface, #fff);
      color: var(--booking-text, #1f2933);
      font: inherit;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      border: 1px solid var(--booking-border, #e4e7ec);
      transition: background 0.15s, border-color 0.15s, color 0.15s;
    }
    .slot:focus-visible {
      outline: 2px solid var(--booking-primary, #1769ff);
      outline-offset: 2px;
    }
    /* Hover only where a real pointer exists, so taps on phones don't leave a stuck highlight. */
    @media (hover: hover) {
      .slot:hover:not([disabled]):not(.selected) {
        background: var(--booking-primary-soft, #eef4ff);
        border-color: var(--booking-primary, #1769ff);
        color: var(--booking-primary, #1769ff);
      }
    }
    .slot.selected {
      background: var(--booking-primary, #1769ff);
      border-color: var(--booking-primary, #1769ff);
      color: var(--booking-on-primary, #fff);
    }
    .slot[disabled] {
      background: var(--booking-surface-alt, #f6f7f9);
      color: #98a2b3;
      text-decoration: line-through;
      cursor: not-allowed;
    }
  `;

  handleTimeClick(time: string) {
    const slot = this.times.find(s => s.time === time);

    this.dispatchEvent(new CustomEvent('time-selected', {
      detail: {
        time,
        staffIds: slot?.staffIds || []
      },
      bubbles: true,
      composed: true
    }));
  }

  render() {
    return html`
      <div class="slots" role="group">
        ${this.times.map(
          slot => html`
            <button
              class="slot ${slot.time === this.selectedTime ? 'selected' : ''}"
              ?disabled=${!slot.available}
              aria-pressed=${slot.time === this.selectedTime ? 'true' : 'false'}
              @click=${() => slot.available && this.handleTimeClick(slot.time)}
            >
              ${slot.time}
            </button>
          `
        )}
      </div>
    `;
  }
}

customElements.define('booking-time-slot', BookingTimeSlot);
