# Deploy RendeLoom on Cloudflare Workers + D1

[简体中文](WORKERS.md) · [Docker and SQLite deployment, backup and upgrade](DEPLOYMENT.md)

The Worker entry point is `dist/server/index.js`. It contains the application, pages, styles, images and generated source downloads; it does not require a separate static asset service. The runtime needs one D1 binding called `DB`. Node.js 24 is used to test and build the project, not to run a Node server on Cloudflare.

Begin with an independent local D1 instance on your computer, then choose whether to publish. The local steps need no Cloudflare account.

## 1. Prepare the source

Install [Node.js 24](https://nodejs.org/en/download). Clone the project into a new directory:

```sh
git clone https://github.com/W-SING-HUNG/rendeloom.git
cd rendeloom
```

Alternatively, verify a named source ZIP as described in the [local development guide](LOCAL_DEVELOPMENT.en.md), extract it, and open the directory containing `package.json`. Both source distributions use the same commands:

```sh
node --version
npm test
npm run release:source
npm run build
npm run verify:downloads
npx --yes wrangler@4.177.0 --version
```

Generate the source download before building the Worker. A clean Git clone and the named source ZIP both omit generated download archives; the command creates the current release ZIP and checksum. To preserve earlier public downloads when upgrading an existing site, supply the verified original archives using the [historical download procedure](DEPLOYMENT.md#workers-and-d1), then run `npm run verify:downloads -- --with-history`. Never replace a historical archive with a different file.

The application has no npm runtime dependencies. Wrangler is a separate Cloudflare deployment tool; the pinned command retrieves the CLI from the npm registry on first use without changing the application's dependency manifest. Local D1 migration, runtime and package checks in this guide use Node.js 24 and Wrangler 4.177.0. Repeat the local checks when changing CLI versions. See [Install Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/).

## 2. Configure and initialize local D1

Create `wrangler.local.jsonc` in the project root with the following complete configuration:

```json
{
  "name": "rendeloom-local",
  "main": "dist/server/index.js",
  "compatibility_date": "2026-12-01",
  "no_bundle": true,
  "find_additional_modules": false,
  "workers_dev": false,
  "preview_urls": false,
  "observability": {
    "logs": { "enabled": false, "invocation_logs": false },
    "traces": { "enabled": false }
  },
  "d1_databases": [{
    "binding": "DB",
    "database_name": "rendeloom-local",
    "database_id": "00000000-0000-4000-8000-000000000001",
    "migrations_dir": "drizzle",
    "remote": false
  }]
}
```

- Keep the entry point `dist/server/index.js`, binding name `DB` and migration directory `drizzle`. The build already produces a complete JavaScript module, so bundling and additional module discovery are disabled. No `assets`, `nodejs_compat` flag or extra binding is needed.
- The example UUID is only a placeholder for the local D1 simulator. It is not a cloud database ID. Keep `remote: false`, the public address and preview URLs disabled. Do not deploy using this configuration.
- Local database state is stored in `.wrangler/state`. Use the same project directory, configuration and persistence path for every local command below. Keep that directory, environment files and deployment configuration containing real resource identifiers out of public repositories.

Initialize a new local database:

```sh
npx --yes wrangler@4.177.0 d1 migrations list DB --local --persist-to .wrangler/state --config wrangler.local.jsonc
npx --yes wrangler@4.177.0 d1 migrations apply DB --local --persist-to .wrangler/state --config wrangler.local.jsonc
npx --yes wrangler@4.177.0 d1 migrations list DB --local --persist-to .wrangler/state --config wrangler.local.jsonc
npx --yes wrangler@4.177.0 d1 execute DB --local --persist-to .wrangler/state --config wrangler.local.jsonc --command "SELECT name FROM d1_migrations ORDER BY id;"
```

Releases 1.22.0 and 1.22.1 both have 12 migration files, from `0001_auth.sql` through `0012_response_transfers.sql`. The first list shows the pending files. After applying them, the second list should show no outstanding migrations and the ledger should list all twelve. Wrangler records D1 migrations in `d1_migrations`; do not split the SQL files manually or create their tables separately.

Start the local service:

```sh
npx --yes wrangler@4.177.0 dev --local --ip 127.0.0.1 --port 8787 --inspector-ip 127.0.0.1 --inspector-port 9230 --persist-to .wrangler/state --config wrangler.local.jsonc
```

When the service is ready, open <http://127.0.0.1:8787>. In a second terminal (use `curl.exe` on Windows if needed):

```sh
curl --fail http://127.0.0.1:8787/healthz
```

Expect HTTP 200 with `{"status":"ok"}`. Using fictional accounts and guest details, try registration, sign-in, an invitation, an anonymous response, confirmation, a series, an appointment link, a confirmed booking and a calendar download. Press **Ctrl+C** to stop; the same dev command starts with your existing local records. Development terminal output can display request paths, so keep real private invitation or subscription links out of testing. These commands use only the local database. Do not add `--remote` or open a public tunnel.

The local 1.22.0 verification applied all twelve D1 migrations and exercised an actual Worker: team membership, voting, confirmation, calendar files, shared schedule conflicts, an appointment and private receipt, and password-confirmed account export. The same local database retained the account and activities after a restart. See [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) and [Workers local development](https://developers.cloudflare.com/workers/local-development/).

## 3. Inspect the deployment package

Stop the local service and run from the same project directory:

```sh
npx --yes wrangler@4.177.0 deploy --dry-run --outdir .wrangler/dry-run --config wrangler.local.jsonc
```

This prepares an upload package without publishing a Worker or changing a cloud D1 database. Check the displayed `env.DB` binding and Total Upload. For example, a clean 1.22.0 build with only its current download contains 84 assets and a 7,975,692-byte entry file. The build preserving twenty prior release downloads contains 124 assets and a 14,609,409-byte entry file. Both passed Wrangler's local package inspection. The two contain different download sets. Use the current [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) for real upload size, startup time, CPU and memory budgets and the [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) for database capacity. Local execution does not measure the limits or concurrency of your cloud account.

## 4. Publish only when you intend to go live

The following section uses a Cloudflare account, creates resources or publishes a service, and may incur usage charges. First confirm your own account, a new dedicated Worker name, a new dedicated D1 database name and the hosting plan. Perform these steps in your own terminal.

```sh
npx --yes wrangler@4.177.0 login
npx --yes wrangler@4.177.0 whoami
```

Copy `wrangler.local.jsonc` to `wrangler.deploy.jsonc`. Set `name` to your own unused Worker name and add the chosen account's `account_id` at the root of the configuration (the ID shown in your account details). Verify that account before creating resources, and make sure the name does not belong to an existing Worker: `deploy` updates a same-named Worker. Do not publish yet; leave the placeholder database ID temporarily.

```sh
npx --yes wrangler@4.177.0 d1 create YOUR_NEW_DATABASE_NAME --update-config=false --config wrangler.deploy.jsonc
```

Replace `YOUR_NEW_DATABASE_NAME` with your own new database name. Keep the real name and UUID returned by the create command. Do not let automatic configuration overwrite an existing deployment.

Complete and verify these settings in `wrangler.deploy.jsonc`:

| Field | Setting |
| --- | --- |
| `name` | The dedicated new Worker name in your account |
| `account_id` | Your verified account ID |
| `d1_databases[0].database_name` | The actual new D1 name |
| `d1_databases[0].database_id` | Its actual returned D1 UUID |
| `workers_dev` | Set to `true` only when you intentionally enable your own `workers.dev` address, or leave it `false` and configure an authorized [HTTPS custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) separately |

Keep binding name `DB`, the migration directory, entry point and privacy settings unchanged. Keep `preview_urls: false`, replace the original placeholder with the returned database UUID, and never publish credentials or production environment files. Confirm the actual account and database before inspecting pending migrations:

```sh
npx --yes wrangler@4.177.0 d1 info YOUR_NEW_DATABASE_NAME --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 d1 migrations list YOUR_NEW_DATABASE_NAME --remote --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 deploy --dry-run --outdir .wrangler/dry-run --config wrangler.deploy.jsonc
```

After confirming this is your **new empty database**, its twelve migrations and the intended Worker name, the following commands write to the cloud database and publish:

```sh
npx --yes wrangler@4.177.0 d1 migrations apply YOUR_NEW_DATABASE_NAME --remote --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 d1 migrations list YOUR_NEW_DATABASE_NAME --remote --config wrangler.deploy.jsonc
npx --yes wrangler@4.177.0 deploy --config wrangler.deploy.jsonc
```

No migrations should remain. Use the final authorized HTTPS URL to check `/healthz`, registration, sign-in, both kinds of event confirmation, team permissions, a test appointment and calendar downloads before admitting participants. The Worker uses the actual request's origin and protocol; the Node deployment's `HOST`, `PORT`, `DATABASE_PATH` and `PUBLIC_ORIGIN` do not configure this deployment.

Disable invocation logs, traces, Logpush or other access logs that capture complete request URLs in Cloudflare and any proxy. Private invitation and calendar subscription credentials may be in the URL path. Booking management keys use URL fragments, and the booking identifier in the path is private too. Removing query strings alone is insufficient. Monitor health, error rates and response times without recording private content. See [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) and [security guidance](SECURITY.md).

### Update an existing database

The new-resource and first-migration commands above are not an upgrade procedure for an existing production database. Follow [upgrading and recovery](DEPLOYMENT.md#updating-an-existing-installation), keeping the original Worker and database binding. Verify applied migrations against the actual schema. If an older hosting process applied SQL separately, an empty `d1_migrations` ledger does not mean every initial migration should be rerun; reconcile the previously applied schema using your provider's supported migration process.

Before changing a live database, block access that could change records, establish an authorized complete private backup, and verify recovery in an independent environment. Choose the appropriate [D1 Time Travel and backup](https://developers.cloudflare.com/d1/reference/time-travel/) process. Rolling back a Worker version does not restore the database. The SQLite file backup and preflight commands, including `PRAGMA integrity_check`, are not D1 checks; D1 uses its own migration and recovery processes.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `/healthz` is not HTTP 200 | Verify the built entry point, exact `DB` binding and target database, then check the migration list and ledger. Local CLI and dev must share the same configuration and persistence directory. Do not delete the database to fix a migration. |
| The local server will not start | Make sure application port 8787 and inspector port 9230 are free. The dev command explicitly sets loopback addresses and both ports, avoiding automatic interface or port discovery. Use a local-development environment with loopback networking if your container restricts it. |
| Source download is missing or outdated | Run `npm run release:source` from the target release, then `npm run build`. Keep the original historical archives and checksums when updating a site. |
| Login or management is refused | Use the same loopback HTTP address for local testing, and the same final HTTPS domain for a public service. Verify the account, session and database binding. |
| Size or startup limit | Inspect the actual dry-run size and deployment report, then choose an appropriate hosting plan or [self-hosted setup](DEPLOYMENT.md). Do not weaken password hashing, truncate calendar data or remove published historical archives to meet a CPU budget. |

Configuration and commands: [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/) · [Workers commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/) · [D1 commands](https://developers.cloudflare.com/workers/wrangler/commands/d1/).
