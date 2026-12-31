# Local development and maintenance

[简体中文](LOCAL_DEVELOPMENT.md) · [Project overview](../README.en.md)

## Choose a starting point

| Goal | Start here |
| --- | --- |
| Try a guest invitation | Open the [hosted example (1.7.2)](https://rendeloom.aurora-starl-7757.chatgpt.site/demo?lang=en). No account required. |
| Run or edit a local copy | Download and extract the [current main-branch source ZIP](https://github.com/W-SING-HUNG/rendeloom/archive/refs/heads/main.zip). |
| Use a tagged release | Get the named ZIP and matching SHA-256 list from [GitHub Releases](https://github.com/W-SING-HUNG/rendeloom/releases/latest), verify, then extract. |
| Work with branches and updates | Clone the [GitHub repository](https://github.com/W-SING-HUNG/rendeloom) and develop on main, or check out the tag for the release you maintain. |
| Host the service for others | Follow the [deployment guide](DEPLOYMENT.md) for HTTPS, persistent storage and backups. |

Checksums for each release apply to its named ZIP. GitHub's automatic source archives use a different packaging format. Keep the ZIP and checksum file together; the examples below use the [1.8.0 release](https://github.com/W-SING-HUNG/rendeloom/releases/tag/v1.8.0).

| Platform | Verification |
| --- | --- |
| Windows PowerShell | Run `Get-FileHash .\rendeloom-1.8.0.zip -Algorithm SHA256`. Compare the Hash value with the first column in the checksum list, ignoring letter case. |
| macOS | `shasum -a 256 -c SHA256SUMS-1.8.0.txt` |
| Linux | `sha256sum -c SHA256SUMS-1.8.0.txt` |

## Start, stop and reopen

1. Install Node.js 24. Open a terminal **in the folder containing `package.json`**. Run `node --version` and check for v24.
2. Run `npm start`. Once the server prints its address, open <http://127.0.0.1:3000>. If PowerShell blocks `npm.ps1`, use `npm.cmd start`.
3. Press Ctrl+C to stop. Run the same command from the same folder to keep using the accounts and schedules in `data/rendeloom.sqlite`. Keep databases and backups out of `public/` and version control.
4. For a temporary data set, `npm run dev` uses memory by default and discards the data on exit. Use `npm start` to keep your fixtures between sessions.

**Port 3000 already in use?** In Windows PowerShell, run `$env:PORT='3030'; npm.cmd start`. On macOS or Linux, run `PORT=3030 npm start`. Open <http://127.0.0.1:3030>. PowerShell keeps the port setting for this terminal session; close the window or run `Remove-Item Env:PORT` to reset it. Keep local development on the loopback interface; use the HTTPS deployment instructions to share the service with others.

## Check your changes

From the project folder, run `npm test` to check scheduling behavior, `npm run release:source` to generate the named source archive and `npm run build` to build the Worker. Browser tests require Playwright and Chromium separately; see the [browser workflow](../.github/workflows/browser.yml) for the commands.

## Keep a recoverable copy before upgrading

Create an online snapshot with `npm run backup -- <new-backup-path>` and check it with `npm run verify:backup -- <backup-path>`. Replace the placeholders with your paths. The parent directory must exist, and the new backup filename must not already exist. If the live instance uses a custom `DATABASE_PATH`, set that same path when creating the backup. For D1 installations use the hosting platform’s backup service.

Copy the verified snapshot to a **new private directory**, point the new release at that copy with `DATABASE_PATH`, and start on another port. Check `/healthz`, then open a known invitation or appointment. Keep the previous release and its matching snapshot before switching traffic. [Restore and rollback procedure](DEPLOYMENT.md#back-up-upgrade-and-restore-sqlite)
