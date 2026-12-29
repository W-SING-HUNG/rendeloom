# RendeLoom

[简体中文](README.md) · [English user guide](docs/USER_GUIDE.en.md)

![RendeLoom — Group plans and personal bookings.](docs/cover.svg)

**A scheduling workspace that you can run yourself.** Send one link to find a time with friends or colleagues, plan several sessions fairly, organize a shared team, or let someone book an appointment during your available hours. Guests do not need an account to respond to an event or make a personal appointment.

The web interface supports English and Simplified Chinese. Use the language menu to switch. Event titles, participant names and other content entered by users remain in their original language. Calendar files and time-zone conversions use standard calendar conventions.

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

[390px mobile booking · choose a date](docs/screenshots/booking-mobile-date.png) · [Choose a time](docs/screenshots/booking-mobile-select.png) · [Confirm details](docs/screenshots/booking-mobile-confirm.png)

[Compact mobile response](docs/screenshots/vote-mobile.png) · [Mobile availability editor](docs/screenshots/availability-mobile.png) · [Mobile group poll workspace](docs/screenshots/dashboard-mobile.png)

A single responsive site works across phones, portrait and landscape tablets, and desktops. Compact workspace navigation leaves room for forms on smaller tablets; wider displays keep the sidebar. Touch layouts and orientation changes preserve an in-progress scheduling draft. On compact screens, appointments progress from date to available hour and exact time, then to details. Only actually available starts are offered; returning to the picker preserves entered information. Longer polls use a compact three-choice list. Weekly hours and date exceptions have separate editors and one save action. The calendar provides a selected-day shortcut, with less frequently used settings disclosed on demand.

[834 × 1194 portrait tablet calendar](docs/screenshots/tablet-portrait.png) · [1180 × 820 landscape tablet workspace](docs/screenshots/tablet-landscape.png)

## What you can do

| Need | RendeLoom |
| --- | --- |
| Find time together | Share candidate times and collect yes, maybe or no. Rank options around required attendees and confirm the result. |
| Plan recurring gatherings | Select 2–5 sessions in one invitation. Prefer fewer conflicts for required members and a more equitable distribution of confirmed attendance. Reuse event settings for new dates without reusing participants or private credentials. |
| Manage recurring work | Set a response deadline, pause or reopen replies, and archive or restore a completed or ongoing plan without changing its invitation or calendar. |
| Collaborate | Create team spaces with separate owner, editor and viewer roles. Invite colleagues using one-use links and organize both group events and series. |
| Offer appointments | Set weekly availability, date exceptions, meeting lengths, booking limits and buffers. Private busy blocks and your confirmed commitments also reserve time. |
| Change an appointment | Choose a new free slot while retaining the original booking until the change succeeds. The booking's management credential and calendar identity remain the same. |
| Stay informed | Review activity, team and appointment changes in your signed-in inbox. Messages follow the viewer’s current permissions. |
| View the calendar | See your own confirmed group commitments, series sessions, appointments and busy intervals in one monthly calendar. Download `.ics` files or create a private read-only subscription for a calendar app. |

A guest may compare candidate times with an exported `.ics` file. The file is processed on their own device; its contents are not uploaded. A calendar subscription lets a calendar app retrieve your RendeLoom schedule at its own refresh intervals. Its default mode reveals only busy times; detailed mode still excludes private busy-block titles and guest contact information. Downloaded files and read-only feeds do not import external events or modify the service.

## Quick start

1. Download the release source ZIP and its `SHA256SUMS-1.6.1.txt` from the release assets or the product download page. Keep both files together and verify them before extracting: Linux — `sha256sum -c SHA256SUMS-1.6.1.txt`; macOS — `shasum -a 256 -c SHA256SUMS-1.6.1.txt`; Windows PowerShell — `Get-FileHash .\rendeloom-1.6.1.zip -Algorithm SHA256`, then compare the result with the manifest.
2. Install **Node.js 24** and npm. No separate package installation or external service account is needed. The optional Motion Mini browser asset is already included and served locally.
3. From the extracted project directory, run:

   ```sh
   npm start
   ```

4. Open **http://127.0.0.1:3000**. Try the example at `/demo`, then create an account to manage your own events. Keep the recovery code somewhere private. Account recovery uses that code rather than a reset email.

The first start initializes a SQLite database and applies the numbered migrations. Put the database on a persistent private volume for deployment. For Docker, HTTPS, data backup and Workers + D1 hosting, read the [deployment guide](docs/DEPLOYMENT.md).

```sh
docker compose up -d --build
```

For an independent SQLite installation, create and verify a backup without overwriting an existing file:

```sh
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run backup -- /srv/backups/rendeloom-new.sqlite
npm run verify:backup -- /srv/backups/rendeloom-new.sqlite
```

Use an existing private destination directory. See the [deployment guide](docs/DEPLOYMENT.md) for operational requirements; hosted D1 backups use the provider's authorized workflow. Local SQLite installations can also inspect and explicitly clean expired technical records:

```sh
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --dry-run
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --apply
```

This keeps accounts, events, ballots, bookings and personal scheduling data intact.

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
