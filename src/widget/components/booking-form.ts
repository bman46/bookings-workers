import { LitElement, html, css } from 'lit';
import { property, state } from 'lit/decorators.js';
import './error-display';
import { parseISODuration } from '../utils/isoDuration';
import { getCustomerTimeZone, toIanaTimeZone } from '../utils/timezone';
import { loadTurnstile, type TurnstileApi } from '../utils/turnstile';

// Keep in step with USER_NOTES_LIMIT in src/worker/utils/marketingSource.ts. The worker also enforces it
// (it appends a source marker to customerNotes and truncates the customer's text to make room).
const NOTES_MAX_LENGTH = 929;

export class BookingForm extends LitElement {
  @property({ type: Object }) selectedService: any = null;
  @property({ type: String }) selectedTimestamp = '';
  @property({ type: String }) businessName = '';
  @property({ type: Array }) selectedStaffIds: string[] = [];
  @property({ type: String }) apiUrl = '';
  @property({ type: String }) bookingsId = '';
  @property({ type: String }) businessTimeZone = ''; // Add business timezone property
  @property({ type: String }) source = ''; // raw marketing source hint; the worker maps it to a canonical name
  /** Cloudflare Turnstile site key. When empty, no bot check is shown or sent. */
  @property({ type: String, attribute: 'turnstile-site-key' }) turnstileSiteKey = '';

  @state() customerName = '';
  @state() customerPhone = '';
  @state() customerEmail = '';
  @state() notes = '';
  @state() showNotes = false;
  @state() isSubmitting = false;
  @state() errors: { [key: string]: string } = {};
  @state() submitRetryCount = 0;
  @state() maxSubmitRetries = 2;
  @state() submitError = '';
  @state() showRetryDialog = false;
  @state() retryErrorMessage = '';

  private turnstileToken = '';
  private turnstileWidgetId: string | undefined;
  private turnstileApi: TurnstileApi | undefined;
  private turnstileError = '';

  static styles = css`
    :host { display: block; }
    .appointment-summary {
      display: flex;
      align-items: center;
      gap: 14px;
      background: var(--booking-primary-soft, #eef4ff);
      border: 1px solid color-mix(in srgb, var(--booking-primary, #1769ff) 25%, #fff);
      padding: 14px 16px;
      border-radius: 12px;
      margin-bottom: 24px;
    }
    .summary-icon {
      width: 40px; height: 40px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center;
      border-radius: 10px;
      background: var(--booking-primary, #1769ff);
      color: var(--booking-on-primary, #fff);
    }
    .summary-icon svg { width: 22px; height: 22px; }
    .summary-text { flex: 1; min-width: 0; }
    .appointment-summary h4 { margin: 0; font-size: 1rem; font-weight: 700; color: var(--booking-text, #1f2933); }
    .appointment-time { margin-top: 2px; font-size: 0.95rem; color: var(--booking-muted, #667085); }

    .change-button {
      flex-shrink: 0;
      min-height: 40px;
      padding: 0 14px;
      background: var(--booking-surface, #fff);
      border: 1px solid var(--booking-border, #e4e7ec);
      border-radius: 10px;
      color: var(--booking-primary, #1769ff);
      font: inherit;
      font-size: 0.9rem;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s, border-color 0.15s;
    }
    .change-button:hover { border-color: var(--booking-primary, #1769ff); background: var(--booking-primary-soft, #eef4ff); }

    .form-section { margin-bottom: 20px; }
    .form-section h4 { margin: 0 0 16px 0; font-size: 1.1rem; font-weight: 700; color: var(--booking-text, #1f2933); }
    .form-group { margin-bottom: 16px; }
    .form-group label {
      display: block;
      margin-bottom: 6px;
      font-size: 0.9rem;
      font-weight: 600;
      color: var(--booking-text, #1f2933);
    }
    .required { color: var(--booking-danger, #b42318); }
    .optional { color: var(--booking-muted, #667085); font-weight: 400; }

    .form-group input,
    .form-group textarea {
      width: 100%;
      box-sizing: border-box;
      min-height: 48px;
      padding: 12px 14px;
      border: 1px solid #cfd4dc;
      border-radius: 10px;
      background: var(--booking-surface, #fff);
      color: var(--booking-text, #1f2933);
      font-size: 1rem; /* 16px avoids iOS zoom-on-focus */
      font-family: inherit;
      transition: border-color 0.2s, box-shadow 0.2s;
    }
    .form-group input::placeholder, .form-group textarea::placeholder { color: #98a2b3; }
    .form-group input:focus,
    .form-group textarea:focus {
      outline: none;
      border-color: var(--booking-primary, #1769ff);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--booking-primary, #1769ff) 20%, transparent);
    }
    .form-group input:disabled, .form-group textarea:disabled { background: var(--booking-surface-alt, #f6f7f9); }
    .form-group.error input,
    .form-group.error textarea {
      border-color: var(--booking-danger, #b42318);
      background: var(--booking-danger-bg, #fef3f2);
    }
    .form-group.error input:focus { box-shadow: 0 0 0 3px color-mix(in srgb, var(--booking-danger, #b42318) 20%, transparent); }

    .error-message {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--booking-danger, #b42318);
      font-size: 0.85rem;
      font-weight: 500;
      margin-top: 6px;
    }
    .error-message svg { width: 14px; height: 14px; flex-shrink: 0; }

    .notes-section { margin-top: 4px; }
    .add-notes-button {
      min-height: 40px;
      background: none;
      border: none;
      color: var(--booking-primary, #1769ff);
      font: inherit;
      font-size: 0.92rem;
      font-weight: 600;
      cursor: pointer;
      padding: 0;
    }
    .add-notes-button:hover { color: var(--booking-primary-hover, #0d47a1); text-decoration: underline; }
    .notes-textarea { margin-top: 4px; }
    .notes-textarea textarea { min-height: 96px; resize: vertical; }
    .char-count { text-align: right; font-size: 0.8rem; color: var(--booking-muted, #667085); margin-top: 4px; }
    .char-count.near-limit { color: #b54708; font-weight: 600; }

    .form-group input:focus-visible,
    .form-group textarea:focus-visible { outline: none; }
    .submit-button:focus-visible,
    .change-button:focus-visible,
    .add-notes-button:focus-visible,
    .cancel-button:focus-visible {
      outline: 2px solid var(--booking-primary, #1769ff);
      outline-offset: 2px;
    }

    .turnstile:not(:empty) { margin-bottom: 12px; display: flex; justify-content: center; }
    .submit-button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-height: 50px;
      background: var(--booking-primary, #1769ff);
      color: var(--booking-on-primary, #fff);
      border: none;
      padding: 12px 24px;
      border-radius: 10px;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.2s, opacity 0.2s;
    }
    .submit-button:hover:not(:disabled) { background: var(--booking-primary-hover, #0d47a1); }
    .submit-button:disabled { opacity: 0.7; cursor: progress; }

    .loading-spinner {
      display: inline-block;
      width: 16px;
      height: 16px;
      border: 2px solid currentColor;
      border-radius: 50%;
      border-top-color: transparent;
      animation: spin 0.8s linear infinite;
      margin-right: 8px;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .loading-spinner { animation-duration: 3s; } }

    .submit-error {
      background: var(--booking-danger-bg, #fef3f2);
      border: 1px solid var(--booking-danger-border, #fecdca);
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 16px;
    }
    .submit-error-message { color: var(--booking-danger, #b42318); font-size: 0.95rem; font-weight: 700; margin-bottom: 4px; }
    .submit-error-details { color: #55160c; font-size: 0.88rem; line-height: 1.45; overflow-wrap: anywhere; }

    .overlay {
      position: fixed;
      inset: 0;
      background: rgba(16, 24, 40, 0.55);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1000;
      padding: 16px;
      box-sizing: border-box;
    }
    .retry-dialog {
      background: var(--booking-surface, #fff);
      padding: 20px;
      border-radius: 14px;
      width: 100%;
      max-width: 400px;
      box-shadow: 0 20px 40px rgba(16, 24, 40, 0.25);
    }
    .cancel-button {
      display: block;
      margin: 12px auto 0;
      min-height: 44px;
      padding: 8px 20px;
      border: 1px solid var(--booking-border, #e4e7ec);
      background: var(--booking-surface, #fff);
      color: var(--booking-text, #1f2933);
      border-radius: 10px;
      font: inherit;
      font-weight: 500;
      cursor: pointer;
    }
    .cancel-button:hover { background: var(--booking-surface-alt, #f6f7f9); }
  `;

  private formatDateTime(timestamp: string): string {
    const date = new Date(timestamp);
    const options: Intl.DateTimeFormatOptions = {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    };
    return date.toLocaleDateString('en-US', options);
  }

  private formatAppointmentDate(timestamp: string): string {
    const appointmentDate = new Date(timestamp);
    const today = new Date();
    
    // Reset time to compare dates only
    const todayDateOnly = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const appointmentDateOnly = new Date(appointmentDate.getFullYear(), appointmentDate.getMonth(), appointmentDate.getDate());
    
    // Calculate the difference in days
    const timeDifference = appointmentDateOnly.getTime() - todayDateOnly.getTime();
    const dayDifference = Math.round(timeDifference / (1000 * 60 * 60 * 24));
    
    // Format the month and day
    const options: Intl.DateTimeFormatOptions = {
      month: 'short',
      day: 'numeric'
    };
    const monthDay = appointmentDateOnly.toLocaleDateString('en-US', options);
    
    if (dayDifference === 0) {
      return `Today, ${monthDay}`;
    } else if (dayDifference === 1) {
      return `Tomorrow, ${monthDay}`;
    }
    
    // For other days, show the full weekday format
    const fullOptions: Intl.DateTimeFormatOptions = {
      weekday: 'long',
      month: 'short',
      day: 'numeric'
    };
    
    return appointmentDateOnly.toLocaleDateString('en-US', fullOptions);
  }

  protected updated() {
    this.mountTurnstile();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this.turnstileWidgetId) this.turnstileApi?.remove(this.turnstileWidgetId);
    this.turnstileWidgetId = undefined;
  }

  /** Render the Turnstile challenge once the container exists. Interaction-only: usually invisible. */
  private async mountTurnstile() {
    if (!this.turnstileSiteKey || this.turnstileWidgetId) return;
    const container = this.renderRoot.querySelector<HTMLElement>('#turnstile');
    if (!container) return;
    this.turnstileWidgetId = 'pending'; // guard against double mounting while the script loads
    try {
      this.turnstileApi = await loadTurnstile();
      this.turnstileWidgetId = this.turnstileApi.render(container, {
        sitekey: this.turnstileSiteKey,
        appearance: 'interaction-only',
        callback: (token: string) => { this.turnstileToken = token; this.turnstileError = ''; },
        'expired-callback': () => { this.turnstileToken = ''; },
        'error-callback': () => { this.turnstileToken = ''; this.turnstileError = 'Verification failed. Please reload the page and try again.'; },
      });
    } catch (e) {
      this.turnstileWidgetId = undefined;
      this.turnstileError = e instanceof Error ? e.message : 'Verification unavailable';
      this.requestUpdate();
    }
  }

  /** Take the current single-use token (waiting briefly if the challenge is still running) and start a fresh challenge. */
  private async takeTurnstileToken(): Promise<string | undefined> {
    if (!this.turnstileSiteKey) return undefined;
    const deadline = Date.now() + 20000;
    while (!this.turnstileToken && !this.turnstileError && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 100));
    }
    const token = this.turnstileToken;
    if (!token) throw Object.assign(new Error(this.turnstileError || 'Verification is not ready yet. Please try again in a moment.'), { noRetry: true });
    this.turnstileToken = '';
    if (this.turnstileWidgetId && this.turnstileWidgetId !== 'pending') this.turnstileApi?.reset(this.turnstileWidgetId);
    return token;
  }

  /**
   * Pre-fill the form (used by the WebMCP fill_booking_form tool). Never submits: the customer reviews and confirms.
   * Anything the customer has already typed is kept, and values that would fail validation are reported, not entered.
   */
  prefill(values: { name?: string; phone?: string; email?: string; notes?: string }) {
    const filled: string[] = [];
    const notFilled: { field: string; reason: string }[] = [];
    const skip = (field: string, reason: string) => notFilled.push({ field, reason });

    const name = values.name?.trim();
    if (name) {
      if (this.customerName.trim()) skip('name', 'the customer already entered it');
      else { this.customerName = name.slice(0, 100); filled.push('name'); }
    }

    if (values.phone) {
      const digits = values.phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      if (this.customerPhone.trim()) skip('phone', 'the customer already entered it');
      else if (digits.length !== 10) skip('phone', 'needs 10 digits');
      else { this.customerPhone = this.formatPhoneNumber(digits); filled.push('phone'); }
    }

    const email = values.email?.trim();
    if (email) {
      if (this.customerEmail.trim()) skip('email', 'the customer already entered it');
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) skip('email', 'not a valid email address');
      else { this.customerEmail = email.slice(0, 254); filled.push('email'); }
    }

    const notes = values.notes?.trim();
    if (notes) {
      if (this.notes.trim()) skip('notes', 'the customer already entered it');
      else { this.notes = notes.slice(0, NOTES_MAX_LENGTH); this.showNotes = true; filled.push('notes'); }
    }
    return { filled, notFilled };
  }

  private validateForm(): boolean {
    this.errors = {};
    let isValid = true;

    // Validate name - now required
    if (!this.customerName.trim()) {
      this.errors.name = 'Name is required';
      isValid = false;
    }

    // Validate phone - required
    if (!this.customerPhone.trim()) {
      this.errors.phone = 'Phone number is required';
      isValid = false;
    } else {
      // The field is masked to a 10-digit US number, so require all 10 digits.
      if (this.customerPhone.replace(/\D/g, '').length !== 10) {
        this.errors.phone = 'Please enter a 10-digit phone number';
        isValid = false;
      }
    }

    // Email - now required
    if (!this.customerEmail.trim()) {
      this.errors.email = 'Email is required';
      isValid = false;
    } else {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(this.customerEmail)) {
        this.errors.email = 'Please enter a valid email address';
        isValid = false;
      }
    }

    this.requestUpdate();
    if (!isValid) {
      const firstInvalid = this.errors.name ? 'name' : this.errors.phone ? 'phone' : 'email';
      this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>('#' + firstInvalid)?.focus());
    }
    return isValid;
  }

  private async makeApiRequest(url: string, options: RequestInit = {}, context: string, maxRetries = 3): Promise<Response> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await fetch(url, {
          ...options,
          signal: AbortSignal.timeout(15000) // 15 second timeout for booking submission
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          const err = new Error(errorData.error || `HTTP ${response.status}: ${response.statusText}`);
          // A rejected bot check is final: the token is spent, so the same request can never pass on retry.
          if (response.status === 403) (err as any).noRetry = true;
          throw err;
        }

        return response;
      } catch (error) {
        lastError = error as Error;
        console.error(`${context} attempt ${attempt} failed:`, error);

        const errorMessage = lastError.message;
        if (attempt < maxRetries && !errorMessage.includes('400') && !(lastError as any).noRetry) {
          // Don't retry on client errors (400 range)
          await new Promise(resolve => setTimeout(resolve, Math.pow(2, attempt) * 1000));
        } else {
          break;
        }
      }
    }

    throw lastError || new Error(`${context} failed after ${maxRetries} attempts`);
  }

  private async handleSubmit(e: Event) {
    e.preventDefault();
    
    if (!this.validateForm()) {
      return;
    }

    this.isSubmitting = true;
    this.submitError = '';

    try {
      // Bot check: a fresh single-use Turnstile token for every attempt (a no-op when no site key is set).
      const turnstileToken = await this.takeTurnstileToken();

      // Calculate end time based on service duration
      const startDateTime = new Date(this.selectedTimestamp);
      const serviceDuration = this.selectedService?.defaultDuration || 'PT15M';
      
      const duration = parseISODuration(serviceDuration);
      let durationMs = 0;
      
      switch (duration.unit) {
        case 'minutes':
          durationMs = duration.value * 60 * 1000;
          break;
        case 'hours':
          durationMs = duration.value * 60 * 60 * 1000;
          break;
        case 'days':
          durationMs = duration.value * 24 * 60 * 60 * 1000;
          break;
        case 'seconds':
          durationMs = duration.value * 1000;
          break;
        default:
          console.warn("Failing over to default");
          durationMs = 15 * 60 * 1000;
      }
      
      const endDateTime = new Date(startDateTime.getTime() + durationMs);

      // Use business timezone - convert to IANA format for JavaScript operations
      const businessTimeZone = this.businessTimeZone || 'UTC';
      const businessIanaTimeZone = toIanaTimeZone(businessTimeZone);
      const customerTimeZone = getCustomerTimeZone();

      // Convert UTC times to business timezone using toLocaleString
      const formatDateTimeForTimeZone = (utcDate: Date, timeZone: string) => {
        try {
          return utcDate.toLocaleString('sv-SE', {
            timeZone: timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
          }).replace(' ', 'T');
        } catch (error) {
          console.error('Error formatting datetime for timezone:', timeZone, error);
          // Fallback to UTC
          return utcDate.toISOString().slice(0, 19);
        }
      };
      
      const appointmentData = {
        serviceId: this.selectedService?.id,
        staffMemberIds: this.selectedStaffIds.length > 0
          ? this.selectedStaffIds
          : (this.selectedService?.staffMemberIds || []),
        startDateTime: {
          dateTime: formatDateTimeForTimeZone(startDateTime, businessIanaTimeZone),
          timeZone: businessTimeZone // Keep original format for API
        },
        endDateTime: {
          dateTime: formatDateTimeForTimeZone(endDateTime, businessIanaTimeZone),
          timeZone: businessTimeZone // Keep original format for API
        },
        isCustomerAllowedToManageBooking: true,
        optOutOfCustomerEmail: false,
        isSelfServiceEnabled: true,
        customerNotes: this.notes.trim(),
        serviceNotes: this.notes.trim() ? 'Customer note: ' + this.notes.trim() : '',
        ...(this.source ? { source: this.source } : {}),
        ...(turnstileToken ? { turnstileToken } : {}),
        customers: [
          {
            name: this.customerName,
            emailAddress: this.customerEmail,
            phone: this.customerPhone.replace(/\D/g, ''),
            customQuestionAnswers: [],
            timeZone: customerTimeZone,
          }
        ]
      };

      console.log('Appointment data:', appointmentData);
      console.log('Business timezone (original):', businessTimeZone);
      console.log('Business timezone (IANA):', businessIanaTimeZone);
      console.log('Customer timezone:', customerTimeZone);

      const response = await this.makeApiRequest(
        `${this.apiUrl}/api/solutions/bookingBusinesses/${encodeURIComponent(this.bookingsId)}/appointments`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(appointmentData)
        },
        'Appointment booking',
        // The token is single-use, so an in-place retry could never pass. Retries go through the dialog, with a new token.
        this.turnstileSiteKey ? 1 : 3
      );

      const result = await response.json();
      console.log('Appointment created successfully:', result);

      // Reset retry count and errors on success
      this.submitRetryCount = 0;
      this.submitError = '';

      // Dispatch booking confirmed event
      this.dispatchEvent(new CustomEvent('booking-confirmed', {
        detail: {
          appointmentData,
          result,
          service: this.selectedService,
          timestamp: this.selectedTimestamp,
          staffIds: this.selectedStaffIds,
          customer: {
            name: this.customerName,
            phone: this.customerPhone,
            email: this.customerEmail,
            notes: this.notes || null,
            timeZone: customerTimeZone
          }
        },
        bubbles: true,
        composed: true
      }));

    } catch (error) {
      console.error('Booking failed:', error);
      
      const errorMessage = error instanceof Error ? error.message : 'An unexpected error occurred';
      
      // Check if we can retry
      if (this.submitRetryCount < this.maxSubmitRetries && !errorMessage.includes('400') && !(error as any)?.noRetry) {
        this.showRetryPrompt(errorMessage);
      } else {
        // Show final error message
        this.submitError = errorMessage;
        this.isSubmitting = false;
      }
    }
  }

  private showRetryPrompt(errorMessage: string) {
    this.retryErrorMessage = errorMessage;
    this.showRetryDialog = true;
    this.isSubmitting = false;
    this.updateComplete.then(() => (this.renderRoot.querySelector('.cancel-button') as HTMLElement | null)?.focus());
  }

  private handleRetryConfirm() {
    this.showRetryDialog = false;
    this.submitRetryCount++;
    
    // Retry after a delay
    const retryDelay = Math.pow(2, this.submitRetryCount) * 1000;
    setTimeout(() => {
      const fakeEvent = new Event('submit');
      this.handleSubmit(fakeEvent);
    }, retryDelay);
  }

  private handleRetryCancel() {
    this.showRetryDialog = false;
    this.submitError = this.retryErrorMessage;
  }

  private clearError() {
    this.submitError = '';
  }

  private handleChangeAppointment() {
    this.dispatchEvent(new CustomEvent('change-appointment', {
      bubbles: true,
      composed: true
    }));
  }

  private toggleNotes() {
    this.showNotes = !this.showNotes;
  }

  private handlePhoneInput(e: Event) {
    const input = e.target as HTMLInputElement;
    const cursorPosition = input.selectionStart || 0;
    const oldValue = this.customerPhone;
    const rawInput = input.value;
    
    // Only allow digits - remove any non-digit characters immediately
    const digitsOnly = rawInput.replace(/\D/g, '');
    const newValue = this.formatPhoneNumber(digitsOnly);
    
    this.customerPhone = newValue;
    
    // Clear error if it exists
    if (this.errors.phone) delete this.errors.phone;
    
    // Better cursor position handling
    this.updateComplete.then(() => {
      let newCursorPosition = cursorPosition;
      
      // If we're deleting (new value is shorter), maintain cursor position
      if (newValue.length < oldValue.length) {
        // Don't move cursor when deleting
        newCursorPosition = Math.min(cursorPosition, newValue.length);
      } else if (newValue.length > rawInput.length) {
        // If formatting added characters, adjust cursor forward
        const formatCharsAdded = newValue.length - rawInput.length;
        newCursorPosition = cursorPosition + formatCharsAdded;
      }
      
      // Ensure cursor doesn't go past the end
      newCursorPosition = Math.min(newCursorPosition, newValue.length);
      
      // Don't place cursor on formatting characters
      if (newCursorPosition > 0) {
        const charAtCursor = newValue[newCursorPosition - 1];
        if (charAtCursor === '(' || charAtCursor === ')' || charAtCursor === ' ' || charAtCursor === '-') {
          // Move cursor to next digit position
          for (let i = newCursorPosition; i < newValue.length; i++) {
            if (/\d/.test(newValue[i])) {
              newCursorPosition = i + 1;
              break;
            }
          }
        }
      }
      
      input.setSelectionRange(newCursorPosition, newCursorPosition);
    });
  }

  private handlePhoneKeydown(e: KeyboardEvent) {
    const input = e.target as HTMLInputElement;
    const cursorPosition = input.selectionStart || 0;
    
    // Handle backspace specially
    if (e.key === 'Backspace') {
      // If cursor is on a formatting character, move it to delete the previous digit
      if (cursorPosition > 0) {
        const charBefore = this.customerPhone[cursorPosition - 1];
        if (charBefore === ')' || charBefore === ' ' || charBefore === '-') {
          // Find the previous digit and remove it
          let digitsOnly = this.customerPhone.replace(/\D/g, '');
          if (digitsOnly.length > 0) {
            digitsOnly = digitsOnly.slice(0, -1);
            this.customerPhone = this.formatPhoneNumber(digitsOnly);
            
            // Position cursor after the last digit
            this.updateComplete.then(() => {
              const newFormatted = this.customerPhone;
              let newCursorPos = newFormatted.length;
              
              // Find the last digit position
              for (let i = newFormatted.length - 1; i >= 0; i--) {
                if (/\d/.test(newFormatted[i])) {
                  newCursorPos = i + 1;
                  break;
                }
              }
              
              input.setSelectionRange(newCursorPos, newCursorPos);
            });
            
            // Clear error if it exists
            if (this.errors.phone) delete this.errors.phone;
          }
          e.preventDefault();
          return;
        }
      }
    }
    
    // Allow: backspace, delete, tab, escape, enter, home, end, left, right arrow keys
    const allowedKeys = [
      'Backspace', 'Delete', 'Tab', 'Escape', 'Enter', 'Home', 'End', 
      'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'
    ];
    
    // Allow Ctrl+A, Ctrl+C, Ctrl+V, Ctrl+X, Ctrl+Z
    if (e.ctrlKey || e.metaKey) {
      return;
    }
    
    // Allow special keys
    if (allowedKeys.includes(e.key)) {
      return;
    }
    
    // Only allow digits
    if (!/^\d$/.test(e.key)) {
      e.preventDefault();
    }
  }

  private formatPhoneNumber(value: string): string {
    // Remove all non-digit characters
    const cleaned = value.replace(/\D/g, '');
    
    // Limit to 10 digits
    const limited = cleaned.slice(0, 10);
    
    // Format based on length
    if (limited.length >= 6) {
      return `(${limited.slice(0, 3)}) ${limited.slice(3, 6)}-${limited.slice(6)}`;
    } else if (limited.length >= 3) {
      return `(${limited.slice(0, 3)}) ${limited.slice(3)}`;
    } else if (limited.length > 0) {
      return limited;
    }
    
    return '';
  }

  render() {
    return html`
      <!-- Appointment Summary -->
      <div class="appointment-summary">
        <div class="summary-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M19,4H18V2H16V4H8V2H6V4H5A2,2 0 0,0 3,6V20A2,2 0 0,0 5,22H19A2,2 0 0,0 21,20V6A2,2 0 0,0 19,4M19,20H5V10H19V20M19,8H5V6H19V8Z"/></svg>
        </div>
        <div class="summary-text">
          <h4>${this.formatAppointmentDate(this.selectedTimestamp)}</h4>
          <div class="appointment-time">${new Date(this.selectedTimestamp).toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
          })}</div>
        </div>
        <button type="button" class="change-button" @click=${this.handleChangeAppointment}>
          Change
        </button>
      </div>

      <!-- Error Display -->
      ${this.submitError ? html`
        <div class="submit-error" role="alert">
          <div class="submit-error-message">Booking Failed</div>
          <div class="submit-error-details">
            ${this.submitError}
            <br><br>
            Please check your information and try again, or contact support if the problem persists.
          </div>
        </div>
      ` : ''}

      <!-- Customer Details Form -->
      <form novalidate @submit=${this.handleSubmit}>
        <div class="form-section">
          <h4>Enter Details</h4>
          
          <div class="form-group ${this.errors.name ? 'error' : ''}">
            <label for="name">Name <span class="required">*</span></label>
            <input
              type="text"
              id="name"
              name="name"
              autocomplete="name"
              aria-required="true"
              aria-invalid=${this.errors.name ? 'true' : 'false'}
              aria-describedby=${this.errors.name ? 'name-error' : ''}
              .value=${this.customerName}
              @input=${(e: Event) => {
                this.customerName = (e.target as HTMLInputElement).value;
                if (this.errors.name) delete this.errors.name;
                if (this.submitError) this.clearError();
              }}
              placeholder="Full name"
              ?disabled=${this.isSubmitting}
            />
            ${this.errors.name ? html`<div class="error-message" id="name-error" role="alert"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M13,17H11V15H13V17M13,13H11V7H13V13Z"/></svg>${this.errors.name}</div>` : ''}
          </div>

          <div class="form-group ${this.errors.phone ? 'error' : ''}">
            <label for="phone">Phone Number <span class="required">*</span></label>
            <input
              type="tel"
              id="phone"
              name="phone"
              autocomplete="tel-national"
              inputmode="tel"
              aria-required="true"
              aria-invalid=${this.errors.phone ? 'true' : 'false'}
              aria-describedby=${this.errors.phone ? 'phone-error' : ''}
              .value=${this.customerPhone}
              @input=${(e: Event) => {
                this.handlePhoneInput(e);
                if (this.submitError) this.clearError();
              }}
              @keydown=${this.handlePhoneKeydown}
              placeholder="(555) 123-4567"
              maxlength="14"
              ?disabled=${this.isSubmitting}
            />
            ${this.errors.phone ? html`<div class="error-message" id="phone-error" role="alert"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M13,17H11V15H13V17M13,13H11V7H13V13Z"/></svg>${this.errors.phone}</div>` : ''}
          </div>

          <div class="form-group ${this.errors.email ? 'error' : ''}">
            <label for="email">Email <span class="required">*</span></label>
            <input
              type="email"
              id="email"
              name="email"
              autocomplete="email"
              aria-required="true"
              aria-invalid=${this.errors.email ? 'true' : 'false'}
              aria-describedby=${this.errors.email ? 'email-error' : ''}
              .value=${this.customerEmail}
              @input=${(e: Event) => {
                this.customerEmail = (e.target as HTMLInputElement).value;
                if (this.errors.email) delete this.errors.email;
                if (this.submitError) this.clearError();
              }}
              placeholder="you@example.com"
              ?disabled=${this.isSubmitting}
            />
            ${this.errors.email ? html`<div class="error-message" id="email-error" role="alert"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12,2A10,10 0 0,0 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M13,17H11V15H13V17M13,13H11V7H13V13Z"/></svg>${this.errors.email}</div>` : ''}
          </div>

          <div class="notes-section">
            ${!this.showNotes ? html`
              <button type="button" class="add-notes-button" @click=${this.toggleNotes}>
                + Add a note
              </button>
            ` : html`
              <div class="form-group notes-textarea">
                <label for="notes">Notes <span class="optional">(optional)</span></label>
                <textarea
                  id="notes"
                  .value=${this.notes}
                  @input=${(e: Event) => {
                    this.notes = (e.target as HTMLTextAreaElement).value;
                    if (this.submitError) this.clearError();
                  }}
                  placeholder="Anything we should know before your visit?"
                  maxlength=${NOTES_MAX_LENGTH}
                  aria-describedby="notes-count"
                  ?disabled=${this.isSubmitting}
                ></textarea>
                <div id="notes-count" class="char-count ${this.notes.length >= NOTES_MAX_LENGTH - 50 ? 'near-limit' : ''}">
                  ${this.notes.length}/${NOTES_MAX_LENGTH}
                </div>
              </div>
            `}
          </div>
        </div>

        ${this.turnstileSiteKey ? html`<div id="turnstile" class="turnstile"></div>` : ''}
        <button type="submit" class="submit-button" ?disabled=${this.isSubmitting}>
          ${this.isSubmitting ? html`<span class="loading-spinner"></span>` : ''}
          ${this.isSubmitting ? 'Confirming…' : 'Confirm booking'}
        </button>
      </form>

      <!-- Retry Dialog -->
      ${this.showRetryDialog ? html`
        <div class="overlay" @click=${(e: Event) => { if (e.target === e.currentTarget) this.handleRetryCancel(); }} @keydown=${(e: KeyboardEvent) => { if (e.key === 'Escape') this.handleRetryCancel(); }}>
          <div class="retry-dialog" role="dialog" aria-modal="true" aria-label="Booking failed">
            <error-display
              title="Booking Failed"
              .message=${this.retryErrorMessage}
              .retryCount=${this.submitRetryCount}
              .maxRetries=${this.maxSubmitRetries}
              retryButtonText="Try Again"
              @retry=${this.handleRetryConfirm}>
            </error-display>
            <button type="button" class="cancel-button" @click=${this.handleRetryCancel}>
              Cancel
            </button>
          </div>
        </div>
      ` : ''}
    `;
  }
}

customElements.define('booking-form', BookingForm);