# Local development and maintenance

[简体中文](LOCAL_DEVELOPMENT.md) · [Project overview](../README.en.md)

## Choose a starting point

| Goal | Start here |
| --- | --- |
| Try a guest invitation | Open the [hosted example](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=en). No account required. |
| Run or edit a local copy | Download and extract the [current main-branch source ZIP](https://github.com/W-SING-HUNG/rendeloom/archive/refs/heads/main.zip). |
| Use a tagged release | Get the named ZIP and matching SHA-256 list from [GitHub Releases](https://github.com/W-SING-HUNG/rendeloom/releases/latest), verify, then extract. |
| Work with branches and updates | Clone the [GitHub repository](https://github.com/W-SING-HUNG/rendeloom) and develop on main, or check out the tag for the release you maintain. |
| Host the service for others | Follow the [deployment guide](DEPLOYMENT.md) for HTTPS, persistent storage and backups. |

### Verify the download

In the [latest release](https://github.com/W-SING-HUNG/rendeloom/releases/latest), open **Assets** and save the named `rendeloom-VERSION.zip` and its matching `SHA256SUMS-VERSION.txt` in an empty folder. The checksum covers this specific ZIP, not GitHub’s automatic *Source code (zip)* or *tar.gz*.

Run the check from that folder, before extracting:

| Platform | Command | Expected result |
| --- | --- | --- |
| Windows PowerShell | `Get-FileHash .\rendeloom-*.zip -Algorithm SHA256` | The **Hash** matches the first column in the checksum file, ignoring letter case. |
| macOS | `shasum -a 256 -c SHA256SUMS-*.txt` | The named ZIP is marked `OK`. |
| Linux | `sha256sum -c SHA256SUMS-*.txt` | The named ZIP is marked `OK`. |

## Start, stop and reopen

1. Install Node.js 24. Open a terminal **in the folder containing `package.json`**. Run `node --version` and check for v24.
2. Run `npm start`. Once the server prints its address, open <http://127.0.0.1:3000>. If PowerShell blocks `npm.ps1`, use `npm.cmd start`.
3. Press Ctrl+C to stop. Run the same command from the same folder to keep using the accounts and schedules in `data/rendeloom.sqlite`. Keep databases and backups out of `public/` and version control.
4. For a temporary data set, `npm run dev` uses memory by default and discards the data on exit. Use `npm start` to keep your fixtures between sessions.

**Port 3000 already in use?** In Windows PowerShell, run `$env:PORT='3030'; npm.cmd start`. On macOS or Linux, run `PORT=3030 npm start`. Open <http://127.0.0.1:3030>. PowerShell keeps the port setting for this terminal session; close the window or run `Remove-Item Env:PORT` to reset it. Keep local development on the loopback interface; use the HTTPS deployment instructions to share the service with others.

## Check your changes

From the project folder, run `npm test` to check scheduling behavior, `npm run release:source` to generate the named source archive, and `npm run build` to build the Worker.

### Run the browser checks locally

With Node.js 24 and Python 3.12 available, install the browser test tools:

```sh
python -m pip install -r scripts/browser-requirements.txt
python -m playwright install chromium
python scripts/browser-checks.py --list
python scripts/browser-checks.py
```

The last command runs every browser check in the [project workflow](../.github/workflows/browser.yml), using temporary accounts and loopback servers. No hosted account is needed. A Python virtual environment is recommended. On Linux, use `python -m playwright install --with-deps chromium` to install missing system dependencies. To use an existing Chrome or Chromium, set `CHROME_BIN` to its absolute executable path.

- **One group:** for example, `python scripts/browser-checks.py --group experience`. Use `--list --json` to see each invocation and its viewport settings.
- **Results:** every run creates a new directory under `test-results/browser/` with each check’s original output and a `report.json`. The remaining checks still run after a failure; the command returns the first failing check’s exit code.
- **Resource use:** checks run one at a time by default. Use `--jobs 2` on a machine with spare capacity, up to three at once. Sequential groups are best for diagnosing browser timeouts.

## Keep a recoverable copy before upgrading

Create an online snapshot with `npm run backup -- <new-backup-path>` and check it with `npm run verify:backup -- <backup-path>`. Replace the placeholders with your paths. The parent directory must exist, and the new backup filename must not already exist. If the live instance uses a custom `DATABASE_PATH`, set that same path when creating the backup. For D1 installations use the hosting platform’s backup service.

From the target release, run `npm run --silent preflight:upgrade -- <backup-path>`. This read-only check verifies the target migration file set and validates integrity, foreign keys, the migration ledger and actual database structure, printing one JSON object. Exit 0 (`ready`) means the target schema is already present; 2 (`migration_required`) means the recognized earlier schema has the exact listed `pendingMigrations`; 1 (`rejected`) means a check failed, with the category in `reason`. The `source` field reports the known migration state rather than guessing the old application version. SQLite may create or use WAL sidecar files when inspecting an active database; the result describes its committed snapshot, not a write freeze. This command is for SQLite, not D1.

Use the existing backup command to create a copy in a **new private directory with an unused filename**, setting `DATABASE_PATH` to the verified snapshot. The command refuses to overwrite. Start the new release on another port with `DATABASE_PATH` pointing only at this independent copy, never the original snapshot or live file. Run the preflight again on the staged copy, expecting exit 0, check `/healthz`, and inspect a known invitation, response, permission, appointment and calendar. Before switching traffic, stop all requests and writes, take and verify a fresh backup, and retain the previous application and matching snapshot. Restoring earlier data discards subsequent changes; a code rollback alone is not a database rollback. [Restore and rollback procedure](DEPLOYMENT.md#back-up-upgrade-and-restore-sqlite)

[Maintain scheduling time-zone data](TIME-ZONES.md).
