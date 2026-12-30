# Self-host RendeLoom

RendeLoom can run as one Node process backed by SQLite. Registration, password recovery, group polls, multi-session plans, appointment links, team workspaces, calendar export and read-only calendar subscriptions work without a mail provider, analytics or a third-party account.

## Run locally

Use Node.js **24** with its built-in SQLite module. From the repository root:

```sh
npm test
npm start
```

Open **http://127.0.0.1:3000**. The first launch applies the numbered SQL migrations. The health endpoint, `GET /healthz`, returns HTTP 200 only when all required application tables can be queried, including accounts, sessions, workspaces, polls, series, availability and appointments.

| Variable | Purpose |
| --- | --- |
| `DATABASE_PATH` | The SQLite file. Set an absolute path on a persistent private volume for any non-development instance. |
| `HOST` | Bind address; defaults to loopback. Bind to all interfaces only inside a protected container or private network. |
| `PORT` | Listening port; defaults to 3000. |
| `PUBLIC_ORIGIN` | Exact public origin, e.g. `https://schedule.example.org`. This determines same-origin checks and secure session cookies. Set it explicitly behind TLS termination. |
| `TRUSTED_PROXY_IP` | Optional exact TCP peer address of a trusted reverse proxy, IPv4 or IPv6. Leave empty for a direct connection. Accepts one address, never a CIDR or list. |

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

Replace the example domain. Test registration and guest voting through **the final HTTPS URL**, not the local HTTP port. Do not cache API or calendar subscription responses, or log invitation and subscription URLs at the reverse proxy. Someone with an invitation URL can view the event and vote.

The local service uses the connected peer’s IP by default. To keep different visitors in separate rate-limit buckets behind a proxy, configure the proxy to **overwrite** `X-Real-IP` with the client’s address (as in the direct Caddy example above), restrict access to the application port, and set `TRUSTED_PROXY_IP` to that proxy’s exact address **as seen by Node**. For Caddy and Node on the same host without containers, this may be `127.0.0.1`; with containers the peer may be a separate bridge address. Never guess or trust a shared subnet. Only a request from that exact peer with one valid IP is accepted as forwarded. All other requests use the socket address. `Forwarded` and `X-Forwarded-For` are not used. If a CDN sits in front of the proxy, configure the proxy's trusted ingress separately so it normalizes the actual visitor IP.

## Back up, upgrade and restore SQLite

Keep the data directory private and on the same host as the SQLite process. Do not mount a shared network filesystem or point several containers at a single SQLite file.

Use the included Node.js online backup command for a local SQLite deployment. Supply the actual private database path and a new destination filename in an existing private directory:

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

Before upgrading: take a backup, apply the release to a fresh copy of the data, and run a registration, vote, team invitation, appointment and calendar download in staging. Check access to pre-upgrade invitation links, finalized dates and active sessions as well. Startup migrations are checked and applied in filename order under the same transaction lock. Keep the previous application release **and its matching pre-upgrade backup** until you verify the new release. To roll back or recover, stop the service, restore that snapshot into a separate empty private volume (do not mix WAL files from different snapshots), point the matching application version at it and start once. Check health and a known event before routing traffic back. Backups contain accounts and ballots; restrict access and set an expiry date. If restoring an old snapshot, review any subscription rotations or revocations made since it was created. Compose `down` preserves the named volume; `down -v` deletes it.

## Maintain local SQLite

Use an absolute path to an existing regular SQLite database file and run:

```sh
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --dry-run
DATABASE_PATH=/srv/rendeloom/main.sqlite npm run maintenance -- --apply
```

The first command lists eligible records without modifying the database. The second explicitly removes expired or invalid sign-in sessions, expired rate-limit buckets, expired or consumed workspace invitations, and inbox records older than 90 days. It checks the recorded migration schema and processes at most 10,000 records per table per invocation, reporting eligible, removed and remaining counts in JSON. A successful command exits 0; an invalid path, unknown or mismatched schema, or unsupported arguments exit 1. Run again if eligible records remain. It does not delete accounts, activities, responses, appointments or private busy schedules. Keep a backup and run a dry check before applying maintenance. D1 operators use their provider’s database maintenance workflow instead.

## Workers and D1

The same application runs as a Worker with a D1 binding named **DB**. From a clean source distribution, generate the source-download bundle **before** building the Worker so its download page serves the matching release:

```sh
npm test
npm run release:source
npm run build
```

The product links each source ZIP to its own SHA-256 manifest (for example, `/downloads/SHA256SUMS-1.8.0.txt`). On a fresh self-hosted install, the current distribution is generated locally. To upgrade a site that has also published 1.6.0, 1.6.1, 1.7.0, 1.7.1 and 1.7.2, keep all five original distributions available:

```sh
RENDELOOM_LEGACY_160=/path/to/rendeloom-1.6.0.zip \
RENDELOOM_LEGACY_161=/path/to/rendeloom-1.6.1.zip \
RENDELOOM_LEGACY_170=/path/to/rendeloom-1.7.0.zip \
RENDELOOM_LEGACY_171=/path/to/rendeloom-1.7.1.zip \
RENDELOOM_LEGACY_172=/path/to/rendeloom-1.7.2.zip npm run release:source
npm run build
```

Before publishing over an existing installation with historical downloads, run `npm run verify:downloads -- --with-history` after building. It checks every previous download against its published digest.

Each supplied file must match its published digest. Subsequent builds in the same directory reuse the verified copies in `public/downloads/`. When 1.6.0 is retained, its original `/downloads/SHA256SUMS.txt` stays unchanged. The Worker shares identical compressed data between releases and streams each requested archive in its original byte order. Source distributions never include databases or other release archives.

### Updating from 1.7.2

Version 1.8.0 adds candidate revision and withdrawal history columns to existing polls and series. The new columns start at revision 1 with an empty history. Existing invitations, responses, accounts, bookings, sessions and calendar identities remain intact. The numbered migration runs under a single write transaction on SQLite.

1. Verify a private backup using the previous release. In staging, start the new release on a separate copy and check health, existing invitations, permissions, responses, calendar downloads and candidate editing.
2. Put the live installation into maintenance mode (stop or block requests). Take and verify a new snapshot at the maintenance boundary, keeping the original release and data snapshot available.
3. Apply migration 0011 and start the new release. On Workers use the host's authorized [migration](https://developers.cloudflare.com/d1/reference/migrations/) and [point-in-time recovery](https://developers.cloudflare.com/d1/reference/time-travel/) procedures. Verify health and the upgrade before reopening traffic. Do not change the existing database binding.
4. If the upgrade fails before reopening to writes, restore the verified maintenance snapshot with its matching application. An older self-hosted release rejects an unfamiliar migration ledger. Once users make new changes in 1.8.0, retain the current schema and deploy a compatible corrective release: old Workers cannot correctly interpret unanswered new candidates or their withdrawn history. A point-in-time restore after reopening would discard subsequent writes; use it only as a deliberate recovery procedure with a fresh snapshot and an explicit reconciliation plan.

## Capacity and deployment sizing

Application-level limits bound individual scheduling operations; they are not guaranteed throughput for a hosting plan. The calendar export and subscription feed each allow up to 5,000 matching events, with explicit errors for a larger selection. A deployment should exercise representative and maximum-size data, measure response latency, CPU time and memory, and choose a plan or self-hosted setup that can sustain its expected concurrent traffic. Consult the [Workers platform limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 platform limits](https://developers.cloudflare.com/d1/platform/limits/) for the current provider constraints. Low-resource plans can require a smaller working set or a different runtime allocation; do not weaken password hashing or truncate calendar records silently to fit a CPU budget.

## Operations

- Monitor status and latency at `/healthz`; separately exercise invitation links, workspace permissions, appointment confirmations/cancellations and calendar export after changes.
- Back up data before migrations and periodically practice restoration on an isolated instance.
- Monitor feed requests without recording their bearer URLs. Calendar apps refresh independently; test create, read, rotate and revoke against synthetic local events after upgrading.
- Keep recovery codes private; a user who loses both their password and recovery code cannot use self-service recovery.
- Do not publish database snapshots, guest links, private calendar subscription URLs, recovery codes, session cookies or production environment files in issues, artifacts or example configuration.

### Upgrade to 1.1

Version 1.1 introduces workspace membership, session metadata, booking rules and appointments, and multi-session planning. The migrations are additive and keep the original account IDs, invitation URLs, anonymous ballot editing credentials, finalized dates and calendar identifiers. An existing 1.0 database needs migrations `0003` through `0006`, in filename order, after its original `0001` and `0002`. Migrations already recorded as applied must not be run again.

For a Worker deployment, apply each migration's `--> statement-breakpoint` segments in order using the hosting provider's migration facility. Do not point the new application at an un-migrated database. Check `/healthz`, then confirm an existing invitation, create a series and complete a test appointment before routing production traffic to the new release.

To roll back after adding data in 1.1, do not discard the new tables or run SQL that guesses the old schema. Retain a private copy of the updated database and restore the verified pre-upgrade snapshot with the matching 1.0 executable. Records created after the snapshot must be reconciled rather than silently discarded.
