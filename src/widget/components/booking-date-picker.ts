import { LitElement, html, css } from 'lit';
import { property, state } from 'lit/decorators.js';
import { keyed } from 'lit/directives/keyed.js';
import { getBookableSlots } from '../utils/slots';
import { businessToday, formatDate } from '../utils/businessTime';

export class BookingDatePicker extends LitElement {
  @property({ type: Array }) businessHours: any[] = [];
  @property({ type: Array }) availability: any[] = [];
  @property({ type: String }) timeZone = '';
  @property({ type: Number }) slotDuration = 15;
  @property({ type: Object }) currentWeekStart = new Date();
  @property({ type: Object }) maximumAdvanceDate = new Date();
  @property({ type: String }) minimumLeadTime = '';
  @property({ type: Boolean }) loading = false;
  @state() selectedDate = '';

  static styles = css`
    :host { display: block; }
    .week-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
    }
    .week-range {
      font-weight: 600;
      font-size: 1.05rem;
      color: var(--booking-text, #1f2933);
    }
    .week-nav { display: flex; gap: 6px; }
    .nav-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      padding: 0;
      border: 1px solid var(--booking-border, #e4e7ec);
      border-radius: 10px;
      background: var(--booking-surface, #fff);
      color: var(--booking-text, #1f2933);
      cursor: pointer;
      font: inherit;
      transition: background 0.15s, border-color 0.15s;
    }
    .nav-btn svg { width: 18px; height: 18px; }
    .nav-btn:hover:not(:disabled) { background: var(--booking-primary-soft, #eef4ff); border-color: var(--booking-primary, #1769ff); }
    .nav-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .nav-btn:focus-visible, .day:focus-visible {
      outline: 2px solid var(--booking-primary, #1769ff);
      outline-offset: 2px;
    }
    /* Seven equal columns: the whole week is always visible, no sideways scrolling. */
    .days {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 6px;
    }
    .days.loading { opacity: 0.45; pointer-events: none; transition: opacity 0.15s; }
    .days.enter { animation: week-in 0.22s ease-out; }
    @keyframes week-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
    .week-range.loading::after { content: ''; display: inline-block; width: 12px; height: 12px; margin-left: 8px; vertical-align: -1px; border: 2px solid var(--booking-primary, #1769ff); border-top-color: transparent; border-radius: 50%; animation: spin 0.7s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .days.enter, .week-range.loading::after { animation: none; } }
    .day {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      min-height: 58px;
      padding: 6px 0;
      border-radius: 10px;
      background: var(--booking-surface-alt, #f6f7f9);
      color: var(--booking-text, #1f2933);
      cursor: pointer;
      border: 1px solid transparent;
      font: inherit;
      transition: background 0.15s, border-color 0.15s;
    }
    @media (hover: hover) {
      .day:hover:not(:disabled):not(.active) { background: var(--booking-primary-soft, #eef4ff); border-color: var(--booking-primary, #1769ff); }
    }
    .day.active {
      background: var(--booking-primary, #1769ff);
      color: var(--booking-on-primary, #fff);
    }
    .day:disabled {
      background: transparent;
      color: #98a2b3;
      cursor: not-allowed;
    }
    .day:disabled .day-date { font-weight: 500; }
    .day-label { font-size: 0.78rem; font-weight: 500; text-transform: uppercase; letter-spacing: 0.03em; opacity: 0.85; }
    .day-date { font-size: 1.05rem; font-weight: 700; }
    .today-dot {
      position: absolute;
      bottom: 4px;
      width: 4px;
      height: 4px;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.7;
    }
    @media (max-width: 400px) {
      .days { gap: 4px; }
      .day { min-height: 54px; border-radius: 8px; }
      .day-label { font-size: 0.7rem; letter-spacing: 0; }
    }
  `;

  selectDate(date: string) {
    this.selectedDate = date;
    this.dispatchEvent(new CustomEvent('date-selected', { 
      detail: { date }, 
      bubbles: true, 
      composed: true 
    }));
  }

  navigateWeek(direction: 'prev' | 'next') {
    const newWeekStart = new Date(this.currentWeekStart);
    newWeekStart.setDate(newWeekStart.getDate() + (direction === 'next' ? 7 : -7));
    
    // Don't allow navigation beyond maximum advance date
    if (direction === 'next' && newWeekStart > this.maximumAdvanceDate) {
      return;
    }
    
    // Don't allow navigation to past weeks
    const today = businessToday(this.timeZone);
    if (direction === 'prev' && newWeekStart < today) {
      return;
    }
    
    this.currentWeekStart = newWeekStart;
    
    // Dispatch event to notify parent to fetch new availability data
    this.dispatchEvent(new CustomEvent('week-changed', {
      detail: { weekStart: newWeekStart },
      bubbles: true,
      composed: true
    }));
    
    this.requestUpdate();
  }

  getWeekDays() {
    const days = [];
    const startDate = new Date(this.currentWeekStart);
    const today = businessToday(this.timeZone);
    
    for (let i = 0; i < 7; i++) {
      const date = new Date(startDate);
      date.setDate(startDate.getDate() + i);
      
      const dateStr = formatDate(date);
      const dayName = date.toLocaleDateString('en-US', { weekday: 'short' });
      const fullLabel = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
      
      // Check if date is beyond maximum advance time
      const isBeyondAdvanceLimit = date > this.maximumAdvanceDate;
      
      // Check if date is in the past
      const isPastDate = date < today;
      
      // Check if this day has business hours
      const dayOfWeek = date.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
      const hasBusinessHours = this.businessHours.some(
        d => d.day.toLowerCase() === dayOfWeek && d.timeSlots?.length > 0
      );

      // Check if there are any available slots for this day (only if within limits)
      let hasAvailableSlots = false;
      if (hasBusinessHours && !isPastDate && !isBeyondAdvanceLimit) {
        const slotsForDay = getBookableSlots(
          this.availability,
          this.slotDuration,
          dateStr,
          this.businessHours,
          this.minimumLeadTime, // Pass minimum lead time
          this.timeZone
        );
        
        let availableSlots = slotsForDay.filter(slot => slot.available);
        
        hasAvailableSlots = availableSlots.length > 0;
      }

      days.push({
        date: dateStr,
        dayName,
        fullLabel,
        dayNumber: date.getDate(),
        isToday: date.getTime() === today.getTime(),
        isSelected: dateStr === this.selectedDate,
        isDisabled: !hasBusinessHours || !hasAvailableSlots || isPastDate || isBeyondAdvanceLimit
      });
    }
    
    return days;
  }

  getWeekRange() {
    const start = new Date(this.currentWeekStart);
    const end = new Date(this.currentWeekStart);
    end.setDate(start.getDate() + 6);
    
    const startStr = start.toLocaleDateString('en-US', { 
      month: 'short', 
      day: 'numeric' 
    });
    const endStr = end.toLocaleDateString('en-US', { 
      month: 'short', 
      day: 'numeric' 
    });
    
    return `${startStr} – ${endStr}`;
  }

  render() {
    const weekDays = this.getWeekDays();
    const today = businessToday(this.timeZone);
    const canGoPrev = this.currentWeekStart > today && !this.loading;
    
    // Check if next week would exceed maximum advance date
    const nextWeekStart = new Date(this.currentWeekStart);
    nextWeekStart.setDate(nextWeekStart.getDate() + 7);
    const canGoNext = nextWeekStart <= this.maximumAdvanceDate && !this.loading;

    const chevron = (d: string) => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

    return html`
      <div class="week-header">
        <div class="week-range ${this.loading ? 'loading' : ''}" aria-live="polite">${this.getWeekRange()}</div>
        <div class="week-nav">
          <button
            class="nav-btn"
            aria-label="Previous week"
            ?disabled=${!canGoPrev}
            @click=${() => this.navigateWeek('prev')}>
            ${chevron('M15 6l-6 6 6 6')}
          </button>
          <button
            class="nav-btn"
            aria-label="Next week"
            ?disabled=${!canGoNext}
            @click=${() => this.navigateWeek('next')}>
            ${chevron('M9 6l6 6-6 6')}
          </button>
        </div>
      </div>
      ${keyed(this.currentWeekStart.getTime(), html`
      <div class="days enter ${this.loading ? 'loading' : ''}" role="group" aria-label="Choose a day" aria-busy=${this.loading ? 'true' : 'false'}>
        ${weekDays.map(day => html`
          <button
            class="day ${day.isSelected ? 'active' : ''}"
            ?disabled=${day.isDisabled}
            aria-pressed=${day.isSelected ? 'true' : 'false'}
            aria-label="${day.fullLabel}${day.isToday ? ' (today)' : ''}${day.isDisabled ? ', unavailable' : ''}"
            @click=${() => !day.isDisabled && this.selectDate(day.date)}>
            <span class="day-label">${day.dayName}</span>
            <span class="day-date">${day.dayNumber}</span>
            ${day.isToday ? html`<span class="today-dot"></span>` : ''}
          </button>
        `)}
      </div>`)}
    `;
  }
}
customElements.define('booking-date-picker', BookingDatePicker);