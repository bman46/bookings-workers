// Cloudflare Turnstile verification for the appointment endpoint.
// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileResult = { ok: boolean; reason?: string };

/** True when the deployment has opted in by setting the secret key. */
export function isTurnstileEnabled(env: Env): boolean {
    return Boolean(env.TURNSTILE_SECRET_KEY);
}

/**
 * Verify a token produced by the widget's Turnstile challenge. Only call when isTurnstileEnabled(env).
 * Fails closed: a missing token, a rejected token or an unreachable siteverify all reject the booking.
 */
export async function verifyTurnstile(
    env: Env,
    token: string | undefined,
    remoteIp: string | null,
): Promise<TurnstileResult> {
    if (!token) return { ok: false, reason: "missing-token" };

    const form = new FormData();
    form.append("secret", env.TURNSTILE_SECRET_KEY as string);
    form.append("response", token);
    if (remoteIp) form.append("remoteip", remoteIp);

    try {
        const res = await fetch(SITEVERIFY_URL, { method: "POST", body: form });
        if (!res.ok) return { ok: false, reason: `siteverify-http-${res.status}` };
        const outcome = (await res.json()) as { success: boolean; "error-codes"?: string[] };
        if (!outcome.success) {
            return { ok: false, reason: (outcome["error-codes"] ?? ["rejected"]).join(",") };
        }
        return { ok: true };
    } catch (e) {
        console.error("Turnstile siteverify failed:", e);
        return { ok: false, reason: "siteverify-unreachable" };
    }
}
