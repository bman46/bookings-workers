import { Bool, OpenAPIRoute, Str } from "chanfana";
import { z } from "zod";
import { type AppContext } from "../types/service";
import { requestMicrosoftGraphJwt } from "../utils/microsoftAuth";
import { AppointmentObject } from "../types/appointment";
import { composeCustomerNotes, resolveSourceName } from "../utils/marketingSource";
import { isTurnstileEnabled, verifyTurnstile } from "../utils/turnstile";

// The widget may add a raw `source` hint (e.g. from ?source=facebook). It is resolved to a canonical name and
// written into customerNotes below; it is never forwarded to Microsoft Graph.
const AppointmentRequest = AppointmentObject.extend({
    source: z.string().max(100).optional(),
    // Cloudflare Turnstile token from the widget. Verified here (when TURNSTILE_SECRET_KEY is set) and never forwarded.
    turnstileToken: z.string().max(2048).optional(),
});

export class AppointmentCreate extends OpenAPIRoute {
    schema = {
        tags: ["appointments"],
        summary: "Create a new appointment for a bookingBusinesses by slug",
        request: {
            params: z.object({
                bookingBusinessesSlug: Str({ description: "bookingBusinesses slug", example: "test@test.com" }),
            }),
            body: {
                content: {
                    "application/json": {
                        schema: AppointmentRequest,
                    },
                },
            },
        },
        responses: {
            "201": {
                description: "Appointment created successfully",
                content: {
                    "application/json": {
                        schema: z.object({
                            success: Bool(),
                            results: AppointmentObject,
                        }),
                    },
                },
            },
            "400": {
                description: "Bad request - invalid appointment data",
                content: {
                    "application/json": {
                        schema: z.object({
                            success: Bool(),
                            error: Str(),
                        }),
                    },
                },
            },
            "403": {
                description: "Turnstile verification failed (only when TURNSTILE_SECRET_KEY is configured)",
                content: {
                    "application/json": {
                        schema: z.object({
                            success: Bool(),
                            error: Str(),
                        }),
                    },
                },
            },
            "404": {
                description: "bookingBusinesses not found",
                content: {
                    "application/json": {
                        schema: z.object({
                            success: Bool(),
                            error: Str(),
                        }),
                    },
                },
            },
        },
    };

    async handle(c: AppContext) {
        // Get validated data
        const data = await this.getValidatedData<typeof this.schema>();
        const { bookingBusinessesSlug } = data.params;
        const { source, turnstileToken, ...appointmentFields } = data.body;

        // Bot check first, before any Microsoft Graph call. Off unless TURNSTILE_SECRET_KEY is set.
        if (isTurnstileEnabled(c.env)) {
            const check = await verifyTurnstile(c.env, turnstileToken, c.req.header("CF-Connecting-IP") ?? null);
            if (!check.ok) {
                console.warn("Turnstile rejected a booking:", check.reason);
                return Response.json(
                    { success: false, error: "Verification failed. Please refresh and try again." },
                    { status: 403 },
                );
            }
        }
        const sourceName = resolveSourceName(source, c.env);
        const appointmentData = {
            ...appointmentFields,
            customerNotes: composeCustomerNotes(appointmentFields.customerNotes, sourceName),
            // serviceNotes can be emailed to the customer: never carry a source marker there.
            ...(appointmentFields.serviceNotes !== undefined
                ? { serviceNotes: composeCustomerNotes(appointmentFields.serviceNotes, null) }
                : {}),
        };

        console.log("Creating appointment for bookingBusinessesSlug:", bookingBusinessesSlug);
        console.log("data: ", appointmentData, "source:", sourceName);

        // Fetch from MSFT graph API
        const jwt = await requestMicrosoftGraphJwt(c.env);

        const response = await fetch(
            `https://graph.microsoft.com/v1.0/solutions/bookingBusinesses/${encodeURIComponent(bookingBusinessesSlug)}/appointments`,
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${jwt}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(appointmentData),
            },
        );

        if (!response.ok) {
            const errorBody = await response.text();
            console.error("Graph API error:", errorBody);
            
            const status = response.status;
            const errorMessage = status === 404 ? "BookingBusiness not found" : "Failed to create appointment";
            
            return Response.json(
                {
                    success: false,
                    error: errorMessage,
                    details: errorBody,
                },
                {
                    status: status,
                },
            );
        }

        const appointmentResponseData = await response.json();

        const parseResult = AppointmentObject.safeParse(appointmentResponseData);

        if (!parseResult.success) {
            console.error("Invalid response format:", parseResult.error);
            console.error("Expected schema vs actual data mismatch");
            return Response.json(
                {
                    success: false,
                    error: "Invalid response format from Microsoft Graph API",
                    details: parseResult.error.issues,
                },
                { status: 500 }
            );
        }

        const appointmentResponse = parseResult.data;

        return Response.json(
            {
                success: true,
                results: appointmentResponse,
            },
            {
                status: 201,
            },
        );
    }
}