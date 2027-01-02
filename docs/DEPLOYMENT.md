# Self-host RendeLoom

RendeLoom can run as one Node process backed by SQLite. Registration, password recovery, group polls, multi-session plans, appointment links, team workspaces, calendar export and read-only calendar subscriptions work without a mail provider, analytics or a third-party account.

## Run locally

Use a current Node.js **24** maintenance release with its built-in SQLite module. From the repository root:

```sh
npm test
npm start
```

Open **http://127.0.0.1:3000**. The first launch applies the numbered SQL migrations. The health endpoint, `GET /healthz`, returns HTTP 200 only when all required application tables can be queried, including accounts, sessions, workspaces, polls, series, availability and appointments.

| Variable | Purpose |
| --- | --- |
| `DATABASE_PATH` | The SQLite file on a persistent private volume. Use an absolute path for any non-development instance. Startup, backup and maintenance reject paths inside the installation’s `public/` or `dist/` directories (including filesystem aliases). Keep database journals and WAL files on the same private volume. |
| `HOST` | Bind address; defaults to loopback. Bind to all interfaces only inside a protected container or private network. |
| `PORT` | Listening port; defaults to 3000. |
| `PUBLIC_ORIGIN` | Exact public origin, e.g. `https://schedule.example.org`. This determines same-origin checks and secure session cookies. Set it explicitly behind TLS termination. |
| `TRUSTED_PROXY_IP` | Optional exact TCP peer address of a trusted reverse proxy, IPv4 or IPv6. Leave empty for a direct connection. Accepts one address, never a CIDR or list. |

If an older installation placed SQLite data in a published directory, stop that service and move the database together with its existing `-wal`, `-shm` or `-journal` files to a private volume before rebuilding or starting a release. The distribution commands refuse to replace a database with an archive. Use ordinary database files without hard-link aliases.

## Docker and HTTPS

The included container runs with an unprivileged account. Compose keeps the database in its own named volume and binds port 3000 **only to localhost**.

```sh
PUBLIC_ORIGIN=http://localhost:3000 docker compose up -d --build
docker compose ps
curl --fail http://localhost:3000/healthz
```

For a publicly reachable installation, configure your domain's DNS and a TLS reverse proxy on the same host, set `PUBLIC_ORIGIN` to the exact HTTPS origin, then recreate the service. For example, a Caddyfile entry is:

```caddyfile
schedule.example.org {
    reverse_proxy 127.0.0.1:3000 {
        header_up X-Real-IP {remote_host}
    }
}
```

Replace the example domain. Test registration and guest voting through **the final HTTPS URL**, not the local HTTP port. Do not cache API or calendar subscription responses, or log invitation, invitation calendar comparison and subscription URLs at the reverse proxy. Someone with an invitation URL can view the event and vote.

The local service uses the connected peer’s IP by default. To keep different visitors in separate rate-limit buckets behind a proxy, configure the proxy to **overwrite** `X-Real-IP` with the client’s address (as in the direct Caddy example above), restrict access to the application port, and set `TRUSTED_PROXY_IP` to that proxy’s exact address **as seen by Node**. For Caddy and Node on the same host without containers, this may be `127.0.0.1`; with containers the peer may be a separate bridge address. Never guess or trust a shared subnet. Only a request from that exact peer with one valid IP is accepted as forwarded. All other requests use the socket address. `Forwarded` and `X-Forwarded-For` are not used. If a CDN sits in front of the proxy, configure the proxy's trusted ingress separately so it normalizes the actual visitor IP.

### Static asset compression

The self-hosted Node server negotiates Brotli or gzip for public JavaScript and CSS (normally from 1 KiB) using the browser's `Accept-Encoding`. Responses retain their weak source validator and vary by the requested encoding. Smaller assets normally remain uncompressed. Private application responses, HTML and downloadable archives are not compressed by this adapter. The Worker adapter is unchanged.

A reverse proxy can retain its own static delivery and caching policy, but must preserve content-coding and `Vary` metadata. Do not recompress already encoded responses or ZIP files. Streaming compression trades some server CPU time for fewer transferred bytes.

## Back up, upgrade and restore SQLite

Keep the data directory private and on the same host as the SQLite process. Do not mount a shared network filesystem or point several containers at a single SQLite file.

When simultaneous local startups contend while enabling [SQLite WAL mode](https://www.sqlite.org/wal.html), RendeLoom releases the contended connection and uses a five-second retry budget for WAL initialization. If the lock persists, startup reports the SQLite error. Stop the competing operation cleanly before restarting; do not remove journal files or reset the database. Migration and ordinary application writes retain their independent SQLite lock handling.

Use the included Node.js online backup command, based on the [SQLite online backup API](https://www.sqlite.org/backup.html), for a local SQLite deployment. Supply the actual private database path and a new destination filename in an existing private directory:

```sh
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run backup -- /srv/backups/rendeloom-new.sqlite
npm run verify:backup -- /srv/backups/rendeloom-new.sqlite
```

The creation command takes a consistent online snapshot, validates database integrity, foreign keys and the schema for the recorded migration prefix, and publishes the destination without replacing a file that is already present. For the atomic publication step, use a destination filesystem that supports hard links. On Unix the resulting file defaults to owner-only permissions. The verification command opens the backup read-only; neither command restores, migrates or replaces production data. Restore into an isolated copy using the procedure below. Workers + D1 installations use the hosting provider's authorized database backup and recovery workflow rather than these SQLite file commands.

If your host has SQLite's CLI, its online backup API is also available:

```sh
umask 077
sqlite3 /srv/rendeloom/data/main.sqlite ".backup '/srv/backups/rendeloom.sqlite'"
sqlite3 /srv/backups/rendeloom.sqlite "PRAGMA integrity_check;"
```

The second command should print `ok`. With Compose, an alternative is to stop the service cleanly and take a snapshot of the **whole named volume** from the host, then restart it. Do not copy only the main database file while a WAL-mode process is writing.

### Check upgrade readiness

Run the following command **from the target release**, against the verified local SQLite backup you intend to upgrade:

```sh
node scripts/upgrade-preflight.mjs /srv/backups/rendeloom-new.sqlite
# The equivalent npm command without the npm banner:
npm run --silent preflight:upgrade -- /srv/backups/rendeloom-new.sqlite
```

Unlike `verify:backup`, which validates a backup against its own recorded schema, the upgrade preflight also compares that schema with the target release. It prints a single JSON object and exits with one of three codes:

| Exit | `status` | Meaning |
| --- | --- | --- |
| 0 | `ready` | The checked database has the complete target schema. |
| 2 | `migration_required` | The checked database has an intact, recognized earlier schema. `pendingMigrations` is the exact ordered list of remaining SQL files. |
| 1 | `rejected` | A required check failed. `reason` identifies the category, such as an unrecognized ledger, a schema mismatch, a busy database or invalid file access. |

`source` identifies the known migration count and latest applied migration, not a guessed original application version. `target` identifies the release running the command and its migration count. `compatible` means the inspected database is a recognized complete schema; `ready` means no schema migrations remain. The command first checks the target migration files against the shipped source manifest, then checks SQLite integrity and foreign keys, verifies the exact ordered migration prefix and compares the actual tables, columns, indexes and triggers with that prefix in one read transaction. It opens an explicitly named private file read-only and neither migrates nor modifies its database records. For an active WAL-mode database, SQLite may [create or use its journal sidecar files](https://www.sqlite.org/wal.html#read_only_databases); the check does not freeze subsequent writes. A busy database can be checked again using a verified isolated snapshot. This command is for self-hosted SQLite, not a D1 export or backup service. A successful check is not a replacement for a backup, a representative staging exercise or an actual health check.

### Rehearse on an independent copy

Use the target release and choose a new filename in a new private staging directory. The following example uses the same no-overwrite backup command to make an independent copy of the already verified snapshot; replace all paths with your own. Do not point the new application at the original snapshot or the live file.

```sh
DATABASE_PATH=/srv/backups/rendeloom-new.sqlite npm run backup -- /srv/staging/upgrade-copy.sqlite
DATABASE_PATH=/srv/staging/upgrade-copy.sqlite HOST=127.0.0.1 PORT=3031 npm start
```

Once the staged application has started, query `http://127.0.0.1:3031/healthz` and run the preflight again on the staging copy: it should now report `ready` with an empty `pendingMigrations`. Check registration, vote, team invitation, appointment and calendar download. Check access to pre-upgrade invitation links, finalized dates and active sessions as well, using authorized staging data without contacting real participants. Startup migrations are checked and applied in filename order under the same transaction lock. A failed staging exercise leaves the original snapshot available for another independent attempt. Keep the previous application release **and its matching pre-upgrade backup** until you verify the new release. To roll back or recover, stop the service, restore that snapshot into a separate empty private volume (do not mix WAL files from different snapshots), point the matching application version at it and start once. Check health and a known event before routing traffic back. Backups contain accounts and ballots; restrict access and set an expiry date. If restoring an old snapshot, review any subscription rotations or revocations made since it was created. Compose `down` preserves the named volume; `down -v` deletes it.

## Maintain local SQLite

Use an absolute path to an existing regular SQLite database file and run:

```sh
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --dry-run
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --apply
```

The first command lists eligible records without modifying the database. The second explicitly removes expired or invalid sign-in sessions, expired rate-limit buckets, expired or consumed workspace invitations, expired response-transfer tickets, and inbox records older than 90 days. It checks the recorded migration schema and processes at most 10,000 records per table per invocation, reporting eligible, removed and remaining counts in JSON. A successful command exits 0; an invalid path, unknown or mismatched schema, or unsupported arguments exit 1. Run again if eligible records remain. It does not delete accounts, activities, responses, appointments or private busy schedules. Keep a backup and run a dry check before applying maintenance. D1 operators use their provider’s database maintenance workflow instead.

The [release guide](RELEASING.md) describes the four public attachments, GitHub tags and post-publication checks.

## Workers and D1

The same application runs as a Worker with a D1 binding named **DB**. For a fresh installation, follow the [Workers + D1 guide](WORKERS.en.md) ([简体中文](WORKERS.md)) to configure the build entry, initialize a local D1 database and test the Worker before publishing. Existing installations should retain their original data binding and public downloads. From a clean source distribution, generate the source-download bundle **before** building the Worker so its download page serves the matching release:

```sh
npm test
npm run release:source
npm run build
```

The product links each source ZIP to its own SHA-256 manifest (for example, `/downloads/SHA256SUMS-1.25.1.txt`). On a fresh self-hosted install, the current distribution is generated locally. To upgrade a site that has also published 1.6.0, 1.6.1, 1.7.0, 1.7.1, 1.7.2, 1.8.0, 1.9.0, 1.10.0, 1.11.0, 1.12.0, 1.13.0, 1.14.0, 1.15.0, 1.16.0, 1.17.0, 1.18.0, 1.19.0, 1.19.1, 1.20.0, 1.21.0, 1.22.0, 1.22.1, 1.23.0, 1.24.0 and 1.25.0, keep all twenty-five original distributions available:

```sh
RENDELOOM_LEGACY_160=/path/to/rendeloom-1.6.0.zip \
RENDELOOM_LEGACY_161=/path/to/rendeloom-1.6.1.zip \
RENDELOOM_LEGACY_170=/path/to/rendeloom-1.7.0.zip \
RENDELOOM_LEGACY_171=/path/to/rendeloom-1.7.1.zip \
RENDELOOM_LEGACY_172=/path/to/rendeloom-1.7.2.zip \
RENDELOOM_LEGACY_180=/path/to/rendeloom-1.8.0.zip \
RENDELOOM_LEGACY_190=/path/to/rendeloom-1.9.0.zip \
RENDELOOM_LEGACY_1100=/path/to/rendeloom-1.10.0.zip \
RENDELOOM_LEGACY_1110=/path/to/rendeloom-1.11.0.zip \
RENDELOOM_LEGACY_1120=/path/to/rendeloom-1.12.0.zip \
RENDELOOM_LEGACY_1130=/path/to/rendeloom-1.13.0.zip \
RENDELOOM_LEGACY_1140=/path/to/rendeloom-1.14.0.zip \
RENDELOOM_LEGACY_1150=/path/to/rendeloom-1.15.0.zip \
RENDELOOM_LEGACY_1160=/path/to/rendeloom-1.16.0.zip \
RENDELOOM_LEGACY_1170=/path/to/rendeloom-1.17.0.zip \
RENDELOOM_LEGACY_1180=/path/to/rendeloom-1.18.0.zip \
RENDELOOM_LEGACY_1190=/path/to/rendeloom-1.19.0.zip \
RENDELOOM_LEGACY_1191=/path/to/rendeloom-1.19.1.zip \
RENDELOOM_LEGACY_1200=/path/to/rendeloom-1.20.0.zip \
RENDELOOM_LEGACY_1210=/path/to/rendeloom-1.21.0.zip \
RENDELOOM_LEGACY_1220=/path/to/rendeloom-1.22.0.zip \
RENDELOOM_LEGACY_1221=/path/to/rendeloom-1.22.1.zip \
RENDELOOM_LEGACY_1230=/path/to/rendeloom-1.23.0.zip \
RENDELOOM_LEGACY_1240=/path/to/rendeloom-1.24.0.zip \
RENDELOOM_LEGACY_1250=/path/to/rendeloom-1.25.0.zip npm run release:source
npm run build
```

Before publishing over an existing installation with historical downloads, run `npm run verify:downloads -- --with-history` after building. It checks every previous download against its published digest.

Each supplied file must match its published digest. Subsequent builds in the same directory reuse the verified copies in `public/downloads/`. When 1.6.0 is retained, its original `/downloads/SHA256SUMS.txt` stays unchanged. The Worker shares identical compressed data between releases and streams each requested archive in its original byte order. Source distributions never include databases or other release archives.

### Updating an existing installation

Versions 1.10.0 through 1.25.1 introduce no new database migration; installations already on 1.9.0 keep the existing schema. Version 1.9.0 adds two response transfer tables with short-lived, digest-only credentials. It does not replace existing invitations, recorded responses, identities, permissions or calendar records. If upgrading from 1.7.2, version 1.8.0's candidate revision columns and withdrawal histories are also installed, starting at revision 1 with an empty history. SQLite applies the outstanding numbered migrations under a single write transaction.

1. Verify a private backup using the previous release. For SQLite, run the upgrade preflight from the target release; a complete older schema reports the exact remaining migrations, whereas a rejected database must not be upgraded. In staging, start the new release on a separate copy and check its preflight, health, existing invitations, permissions, responses and calendar downloads. Exercise candidate editing and response transfer.
2. Put the live installation into maintenance mode: stop the service or block all requests, including reads that can refresh sessions or other state. Take and verify a new snapshot at the maintenance boundary, keeping the original release and data snapshot available. Run the target SQLite preflight against that snapshot and compare the result to the successfully rehearsed schema. For managed D1, first establish an authorized complete backup and an independently verified recovery procedure; a Worker version rollback alone does not restore database state.
3. From 1.9.0–1.25.0, no new migrations are needed. From 1.8.0, apply migration 0012. From 1.7.2, apply migrations 0011 and 0012 in order. On Workers use the host's authorized [migration](https://developers.cloudflare.com/d1/reference/migrations/) and [point-in-time recovery](https://developers.cloudflare.com/d1/reference/time-travel/) procedures. Verify health and the upgrade before reopening traffic. Do not change the existing database binding. Existing invitation links remain valid; previously opened response forms must refresh before submitting or withdrawing, so a cached form cannot overwrite a transferred response. Reload previously opened signed-in pages to use the current account-bound forms and private downloads.
4. If the upgrade fails before reopening to writes, restore the verified maintenance snapshot with its matching application. An older self-hosted release rejects an unfamiliar migration ledger. Once users make new changes, retain the current schema and deploy a compatible corrective release. A point-in-time restore after reopening would discard subsequent writes and may revive formerly invalid short-lived access credentials; use it only as a deliberate recovery procedure with a fresh snapshot and a reconciliation plan. With a release containing migration 0012, remove all response transfer tickets from a restored copy before reopening:

```sql
BEGIN;
DELETE FROM poll_response_transfers;
DELETE FROM series_response_transfers;
COMMIT;
```

This removes temporary links without changing any saved ballot or its current editing credential. Reconcile any device transfers completed after the restored snapshot before accepting traffic. For D1, use the hosting provider's supported transactional maintenance facility.

## Capacity and deployment sizing

Application-level limits bound individual scheduling operations; they are not guaranteed throughput for a hosting plan. The calendar export and subscription feed each allow up to 5,000 matching events, with explicit errors for a larger selection. A deployment should exercise representative and maximum-size data, measure response latency, CPU time and memory, and choose a plan or self-hosted setup that can sustain its expected concurrent traffic. Consult the [Workers platform limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 platform limits](https://developers.cloudflare.com/d1/platform/limits/) for the current provider constraints. Low-resource plans can require a smaller working set or a different runtime allocation; do not weaken password hashing or truncate calendar records silently to fit a CPU budget.

## Operations

- Monitor status and latency at `/healthz`; separately exercise invitation links, workspace permissions, appointment confirmations/cancellations and calendar export after changes.
- Back up data before migrations and periodically practice restoration on an isolated instance.
- Monitor feed requests without recording their bearer URLs. Calendar apps refresh independently; test create, read, rotate and revoke against synthetic local events after upgrading.
- Keep recovery codes private; a user who loses both their password and recovery code cannot use self-service recovery.
- Do not publish database snapshots, guest links, private calendar subscription URLs, response-transfer links, recovery codes, session cookies or production environment files in issues, artifacts or example configuration.

### Upgrade to 1.1

Version 1.1 introduces workspace membership, session metadata, booking rules and appointments, and multi-session planning. The migrations are additive and keep the original account IDs, invitation URLs, anonymous ballot editing credentials, finalized dates and calendar identifiers. An existing 1.0 database needs migrations `0003` through `0006`, in filename order, after its original `0001` and `0002`. Migrations already recorded as applied must not be run again.

For a Worker deployment, reconcile the applied migration history and actual schema, then apply the outstanding SQL files in filename order using the hosting provider's migration facility. The [Workers + D1 guide](WORKERS.en.md) documents Wrangler's recorded migration workflow for a new database. Do not point the new application at an un-migrated database. Check `/healthz`, then confirm an existing invitation, create a series and complete a test appointment before routing production traffic to the new release.

To roll back after adding data in 1.1, do not discard the new tables or run SQL that guesses the old schema. Retain a private copy of the updated database and restore the verified pre-upgrade snapshot with the matching 1.0 executable. Records created after the snapshot must be reconciled rather than silently discarded.
