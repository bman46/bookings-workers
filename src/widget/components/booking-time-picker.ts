import { LitElement, html, css } from 'lit';
import { property, state } from 'lit/decorators.js';
import { keyed } from 'lit/directives/keyed.js';
import './booking-time-slot';
import { getBookableSlots } from '../utils/slots';
import { getCustomerTimeZone, toIanaTimeZone } from '../utils/timezone';

export class BookingTimePicker extends LitElement {
  @property({ type: Array }) availability: any[] = [];
  @property({ type: Array }) businessHours: any[] = [];
  @property({ type: String }) timeZone = '';
  @property({ type: Number }) slotDuration = 15; // default to 15 minutes
  @property({ type: String }) selectedDate = ''; // 'YYYY-MM-DD'
  @property({ type: Object }) maximumAdvanceDate = new Date(); // Add this property
  @property({ type: String }) minimumLeadTime = ''; // Add this property
  @property({ type: Boolean }) loading = false; // availability for the visible week is loading
  @state() selectedTime = ''; // Store selected time

  static styles = css`
    :host { display: block; margin-top: 20px; }
    .date-heading {
      margin: 0 0 12px 0;
      font-size: 1.05rem;
      font-weight: 600;
      color: var(--booking-text, #1f2933);
    }
    .fade { animation: fade-in 0.2s ease-out; }
    @keyframes fade-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
    .sk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
    .sk { height: 44px; border-radius: 10px; background: linear-gradient(90deg, #eef0f3 25%, #e2e5ea 50%, #eef0f3 75%); background-size: 200% 100%; animation: shimmer 1.4s infinite linear; }
    @keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
    .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @media (prefers-reduced-motion: reduce) { .fade, .sk { animation: none; } }
    .section { margin-bottom: 18px; }
    .section:last-child { margin-bottom: 0; }
    .label {
      font-size: 0.78rem;
      color: var(--booking-muted, #667085);
      margin-bottom: 8px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    .timezone-note {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      font-size: 0.85rem;
      color: var(--booking-muted, #667085);
      margin-bottom: 16px;
      padding: 10px 12px;
      background: var(--booking-primary-soft, #eef4ff);
      border-radius: 8px;
    }
    .timezone-note svg { width: 16px; height: 16px; flex-shrink: 0; margin-top: 2px; color: var(--booking-primary, #1769ff); }
    .empty {
      padding: 20px 16px;
      text-align: center;
      color: var(--booking-muted, #667085);
      background: var(--booking-surface-alt, #f6f7f9);
      border-radius: 10px;
    }
  `;

  private createSelectedDateTime(dateStr: string, timeStr: string): Date {
    // Parse the date (YYYY-MM-DD format)
    const [year, month, day] = dateStr.split('-').map(Number);
    
    // Parse the time (e.g., "9:30 AM" format)
    const isPM = timeStr.includes('PM');
    const isAM = timeStr.includes('AM');
    const [timeOnly] = timeStr.split(' ');
    const [hoursStr, minutesStr] = timeOnly.split(':');
    let hours = parseInt(hoursStr, 10);
    const minutes = parseInt(minutesStr, 10);
    
    // Convert to 24-hour format
    if (isPM && hours !== 12) {
      hours += 12;
    } else if (isAM && hours === 12) {
      hours = 0;
    }
    
    // Create the date object (month is 0-indexed in JavaScript Date)
    const date = new Date(year, month - 1, day, hours, minutes, 0, 0);
    
    // Validate the date
    if (isNaN(date.getTime())) {
      console.error('Invalid date created:', date);
      // Fallback to current date
      return new Date();
    }
    
    return date;
  }

  handleTimeSelected(event: CustomEvent) {
    const time = event.detail?.time;
    const staffIds = event.detail?.staffIds; // Get staff IDs from the time slot
    
    if (!time) {
      console.error('No time in event detail:', event.detail);
      return;
    }
    
    this.selectedTime = time;
    
    // Check if selectedDate is available
    if (!this.selectedDate) {
      console.error('No selectedDate available for time selection');
      return;
    }
    
    // Create a proper timestamp from the selected date and time
    const selectedDateTime = this.createSelectedDateTime(this.selectedDate, time);
    const timestamp = selectedDateTime.toISOString();
    
    // Dispatch event to parent component
    this.dispatchEvent(new CustomEvent('time-selected', {
      detail: { 
        time,
        date: this.selectedDate,
        timestamp: timestamp,
        staffIds: staffIds || []
      },
      bubbles: true,
      composed: true
    }));
  }

  getSlots(period: 'morning' | 'afternoon') {
    if (!this.selectedDate) {
      return [];
    }

    // Check if selected date is beyond maximum advance time
    const selectedDateObj = new Date(this.selectedDate);
    if (selectedDateObj > this.maximumAdvanceDate) {
      return []; // Return no slots if beyond advance limit
    }
    
    const allSlots = getBookableSlots(
      this.availability,
      this.slotDuration,
      this.selectedDate,
      this.businessHours,
      this.minimumLeadTime
    );
    
    const filteredSlots = allSlots.filter(slot => {
      // Parse the 12-hour format time
      const timeStr = slot.time; // e.g., "9:00 AM" or "2:30 PM"
      const isPM = timeStr.includes('PM');
      const isAM = timeStr.includes('AM');
      const [timeOnly] = timeStr.split(' '); // Get "9:00" part
      const [hoursStr] = timeOnly.split(':');
      let hours = parseInt(hoursStr, 10);
      
      // Convert to 24-hour for comparison
      if (isPM && hours !== 12) {
        hours += 12;
      } else if (isAM && hours === 12) {
        hours = 0;
      }
      
      return period === 'morning' ? hours < 12 : hours >= 12;
    });
    
    return filteredSlots;
  }

  private getTimezoneDisplayName(): string {
    // Try to get a user-friendly timezone name
    if (this.timeZone) {
      try {
        // Convert business timezone to IANA format for display
        const businessIanaTimeZone = toIanaTimeZone(this.timeZone);
        const sampleDate = new Date();
        const formatter = new Intl.DateTimeFormat('en-US', {
          timeZone: businessIanaTimeZone,
          timeZoneName: 'long'
        });
        const parts = formatter.formatToParts(sampleDate);
        const timeZoneName = parts.find(part => part.type === 'timeZoneName')?.value;
        return timeZoneName || this.timeZone;
      } catch (error) {
        return this.timeZone;
      }
    }
    return 'Local time';
  }

  private shouldShowTimezoneNote(): boolean {
    if (!this.timeZone) return false;
    
    const customerTimeZone = getCustomerTimeZone();
    return customerTimeZone !== this.timeZone;
  }

  private formatHeading(): string {
    const [y, m, d] = this.selectedDate.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }

  private renderPeriod(label: string, period: 'morning' | 'afternoon') {
    const slots = this.getSlots(period);
    if (slots.length === 0) return '';
    return html`
      <div class="section">
        <div class="label" id="${period}-label">${label}</div>
        <booking-time-slot
          aria-labelledby="${period}-label"
          .times=${slots}
          .selectedTime=${this.selectedTime}
          @time-selected=${(e: CustomEvent) => {
            e.stopPropagation();
            this.handleTimeSelected(e);
          }}>
        </booking-time-slot>
      </div>
    `;
  }

  render() {
    if (this.loading) {
      return html`
        <div role="status" aria-live="polite">
          <span class="visually-hidden">Loading available times…</span>
          <div class="sk-grid" aria-hidden="true">${[0,1,2,3,4,5,6,7].map(() => html`<span class="sk"></span>`)}</div>
        </div>
      `;
    }
    const hasAny = this.getSlots('morning').some(s => s.available) || this.getSlots('afternoon').some(s => s.available);
    return html`
      ${this.selectedDate ? html`<h3 class="date-heading">${this.formatHeading()}</h3>` : ''}
      ${this.shouldShowTimezoneNote() ? html`
        <div class="timezone-note">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M16.2,16.2L11,13V7H12.5V12.2L17,14.7L16.2,16.2Z" /></svg>
          <span>Times shown in ${this.getTimezoneDisplayName()}</span>
        </div>
      ` : ''}
      ${hasAny ? keyed(this.selectedDate, html`
        <div class="fade">
          ${this.renderPeriod('Morning', 'morning')}
          ${this.renderPeriod('Afternoon', 'afternoon')}
        </div>
      `) : html`
        <div class="empty" role="status">
          ${this.selectedDate ? 'No times are available on this day. Please pick another day.' : 'Select a day to see available times.'}
        </div>
      `}
    `;
  }
}
customElements.define('booking-time-picker', BookingTimePicker);