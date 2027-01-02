# RendeLoom

**Find a time for a group, or let guests book your available hours.** Suggest a few times and share one link. Everyone answers in their own time zone, and the organizer can see who can make each option before confirming. Guests don’t need an account.

[Try the live demo](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=en) · [Download a release](https://github.com/W-SING-HUNG/rendeloom/releases/latest) · [User guide](https://rendeloom.aurora-starl-7757.chatgpt.site/en/guide) · [简体中文](README.md)

<picture>
  <source media="(max-width: 1080px)" srcset="docs/readme/group-poll-en-narrow.webp">
  <img src="docs/readme/group-poll-en-wide.webp" alt="Actual results for a pottery get-together: all four friends can attend Saturday at 14:00 in Shanghai. The other two times have uncertain or unavailable guests.">
</picture>

## From invitation to calendar

1. **Suggest a few times.** Name the event, add the options and share the invitation. For a group across time zones, compare local working hours before you send it.
2. **Collect replies.** Guests choose Yes, Maybe or No. An unanswered option is not a No. Guests can also check an `.ics` file on their own device without uploading its contents.
3. **Make the call.** Mark anyone who needs to be there. If more people can do Saturday but the book club’s discussion leader can only come on Sunday, that difference shows up in the ranking. Confirm a time, and everyone can download the event from the original link.

## More ways to meet

- **Plan a series.** Collect availability for 2–5 sessions at once. Compare non-overlapping combinations and see how many sessions each person could attend.
- **Offer appointments.** Set weekly hours, date exceptions and buffers. Guests book an available time and can reschedule or cancel through a private link. Confirmed commitments take up time on the same schedule.
- **Coordinate a team.** Organize invitations in shared spaces with role-based access. A personal calendar brings together bookings, confirmed group events and private busy time. Share a read-only busy feed with your calendar app.

[See the product on phones, tablets and desktops →](docs/SCREENSHOTS.md)

## Run locally

Install [Node.js 24](https://nodejs.org/en/download), then run:

```sh
git clone https://github.com/W-SING-HUNG/rendeloom.git
cd rendeloom
npm start
```

Open **<http://127.0.0.1:3000>**. The first start creates a local SQLite database; no runtime dependency install is needed. Use `Ctrl+C` to stop. Your accounts and schedules are still there when you restart.

Prefer a ZIP? Download and extract a source package from [GitHub Releases](https://github.com/W-SING-HUNG/rendeloom/releases/latest), then run `npm start` in the folder containing `package.json`. See the [local development guide](docs/LOCAL_DEVELOPMENT.en.md) for checksums, Windows commands and port settings.

## Deploy and maintain

| What you want to do | Start here |
| --- | --- |
| Self-host on a server | [Docker and SQLite: HTTPS, storage, backups and recovery](docs/DEPLOYMENT.md) |
| Deploy on Cloudflare | [Workers and D1: setup, migrations and deployment](docs/WORKERS.en.md) |
| Upgrade an installation | [Release notes](docs/CHANGELOG.md) · [Upgrade checks and rollback](docs/LOCAL_DEVELOPMENT.en.md) |
| Contribute a change | [Contributing](CONTRIBUTING.md) · [Local testing](docs/LOCAL_DEVELOPMENT.en.md) · [Code of conduct](CODE_OF_CONDUCT.md) |

[Design and accessibility](docs/DESIGN.md) · [Motion](docs/MOTION.md) · [Booking rules and API](docs/BOOKING.md) · [Time zones](docs/TIME-ZONES.md) · [Report a security issue privately](SECURITY.md)

## License

[MIT](LICENSE) · Copyright © 2026 W-SING-HUNG. Self-hosting, modification and commercial use are permitted. Third-party notices: [Motion Mini](public/vendor/LICENSE-motion-mini.txt) and [SecLists common-password data](docs/password-list-license.txt).
