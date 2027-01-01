# RendeLoom

[简体中文](README.md) · [English user guide](docs/USER_GUIDE.en.md)

**Find a time together.** Share one invitation and let each guest mark availability in their own time zone. RendeLoom compares the options, shows which required guests can attend, and gives everyone a calendar file when you confirm. Group plans and personal bookings share one schedule so confirmed time is no longer offered for appointments.

[Try the hosted demo (1.7.2), no account required](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=en) · [User guide](https://rendeloom.aurora-starl-7757.chatgpt.site/en/guide) · [Browse the source](https://github.com/W-SING-HUNG/rendeloom) · [Release packages](https://github.com/W-SING-HUNG/rendeloom/releases/latest)

![RendeLoom — Group plans and personal bookings](docs/cover.svg)

## Run it on your computer

Install [Node.js 24](https://nodejs.org/en/download), then download and extract the [current main-branch source ZIP](https://github.com/W-SING-HUNG/rendeloom/archive/refs/heads/main.zip) for the features described on this page. For a tagged version instead, get the named ZIP and matching checksum from [GitHub Releases](https://github.com/W-SING-HUNG/rendeloom/releases/latest). From the folder containing `package.json`, run:

```sh
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). The first launch creates a local SQLite database. You do not need a separate database service or a dependency install. Stop with **Ctrl+C**; starting again keeps your accounts and schedules. [Verify your download, change the port, or maintain your installation](docs/LOCAL_DEVELOPMENT.en.md) · [Deploy with Docker](docs/DEPLOYMENT.md) · [Set up Workers + D1](docs/WORKERS.en.md)

## Screenshots

These are screenshots of the running application, populated entirely with fictional example data.

![RendeLoom English home page with an interactive three-choice group scheduling example](docs/screenshots/home-en.png)

<details>
<summary>See the group poll, team space and unified calendar</summary>

![English visitor results after an actual response](docs/screenshots/poll-en.png)

![Team workspace with current and archived events, series plans and member roles](docs/screenshots/workspace.png)

![Personal calendar showing a confirmed group event, appointment, private busy block and series session on the same day](docs/screenshots/calendar.png)

</details>

[Chinese home page](docs/screenshots/home.png) · [390px mobile calendar](docs/screenshots/calendar-mobile.png)

[390px mobile booking · choose a date](docs/screenshots/booking-mobile-date.png) · [Go to a specific date (Chinese screen)](docs/screenshots/booking-date-jump-mobile-zh.png) · [Choose a time](docs/screenshots/booking-mobile-select.png) · [Confirm details](docs/screenshots/booking-mobile-confirm.png)

[Compact mobile response](docs/screenshots/vote-mobile.png) · [Mobile availability editor](docs/screenshots/availability-mobile.png) · [Resume unsaved availability on a tablet](docs/screenshots/availability-draft-tablet-en.png) · [Resume booking-link settings on a tablet](docs/screenshots/booking-link-draft-tablet-en.png) · [Mobile group poll workspace](docs/screenshots/dashboard-mobile.png)

[Create a private response transfer link on a phone](docs/screenshots/response-transfer-mobile-en.webp) · [Confirm receipt on a computer](docs/screenshots/response-transfer-desktop-en.webp)

[Mobile candidate calendar check](docs/screenshots/calendar-check-poll-mobile-en.webp) · [Desktop series calendar check](docs/screenshots/calendar-check-series-desktop-en.webp) · [Participant’s private calendar comparison](docs/screenshots/participant-calendar-mobile-zh.png) · [Review overlaps in earlier responses](docs/screenshots/participant-calendar-earlier-overlaps-tablet-zh.png) (Chinese screens)

[Mobile time-zone comparison](docs/screenshots/zone-comparison-mobile-zh.png) · [Long response: go to save](docs/screenshots/long-response-progress-mobile-zh.png) · [Upcoming booking management](docs/screenshots/booking-records-mobile-zh.png) (Chinese screens)

[Find a booking by guest](docs/screenshots/booking-search-mobile-zh.png) · [Confirm a team member’s role](docs/screenshots/team-role-confirmation-mobile-zh.png) · [Choose series sessions for your calendar](docs/screenshots/series-calendar-selection-desktop-zh.png) · [Booking report and export](docs/screenshots/booking-report-mobile-zh.png) · [Booking report by type](docs/screenshots/booking-report-types-tablet-zh.png) (Chinese screens)

[Find shared working hours on a tablet](docs/screenshots/shared-working-hours-tablet-en.png) · [Review overlapping series sessions on a tablet](docs/screenshots/series-selection-conflicts-tablet-zh.png) (Chinese screen)

[Desktop bulk date and time selection](docs/screenshots/candidate-batch-desktop-en.webp) · [Mobile candidate summary by date](docs/screenshots/candidate-summary-mobile-en.webp)

A single responsive site works across phones, portrait and landscape tablets, and desktops. Compact workspace navigation leaves room for forms on smaller tablets; wider displays keep the sidebar. Touch layouts and orientation changes preserve an in-progress scheduling draft. On compact screens, appointments progress from date to available hour and exact time, then to details. When booking or rescheduling, select the date range to jump directly to a known date, or continue to browse week by week. Only actually available starts are offered; returning to the picker preserves entered information, and keyboard navigation keeps the focused date visible. Longer polls use a compact three-choice list with a shortcut to the first unanswered time or the Save response button. Weekly hours and date exceptions have separate editors and one save action. Unsaved availability edits can be continued when returning from another tool or switching languages within the same tab. Booking-link settings also retain unsaved edits across tools. Group and series lists restore searches, filters and the previous activity location; team spaces retain their archive view. The calendar provides a selected-day shortcut, with less frequently used settings disclosed on demand.

[834 × 1194 portrait tablet calendar](docs/screenshots/tablet-portrait.png) · [1180 × 820 landscape tablet workspace](docs/screenshots/tablet-landscape.png)

## What you can do

| Need | RendeLoom |
| --- | --- |
| Find time together | Enter candidate times directly or select multiple dates and start times in one batch. Review longer lists by date, find matching start times within each region’s chosen working hours before adding a candidate, share the invitation, collect yes/maybe/no and confirm the result. |
| Plan recurring gatherings | Select 2–5 sessions in one invitation. Prefer fewer conflicts for required members and a more equitable distribution of confirmed attendance. After confirmation, guests can download selected sessions or the whole schedule. Reuse event settings for new dates without reusing participants or private credentials. |
| Check proposed times | Check commitments already recorded in your own RendeLoom calendar, including booking buffers; series plans show how many sessions fit without overlap and identify conflicting selected sessions before confirmation. |
| Adapt an open invitation | Add or withdraw future candidate times without replacing the invitation or existing responses. New times remain unanswered until each guest chooses. |
| Continue on another device | Move your saved response and its editing access with a private, one-time link valid for 15 minutes, without creating an extra response. |
| Manage recurring work | Set a response deadline, pause or reopen replies, and archive or restore a completed or ongoing plan without changing its invitation or calendar. |
| Collaborate | Create team spaces with separate owner, editor and viewer roles. Invite colleagues using one-use links and organize both group events and series. Owners review the effect of role changes and confirm before saving. |
| Offer appointments | Set weekly availability, holiday closures or temporary hours across a date range, meeting lengths, booking limits and buffers. Private busy blocks and your confirmed commitments also reserve time. |
| Manage appointments | See upcoming meetings, including those in progress, first. Filter all records by status, booking type (including archived types with records) and the start date in the displayed time zone. Search by guest name or contact details across all matching records. Guest and activity title searches recognize canonically equivalent written characters. Review booking counts and confirmed time for the full selection, browse or search the type breakdown, and export every type in the report without guest details. Choose a new free slot while retaining the original appointment until the change succeeds. Management credentials and calendar identity stay the same. |
| Stay informed | Review activity, team and appointment changes in your signed-in inbox. Messages follow the viewer’s current permissions. |
| View the calendar | See your own confirmed group commitments, series sessions, appointments and busy intervals in one monthly calendar. Download `.ics` files or create a private read-only subscription for a calendar app. |

A signed-in participant may explicitly check their own RendeLoom calendar for overlaps with invitation times. Only that participant sees the private marks; the check does not change their response. If earlier answers are collapsed, their overlap count remains visible and a shortcut opens and locates those conflicts when requested. Any guest may also compare candidate times with an exported `.ics` file. The file is processed on their own device; its contents are not uploaded. A calendar subscription lets a calendar app retrieve your RendeLoom schedule at its own refresh intervals. Its default mode reveals only busy times; detailed mode still excludes private busy-block titles and guest contact information. Downloaded files and read-only feeds do not import external events or modify the service.

## Host it for a team

Serve RendeLoom over HTTPS behind a reverse proxy and store the SQLite database on a persistent private volume. See the [deployment guide](docs/DEPLOYMENT.md) for Docker, backups and upgrades. For Cloudflare, the [Workers + D1 guide](docs/WORKERS.en.md) walks through a fresh local database and Worker before publishing your own cloud instance. Use the [local development guide](docs/LOCAL_DEVELOPMENT.en.md) to run or restore a private copy on your own machine. Before a SQLite upgrade, run `npm run --silent preflight:upgrade -- /srv/backups/rendeloom-new.sqlite` from the target release: exit 0 means the target schema is ready, 2 lists pending migrations, and 1 identifies a failed check. Rehearse against an independent copy before changing the live installation.

## Learn and use

- [English user guide](docs/USER_GUIDE.en.md) and the in-app guide at `/en/guide` or `/guide`
- `/dashboard` — single invitations
- `/series` — multi-session plans
- `/workspaces` — collaboration spaces
- `/availability`, `/appointment-types`, `/bookings` — availability settings and appointments
- `/calendar` — personal calendar
- `/busy` — private busy blocks
- `/inbox` — permission-aware notifications
- `/account` — account security and data export
- `/healthz` — health check for all necessary current database tables

## Build, contribute and deploy

```sh
npm test
npm run release:source
npm run build
```

- [Release notes](docs/CHANGELOG.md)
- [Design and accessibility](docs/DESIGN.md)
- [Motion system](docs/MOTION.md) — native animation for frequent interactions, a pinned self-hosted Motion Mini for selected feedback, reduced-motion support, and no external CDN.
- [Contributor guide](CONTRIBUTING.md) and [community standards](CODE_OF_CONDUCT.md)
- [Private security reporting](SECURITY.md) and [deployment security](docs/SECURITY.md)
- [Booking behavior and API](docs/BOOKING.md)

The Node and Worker deployments share the same scheduling rules, request handlers and SQL migrations. The repository includes release packaging, deployment and automated verification. Issues should include reproducible examples using fictional data; never post private invitation or appointment management links.

## License

[MIT License](LICENSE). Copyright © 2026 W-SING-HUNG. Upstream notices: [Motion Mini](public/vendor/LICENSE-motion-mini.txt) and [SecLists common-password screening data](docs/password-list-license.txt).
