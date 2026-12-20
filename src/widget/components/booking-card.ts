import { LitElement, html, css } from 'lit';
import { property, state } from 'lit/decorators.js';
import './booking-service-info';
import './booking-date-picker';
import './booking-time-picker';
import './booking-form';
import './booking-confirmation';
import './error-display'; // Import the new error component
import { parseISODuration } from '../utils/isoDuration';
import { getBookableSlots } from '../utils/slots';
import { detectSource } from '../utils/source';
import { registerBookingTools } from '../utils/webmcp';

export class BookingCard extends LitElement {
  @property({ type: String, attribute: 'api-url' }) apiUrl = '';
  @property({ type: String, attribute: 'bookings-id' }) bookingsId = '';
  @property({ type: String, attribute: 'service-displayname' }) serviceDisplayName = '';
  @property({ type: String }) icon = '';
  /** Optional marketing source, e.g. "Facebook". Falls back to ?source= / ?utm_source= on the page URL. */
  @property({ type: String }) source = '';
  /** Cloudflare Turnstile site key. When set, bookings are bot-checked (the worker needs TURNSTILE_SECRET_KEY). */
  @property({ type: String, attribute: 'turnstile-site-key' }) turnstileSiteKey = '';
  /** Opt out of exposing the widget to in-browser AI agents through WebMCP (navigator.modelContext). */
  @property({ type: Boolean, attribute: 'disable-webmcp' }) disableWebmcp = false;

  @state() business: any = null;
  @state() services: any[] = [];
  @state() selectedService: any = null;
  @state() availability: any = null;
  @state() loading = true;
  @state() error = '';
  @state() selectedDate: string = '';
  @state() currentWeekStart = new Date(); // Track current week
  @state() showBookingForm = false; // Add this state property
  @state() selectedTimestamp = ''; // Change from selectedTime to selectedTimestamp
  @state() selectedStaffIds: string[] = []; // Add staff IDs property
  @state() showConfirmation = false; // Add confirmation state
  @state() confirmationData: any = null; // Store confirmation data
  @state() retryCount = 0;
  @state() maxRetries = 3;
  @state() isRetrying = false;
  @state() weekLoading = false; // availability is being fetched after a week change

  static styles = css`
    :host {
      /* Host pages can theme the widget by overriding these. */
      --booking-primary: #1769ff;
      --booking-primary-hover: #0d47a1;
      --booking-text: #1f2933;
      --booking-muted: #667085;
      --booking-border: #e4e7ec;
      --booking-surface: #ffffff;
      --booking-primary-soft: color-mix(in srgb, var(--booking-primary) 9%, #ffffff);
      --booking-on-primary: #ffffff;
      --booking-surface-alt: #f6f7f9;
      --booking-danger: #b42318;
      --booking-danger-bg: #fef3f2;
      --booking-danger-border: #fecdca;
      --booking-success: #067647;
      --booking-radius: 14px;
      display: block;
      color: var(--booking-text);
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
      line-height: 1.45;
      -webkit-text-size-adjust: 100%;
    }
    .card {
      border: 1px solid var(--booking-border);
      border-radius: var(--booking-radius);
      padding: 24px;
      background: var(--booking-surface);
      margin: 0 auto;
      box-sizing: border-box;
      max-width: 100%;
      box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04), 0 4px 16px rgba(16, 24, 40, 0.06);
    }
    @media (max-width: 480px) {
      .card { padding: 16px; }
    }
    hr {
      border: none;
      border-top: 1px solid var(--booking-border);
      margin: 20px 0;
    }
    
    /* Loading skeleton: mirrors the real layout so nothing jumps when data arrives. */
    .skeleton { display: block; border-radius: 8px; background: linear-gradient(90deg, #eef0f3 25%, #e2e5ea 50%, #eef0f3 75%); background-size: 200% 100%; animation: shimmer 1.4s infinite linear; }
    .sk-head { display: flex; gap: 16px; align-items: center; }
    .sk-avatar { width: 56px; height: 56px; border-radius: 12px; flex-shrink: 0; }
    .sk-lines { flex: 1; display: grid; gap: 8px; }
    .sk-line { height: 14px; }
    .sk-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; margin: 18px 0; }
    .sk-day { height: 58px; }
    .sk-slots { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
    .sk-slot { height: 44px; }
    .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
    @media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
  `;

  connectedCallback() {
    super.connectedCallback();
    // Capture early so a campaign URL is remembered even if the visitor browses before booking.
    detectSource(this.source);
    this.loadPromise = this.fetchAll();
    if (!this.disableWebmcp) this.unregisterWebMcp = registerBookingTools(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.unregisterWebMcp?.();
    this.unregisterWebMcp = undefined;
  }

  private loadPromise: Promise<void> = Promise.resolve();
  private unregisterWebMcp?: () => void;

  /** Resolves once the first load (business, services, availability) has finished, successfully or not. */
  whenReady(): Promise<void> {
    return this.loadPromise;
  }

  /** Fetch staff availability for a range without touching the widget's visible state (used by WebMCP tools). */
  async fetchAvailabilityData(start: Date, end: Date): Promise<any[]> {
    const staffIds: string[] = Array.isArray(this.selectedService?.staffMemberIds) ? this.selectedService.staffMemberIds : [];
    const timeZone = this.business?.bookingPageSettings?.businessTimeZone || 'UTC';
    const res = await this.makeApiRequest(
      `${this.apiUrl}/api/solutions/bookingBusinesses/${encodeURIComponent(this.bookingsId)}/staffAvailability`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staffIds,
          startDateTime: { dateTime: start.toISOString(), timeZone },
          endDateTime: { dateTime: end.toISOString(), timeZone },
        }),
      },
      'Agent availability fetch'
    );
    return (await res.json()).results || [];
  }

  private async makeApiRequest(url: string, options: RequestInit = {}, context: string): Promise<Response> {
    const maxRetries = 3;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await fetch(url, {
          ...options,
          signal: AbortSignal.timeout(10000) // 10 second timeout
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        return response;
      } catch (error) {
        lastError = error as Error;
        console.error(`${context} attempt ${attempt} failed:`, error);

        if (attempt < maxRetries) {
          // Wait before retry (exponential backoff)
          await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 1000));
        }
      }
    }

    throw new Error(`${context} failed after ${maxRetries} attempts: ${lastError?.message || 'Unknown error'}`);
  }

  async fetchAvailability(weekStart?: string, weekEnd?: string) {
    if (!this.selectedService || !this.business) return;

    const staffIds: string[] = Array.isArray(this.selectedService?.staffMemberIds)
      ? this.selectedService.staffMemberIds
      : [];

    const timeZone = this.business?.bookingPageSettings?.businessTimeZone || 'UTC';
    
    // Use provided dates or default to current week
    const start = weekStart ? new Date(weekStart) : new Date(this.currentWeekStart);
    const end = weekEnd ? new Date(weekEnd) : new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);

    const startDateTime = {
      dateTime: start.toISOString(),
      timeZone
    };
    const endDateTime = {
      dateTime: end.toISOString(),
      timeZone
    };

    try {
      const availRes = await this.makeApiRequest(
        `${this.apiUrl}/api/solutions/bookingBusinesses/${encodeURIComponent(this.bookingsId)}/staffAvailability`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ staffIds, startDateTime, endDateTime }),
        },
        'Staff availability fetch'
      );

      const availJson = await availRes.json();
      this.availability = availJson.results || [];

      // After fetching availability, find the nearest available date if none selected
      // Force re-selection even if a date was previously selected to ensure accuracy
      await this.selectNearestAvailableDate();
      
      // Clear any previous errors
      this.error = '';
    } catch (e) {
      const errorMessage = e instanceof Error ? e.message : 'Unknown error occurred';
      this.error = `Unable to load available appointments: ${errorMessage}`;
      console.error('Failed to fetch availability:', e);
    }
  }

  getMaximumAdvanceDate(): Date {
    // Get maximum advance from the selected service's scheduling policy
    const maxAdvanceISO = this.selectedService?.schedulingPolicy?.maximumAdvance || 'P60D'; // Default 60 days
    const maxAdvanceDays = parseISODuration(maxAdvanceISO).value; // Convert P10D to 10 (days)
    
    const today = new Date();
    const maxDate = new Date(today);
    maxDate.setDate(today.getDate() + maxAdvanceDays);
    return maxDate;
  }

  async selectNearestAvailableDate() {
    // Get maximum advance from the selected service
    const maxAdvanceISO = this.selectedService?.schedulingPolicy?.maximumAdvance || 'P60D';
    const maxAdvanceDays = parseISODuration(maxAdvanceISO).value;
    
    const today = new Date();
    
    // Check current week first
    let availableDate = this.findAvailableDateInWeek(this.currentWeekStart);
    
    if (availableDate) {
      this.selectedDate = availableDate;
      return;
    }

    // If no available date in current week, check subsequent weeks
    let weekStart = new Date(this.currentWeekStart);
    let daysChecked = 0;

    while (daysChecked < maxAdvanceDays) {
      // Move to next week
      weekStart.setDate(weekStart.getDate() + 7);
      daysChecked += 7;

      // Fetch availability for this week
      const weekEnd = new Date(weekStart.getTime() + 6 * 24 * 60 * 60 * 1000);
      await this.fetchAvailabilityForWeek(weekStart, weekEnd);

      // Check if any date in this week is available
      availableDate = this.findAvailableDateInWeek(weekStart);
      
      if (availableDate) {
        // Update current week and select the date
        this.currentWeekStart = new Date(weekStart);
        this.selectedDate = availableDate;
        return;
      }
    }

    // If no available dates found within maximum advance time
    this.error = 'No available appointments found within the booking window.';
  }

  async fetchAvailabilityForWeek(weekStart: Date, weekEnd: Date) {
    if (!this.selectedService || !this.business) return;

    const staffIds: string[] = Array.isArray(this.selectedService?.staffMemberIds)
      ? this.selectedService.staffMemberIds
      : [];

    const timeZone = this.business?.bookingPageSettings?.businessTimeZone || 'UTC';
    
    const startDateTime = {
      dateTime: weekStart.toISOString(),
      timeZone
    };
    const endDateTime = {
      dateTime: weekEnd.toISOString(),
      timeZone
    };

    try {
      const availRes = await this.makeApiRequest(
        `${this.apiUrl}/api/solutions/bookingBusinesses/${encodeURIComponent(this.bookingsId)}/staffAvailability`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ staffIds, startDateTime, endDateTime }),
        },
        'Week availability fetch'
      );

      const availJson = await availRes.json();
      this.availability = availJson.results || [];
    } catch (e) {
      const errorMessage = e instanceof Error ? e.message : 'Unknown error occurred';
      this.error = `Failed to load appointments for selected week: ${errorMessage}`;
      console.error('Failed to fetch availability for week:', e);
    }
  }

  isWeekWithinAdvanceLimit(weekStart: Date): boolean {
    const maxAdvanceDate = this.getMaximumAdvanceDate();
    // Check if the start of the week is within the advance limit
    return weekStart <= maxAdvanceDate;
  }

  getBookableSlotsForDate(date: string, slotDuration: number) {
    const minimumLeadTime = this.selectedService?.schedulingPolicy?.minimumLeadTime;
    
    return getBookableSlots(
      this.availability,
      slotDuration,
      date,
      this.business?.businessHours || [],
      minimumLeadTime
    );
  }

  findAvailableDateInWeek(weekStart: Date): string | null {
    if (!this.availability || !this.business?.businessHours) return null;

    const slotDuration = parseISODuration(this.selectedService?.defaultDuration || 'PT15M').value;
    const maxAdvanceDate = this.getMaximumAdvanceDate();
    const minimumLeadTime = this.selectedService?.schedulingPolicy?.minimumLeadTime;
    const today = new Date();

    // Check each day of the week
    for (let i = 0; i < 7; i++) {
      const date = new Date(weekStart);
      date.setDate(weekStart.getDate() + i);
      
      // Skip past dates (but allow today)
      if (date < today && date.toDateString() !== today.toDateString()) continue;
      
      // Skip dates beyond maximum advance time
      if (date > maxAdvanceDate) continue;
      const dateStr = date.toISOString().slice(0, 10);
      
      // Check if this day has business hours
      const dayOfWeek = date.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
      const hasBusinessHours = this.business.businessHours.some(
        (d: any) => d.day.toLowerCase() === dayOfWeek && d.timeSlots?.length > 0
      );

      if (!hasBusinessHours) continue;

      // Get bookable slots - getBookableSlots already handles past time filtering
      const slots = getBookableSlots(
        this.availability,
        slotDuration,
        dateStr,
        this.business?.businessHours || [],
        minimumLeadTime
      );
      
      // Filter out unavailable time slots
      const availableSlots = slots.filter((slot: any) => slot.available);

      if (availableSlots.length > 0) {
        return dateStr;
      }
    }

    return null;
  }

  async fetchAll() {
    this.loading = true;
    this.error = '';

    try {
      // 1. Fetch business info
      const businessRes = await this.makeApiRequest(
        `${this.apiUrl}/api/tasks/${encodeURIComponent(this.bookingsId)}`,
        {},
        'Business info fetch'
      );
      const businessJson = await businessRes.json();
      this.business = businessJson.result?.task;

      if (!this.business) {
        throw new Error('Business information not found');
      }

      // 2. Fetch services
      const servicesRes = await this.makeApiRequest(
        `${this.apiUrl}/api/tasks/${encodeURIComponent(this.bookingsId)}/services`,
        {},
        'Services fetch'
      );
      const servicesJson = await servicesRes.json();
      this.services = servicesJson.results || [];

      if (this.services.length === 0) {
        throw new Error('No services available for booking');
      }

      // Select the service by displayName
      this.selectedService = this.services.find(
        (s: any) => s.displayName?.toLowerCase() === this.serviceDisplayName?.toLowerCase()
      ) || this.services[0];

      // 3. Set current week to start from today
      const today = new Date();
      this.currentWeekStart = new Date(today);
      this.currentWeekStart.setHours(0, 0, 0, 0);

      // 4. Fetch initial availability and auto-select nearest available date
      await this.fetchAvailability();

    } catch (e) {
      const errorMessage = e instanceof Error ? e.message : 'Unknown error occurred';
      this.error = `Failed to load booking information: ${errorMessage}`;
      console.error('fetchAll failed:', e);
    } finally {
      this.loading = false;
    }
  }

  // Update event handler to use timestamp and staff
  handleTimeSelected(e: CustomEvent) {
    this.selectedTimestamp = e.detail.timestamp;
    this.selectedStaffIds = e.detail.staffIds || []; // Store selected staff
    this.showBookingForm = true;
    this.bringIntoView();
  }

  /** After a step change, make sure the top of the card is visible (the previous step may have scrolled far down). */
  private bringIntoView() {
    this.updateComplete.then(() => {
      const top = this.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.5) {
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
      }
    });
  }

  // Update method to clear timestamp
  handleChangeAppointment() {
    this.showBookingForm = false;
    this.selectedTimestamp = '';
    this.bringIntoView();
  }

  // Add the missing booking confirmed handler
  handleBookingConfirmed(e: CustomEvent) {
    // Handle successful booking - show confirmation screen
    console.log('Booking confirmed:', e.detail);
    
    // Store confirmation data
    this.confirmationData = e.detail;
    
    // Show confirmation screen
    this.showBookingForm = false;
    this.showConfirmation = true;
    this.bringIntoView();
  }

  // Handle when user clicks "Done" on confirmation screen
  handleBookingDone() {
    // Reset all states to start over
    this.showConfirmation = false;
    this.showBookingForm = false;
    this.selectedTimestamp = '';
    this.selectedStaffIds = [];
    this.confirmationData = null;
    
    // Optionally refresh availability
    this.fetchAvailability();
    this.bringIntoView();
  }

  private handleRetry() {
    this.isRetrying = true;
    this.retryCount++;
    
    // Reset error state
    this.error = '';
    
    // Retry the main fetch operation
    this.fetchAll().finally(() => {
      this.isRetrying = false;
    });
  }

  private handleReset() {
    this.retryCount = 0;
    this.handleRetry();
  }

  private renderError() {
    return html`
      <div class="card">
        <error-display
          title="Unable to Load Booking Information"
          .message=${this.error}
          .isRetrying=${this.isRetrying}
          .retryCount=${this.retryCount}
          .maxRetries=${this.maxRetries}
          showResetButton
          @retry=${this.handleRetry}
          @reset=${this.handleReset}>
        </error-display>
      </div>
    `;
  }

  render() {
    if (this.showConfirmation && this.confirmationData) {
      // Show confirmation screen
      return html`
        <div class="card">
          <booking-confirmation
            .appointmentData=${this.confirmationData.appointmentData}
            .result=${this.confirmationData.result}
            .customerName=${this.confirmationData.customer.name}
            .customerEmail=${this.confirmationData.customer.email}
            @booking-done=${this.handleBookingDone}>
          </booking-confirmation>
        </div>
      `;
    }

    if (this.showBookingForm && this.selectedTimestamp) {
      // Show booking form with service info at top
      return html`
        <div class="card">
          <booking-service-info
            .business=${this.business}
            .services=${[this.selectedService]}
            .icon=${this.icon}>
          </booking-service-info>
          <hr />
          <booking-form
            .selectedService=${this.selectedService}
            .selectedTimestamp=${this.selectedTimestamp}
            .selectedStaffIds=${this.selectedStaffIds || []}
            .businessName=${this.business?.displayName || ''}
            .businessTimeZone=${this.business?.bookingPageSettings?.businessTimeZone || 'Coordinated Universal Time'}
            .apiUrl=${this.apiUrl}
            .bookingsId=${this.bookingsId}
            .source=${detectSource(this.source)}
            .turnstileSiteKey=${this.turnstileSiteKey}
            @booking-confirmed=${this.handleBookingConfirmed}
            @change-appointment=${this.handleChangeAppointment}>
          </booking-form>
        </div>
      `;
    }

    if (this.loading || this.isRetrying) {
      return html`
        <div class="card" role="status" aria-live="polite" aria-busy="true">
          <span class="visually-hidden">${this.isRetrying ? `Retrying… (${this.retryCount}/${this.maxRetries})` : 'Loading available appointments…'}</span>
          <div class="sk-head" aria-hidden="true">
            <span class="skeleton sk-avatar"></span>
            <div class="sk-lines"><span class="skeleton sk-line" style="width:45%"></span><span class="skeleton sk-line" style="width:85%"></span><span class="skeleton sk-line" style="width:30%"></span></div>
          </div>
          <hr />
          <div aria-hidden="true">
            <span class="skeleton sk-line" style="width:40%; height:18px"></span>
            <div class="sk-days">${[0,1,2,3,4,5,6].map(() => html`<span class="skeleton sk-day"></span>`)}</div>
            <div class="sk-slots">${[0,1,2,3,4,5].map(() => html`<span class="skeleton sk-slot"></span>`)}</div>
          </div>
        </div>
      `;
    }
    
    if (this.error) {
      return this.renderError();
    }

    return html`
      <div class="card">
        <booking-service-info
          .business=${this.business}
          .services=${[this.selectedService]}
          .icon=${this.icon}>
        </booking-service-info>
        <hr />
        <div class="booking-container">
          <booking-date-picker
            .businessHours=${this.business?.businessHours || []}
            .availability=${this.availability}
            .timeZone=${this.business?.bookingPageSettings?.businessTimeZone || ''}
            .slotDuration=${parseISODuration(this.selectedService?.defaultDuration || 'PT15M').value}
            .selectedDate=${this.selectedDate}
            .currentWeekStart=${this.currentWeekStart}
            .loading=${this.weekLoading}
            .maximumAdvanceDate=${this.getMaximumAdvanceDate()}
            .minimumLeadTime=${this.selectedService?.schedulingPolicy?.minimumLeadTime || ''}
            @date-selected=${(e: CustomEvent) => { 
              this.selectedDate = e.detail.date; 
            }}
            @week-changed=${async (e: CustomEvent) => {
              this.currentWeekStart = new Date(e.detail.weekStart);
              this.weekLoading = true;
              try {
                await this.fetchAvailability(e.detail.weekStart, e.detail.weekEnd);
              } finally {
                this.weekLoading = false;
              }
            }}>
          </booking-date-picker>
          <booking-time-picker
            .loading=${this.weekLoading}
            .availability=${this.availability}
            .businessHours=${this.business?.businessHours || []}
            .timeZone=${this.business?.bookingPageSettings?.businessTimeZone || ''}
            .slotDuration=${parseISODuration(this.selectedService?.defaultDuration || 'PT15M').value}
            .selectedDate=${this.selectedDate}
            .maximumAdvanceDate=${this.getMaximumAdvanceDate()}
            .minimumLeadTime=${this.selectedService?.schedulingPolicy?.minimumLeadTime || ''}
            @time-selected=${this.handleTimeSelected}>
          </booking-time-picker>
        </div>
      </div>
    `;
  }
}
customElements.define('booking-card', BookingCard);