# Contributing to RendeLoom

Changes that help real groups decide on a time are welcome. Examples include clearer mobile interactions, calendar interoperability, better time-zone handling, accessibility improvements and deployment fixes.

## Set up a local copy

Use Node.js 24 and npm. The application needs no separate runtime package installation; the pinned optional browser animation asset is already included. From the repository root:

```sh
npm start
```

Open `http://127.0.0.1:3000`. Use `/demo` to explore without an account, or register a local account to test the organizer workflow. Keep a separate private database for development; `DATABASE_PATH` controls its location. For deployment settings see [Self-host RendeLoom](docs/DEPLOYMENT.md).

## Talk with the community

Start with the [user guide](docs/USER_GUIDE.en.md) for scheduling questions or the [local setup guide](docs/LOCAL_DEVELOPMENT.en.md) for installation. For a bug or feature proposal, [open an issue](https://github.com/W-SING-HUNG/rendeloom/issues/new/choose) in English or Chinese. Follow the [community standards](CODE_OF_CONDUCT.md); report security concerns through the [private reporting instructions](SECURITY.md).

## Report a problem

Give a short sequence the maintainer can reproduce, what you expected and what happened. Add the browser, operating system, RendeLoom version and time zone when relevant. For a calendar issue, build a small fictional `.ics` file that reproduces the same behavior; do not share your calendar or an active invitation. For account or security-sensitive information, see the [security guide](docs/SECURITY.md).

## Change the application

- `public/` contains the browser UI and its assets. Use semantic controls, visible focus states and natural Chinese and English text. Translate controls, errors, accessibility labels and help, not user-entered content. Test both languages at a narrow screen and with keyboard navigation.
- `src/` contains shared request handlers and scheduling rules. Keep permission checks on the server; preserve the distinction between a guest response and the organizer's authority.
- `server/` adapts the same application to Node and SQLite. `drizzle/` contains the SQL migrations. Add migrations rather than changing one a deployment may already have applied.
- `tests/` contains the automated checks. Add a regression case that fails for the original behavior. Use synthetic account and calendar data.

Check the result with:

```sh
npm test
npm run release:source
npm run build
```

For UI changes, set up the browser tools using the [English](docs/LOCAL_DEVELOPMENT.en.md) or [中文](docs/LOCAL_DEVELOPMENT.md) development guide. Discover the checks and run the group that covers the change:

```sh
python scripts/browser-checks.py --list
python scripts/browser-checks.py --group experience
```

Omit the group to run the full suite. For a scheduling change, use the corresponding scheduling group from the list. Cover narrow and wide layouts, both languages, keyboard focus, touch and reduced motion. The [design guide](docs/DESIGN.md) explains the interface patterns. The [motion guide](docs/MOTION.md) documents the local animation asset and its pinned provenance. Use the release archive and checksum produced by the packaging command together. Generated downloads and build outputs belong in release assets, not tracked source.

When changing how time slots are displayed or ordered, test both interface languages and keep machine-readable times separate from display formats. Try two different time zones, a date near a daylight-saving change, and a required participant whose answer conflicts with the majority. When changing calendar export, import a finished event and confirm the local start, end and title. When changing participation controls, test from a second browser profile so the organizer and guest do not share a session.

Describe the user-visible change and how to reproduce it. Include a screenshot for a visual change, with fictional names and locations. Keep invitation links, passwords, recovery codes, environment files and database copies out of shared examples.

## Distribution files

The source download and public assets use the reviewed list in `server/distribution-files.json`. Add new distributable files to this list in alphabetical order in the same change. Files outside the list do not become part of the source ZIP or public website just because they are in the working directory. Build release artifacts from a clean checkout of the reviewed revision.
