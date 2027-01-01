# 预约与可用时间 / Booking and availability

RendeLoom separates a reusable appointment link from a group date poll. A single account can keep several appointment types and one recurring set of personal hours. Existing confirmed appointments keep their agreed time, title, location, description and time zone when a link or the personal-hours rules change. Rescheduling retains the existing agreed event content, duration and buffers while choosing a new available time.

## Rules

- Weekly hours use the organizer's IANA time zone, Sunday through Saturday. Each day accepts up to eight non-overlapping windows. Split overnight hours between the two local dates. Adjacent windows are treated as a continuous interval. A date exception replaces that entire date's weekly hours; an empty exception closes the date.
- Slots use a configurable 5–120 minute grid. Appointment length and the buffers before/after it represent elapsed minutes. The whole reserved interval, including both buffers, must be available. Touching interval endpoints do not overlap.
- Dates and times shown to guests can be converted into their local time zone. During clock changes, nonexistent times are not offered. Repeated local times are distinct options with different UTC offsets.
- Links offer a configurable rolling 1–180 day horizon (counting the current organizer-local date) and minimum advance notice. Each type may have a daily cap; a zero cap means no per-day limit. Availability queries accept up to 14 host-local dates. Confirmed appointments across the same organizer's types, finalized single/series meetings that the organizer created, and private busy periods reserve personal time. A team member is not treated as an attendee merely because they can view a workspace.
- Appointment confirmation rechecks current rules, occupancy and limits in one database write. Previously displayed availability is not itself a reservation.

The organizer sees the guest's supplied contact details and note. People opening a public appointment link see available slots, not the identities or private details of other bookings. Contact details are not verified. Appointment links do not send email or SMS, connect to external calendar accounts, or take payments.

For a holiday or temporary opening schedule, use **Set a date range** in Specific dates. Choose the first and last date in your schedule’s time zone. The preview counts additions, replacements and unchanged days. Existing exceptions are preserved unless you choose to replace them. **Restore weekly hours** removes the selected exceptions entirely. Applying changes the draft; saving publishes the updated hours. Confirmed bookings retain their agreed times.

When booking or rescheduling, the date range opens a native date field bounded by the host’s current booking window. Go directly to a chosen host-local date or browse by week. A direct jump requests the seven-day window beginning on that date, including dates with no available times. If the host’s range or time zone has changed, the updated range is shown for a new choice. The existing guest or owner authorization is reused for rescheduling, and choosing a date only loads availability.

## Civil time and personal hours

The calendar and booking engine share the [IANA rules shipped with the application](TIME-ZONES.md) from January 1, 2020 (inclusive) to January 1, 2040 (exclusive), measured in UTC. Outside that interval they use the time-zone data available to the runtime. A local date maps to zero or more UTC intervals, not a presumed 24 hours. Each process keeps at most 256 immutable date/zone entries. Only public UTC offsets and interval boundaries are shared. Weekly hours, exception dates, booking limits, occupied periods and event contents are computed per request. An update to the bundled rules takes effect when the new application is deployed; previously confirmed UTC instants do not change.

## First use and receipt

If no personal availability profile exists, the first appointment type may initialize the organizer's browser-selected time zone; otherwise it defaults to UTC. A previously configured profile is never replaced by creating another type.

Booking-link edits can be continued after visiting availability or booking records, or switching languages within the same signed-in tab. Save or explicitly discard the changes before leaving that browser session. In a secure browser context with Web Crypto digest support, the create form uses an optional operation key to recover the original link on an explicit retry after an unknown response. Browsers without digest support use the ordinary create request and review the latest saved links before another creation. Public installations should use HTTPS.

A visitor does not need to create an account. Each booking uses a private 256-bit browser-generated key. Keep the confirmation's management link privately: it authorizes reading the appointment, cancelling it and downloading its calendar record. If a confirmation response was interrupted, the same key can check for the original receipt without creating another reservation. Repeating the original booking request with the same key and data returns the existing record. Cancellation is idempotent and releases the interval before the appointment ends. Completed appointments retain their confirmed record. Reschedule a future confirmed appointment directly from its management page. Both the organizer and the original key holder can select another available time. The existing slot remains held until the replacement succeeds atomically; a rejected request leaves the original appointment unchanged. The new slot is checked against the current schedule, grid, advance notice, horizon and daily cap, while the original duration, buffers and agreed event details are retained. Closing or archiving a link stops new reservations but does not remove the ability to manage and reschedule an already confirmed future reservation.

## Private busy periods

Use the private busy-period page to reserve time for commitments outside RendeLoom. A single interval can be repeated every 1–12 weeks, up to 53 occurrences, with the complete interval set within 366 days before/after creation. Repetitions retain the same local start/end clock in the selected time zone; ambiguous or nonexistent recurrence endpoints are rejected rather than guessed. Rules have optimistic versions, and all occurrences are written together. New or updated busy periods are rejected if they overlap existing busy periods, confirmed appointments or finalized meetings belonging to the same creator. Removing a busy rule frees only its own intervals. Only the account owner sees the private label and details; public booking pages simply omit occupied slots.

## Clearing guest details

The organizer can clear the guest name, contact and note from a cancelled appointment or one that has ended. This overwrites the active booking record's guest fields and revokes the guest's private management access. It retains the non-personal appointment history, status, stable calendar UID and a one-way key digest to prevent an old request from creating a new reservation. A previously issued key cannot recover the guest details or replay the booking after erasure. Existing database backups should follow the deployment's retention and deletion practices; the active application does not retrieve erased fields from backup snapshots.

## HTTP integration

All endpoints are relative to the deployed site. Mutating requests use JSON and same-origin protections. The ordinary account session controls host operations.

| Endpoint | Access and purpose |
| --- | --- |
| GET, PUT /api/availability | Signed-in owner; weekly windows, date exceptions, time zone and optimistic version |
| GET, POST /api/appointment-types | Signed-in owner; list and create reusable appointment links |
| GET, PUT, DELETE /api/appointment-types/:id | Signed-in owner; read, edit or archive, without erasing previous appointments |
| GET /api/book/:id?from=YYYY-MM-DD&days=7 | Public link; booked intervals filtered from UTC slots for the requested host-local dates |
| POST /api/book/:id | Guest name, contact, optional note, exact UTC start and a 64-character lowercase hexadecimal key |
| POST /api/book/:id/receipt | Key-only receipt lookup; no booking is created |
| GET /api/bookings?status=all&limit=100&offset=0 | Signed-in owner; paginated records |
| GET /api/bookings?view=upcoming | Signed-in owner; upcoming, past, cancelled or all records, with optional type, local dates and cursor |
| POST /api/bookings?view=all | Same filters and ordering. Send `{"guestSearch":"…" }` in the JSON body to search guest names and contact details across all matching pages. |
| GET, POST /api/bookings/report | Signed-in owner; counts and confirmed duration for the entire applied booking selection, plus a bounded breakdown by appointment type. Accepts the same `view`, `asOf`, `typeId`, inclusive `from/to/timezone` and POST guest search body as the modern list. No `limit` or `cursor`. |
| GET /api/bookings/:id | Signed-in owner; individual record |
| POST /api/bookings/:id/access | Original guest key; private record |
| POST /api/bookings/:id/cancel | Signed-in owner or original guest key |
| POST /api/bookings/:id/options | Owner or original guest key; current rescheduling candidates, excluding the appointment itself |
| POST /api/bookings/:id/reschedule | Owner or original guest key; exact new UTC start and current sequence, atomic replacement |
| DELETE /api/bookings/:id/guest | Owner only, cancelled or ended; clear private guest details and revoke the old key |
| GET, POST /api/busy-blocks | Owner only; list and create a private time-block rule |
| GET, PUT, DELETE /api/busy-blocks/:id | Owner only; inspect occurrences, edit or remove a versioned rule |
| GET, POST /api/bookings/:id/calendar.ics | Owner GET or guest POST with original key; UTF-8 iCalendar download |
| GET /api/calendar, /api/calendar.ics?from=YYYY-MM-DD&to=YYYY-MM-DD&timezone=... | Signed-in owner; aggregate confirmed commitments (exclusive end date, 1–62 days, up to 5,000 events; includes private busy periods) |
| GET /api/calendar/invitations/{polls,series}/:id?revision=N | Matching signed-in account; compare current open invitation candidates with the account's occupied intervals, returning only candidate IDs, overlap flags, revision and check time |

For an authenticated appointment-link creation, an optional `creationKey` binds the request to its original settings and explicit initial time zone. Use `newAppointmentCreationKey(payload)` from [appointment-creation-key.js](../public/appointment-creation-key.js) with Web Crypto support and the same validated fields as the POST. Keep the original payload and key when retrying an unknown result. The first successful request returns 201; a matching repeat of the original, unchanged link under the same account returns 200 with `replayed: true`. A changed payload, edited link or archived link cannot replay the original operation (409). Clients that omit the key retain ordinary creation behavior. The service does not store the raw key.

Guest-name and contact searches use [Unicode NFC](https://www.unicode.org/reports/tr15/) so canonically equivalent spellings from different keyboards match the same saved text. Each whitespace-separated term must occur as a literal substring in a guest name or contact field, using [SQLite's existing ASCII lowercase comparison](https://www.sqlite.org/lang_corefunc.html#lower). The request body retains the original 128 UTF-16 code unit search limit.

The booking report reuses the list’s status, type, local start-date range and applied guest search before pagination. Status uses the list’s fixed `asOf` instant, while `generatedAt` marks the report generation. Upcoming, in-progress, completed and cancelled counts are disjoint; confirmed booking time sums the agreed elapsed durations of non-cancelled appointments, excluding the buffers. The report is not attendance or revenue data.

The totals and type breakdown use one database read batch. The browser presents an overview and a searchable, paginated type breakdown from that same returned snapshot. The local title search and selected page do not change the overall count, the applied booking filters or the CSV. If more than 1,000 different types match, the totals remain available but the type detail and CSV require a narrower selection; a partial result is never presented as complete. The explicit browser download uses the same returned snapshot and checks the signed-in account again. The UTF-8 CSV contains the report scope, both UTC timestamps, type labels, counts and confirmed minutes. It excludes guest name, contact and message fields, guest search text, individual appointment titles, and private links; custom appointment-type labels remain user-defined. Type labels have a fixed text prefix and all fields are quoted to preserve punctuation and avoid interpreting a label as a spreadsheet formula.

Common responses: 400 for invalid input, 401 for a missing required account session, 404 for unavailable links or a receipt not found, 409 for rule versions, unavailable slots or a key reused with different details, 410 for a revoked booking receipt after guest-detail erasure, and 429 with Retry-After for throttled requests. Aggregate calendars exceeding 5,000 events return 413; use a smaller date range. These lookups never silently truncate a calendar export.

Downloadable calendars follow iCalendar's UTC time and UTF-8 folding conventions. The appointment UID is independent of the guest key, and a successful reschedule or cancellation increments the sequence once. A downloaded file is a snapshot rather than a persistent subscription.

## Development checks

Run the full suite with npm test. Appointment-specific engine and isolated HTTP coverage can be run with node --test tests/bookings*.test.mjs. The calendar capacity regression checks complete JSON and ICS output at 5,000 events, byte-safe line folding and the explicit refusal at 5,001. Run node --test tests/busy-booking-v12.test.mjs for private busy recurrence, concurrent occupancy, original-booking preservation, reschedule/calendar consistency, and guest-data erasure.
