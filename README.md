# iBeX Home Web

iBeX product website, website accounts, subscriptions and administration.

## Supported deployments

- Sites / Cloudflare: D1 and R2 bindings, `npm run build`.
- Ubuntu / VPS: Node.js, PostgreSQL and S3-compatible storage, `npm run build:vps`; follow `docs/vps-migration/deployment-runbook.md`.
- Run `npm run quality:vps` before a VPS release. A build or an unconfigured smoke test does not verify real database, email, SMS, payment credentials.

## Vibration Analysis module

The Home Web environment menu opens the Vibration Analysis Vue workspace at `/vibration`. The module source is based on Vibration Analysis v0.8.9, published Sites version 26 and commit `4b23af73ab5c03c9b0c755202e8d14784f71c68b`. Both Home Web build targets build its locked dependency set into `public/vibration/`.

The shared runtime uses `vibration_*` tables for profiles, roles and AI settings. Raw measurements and analysis remain in the Vibration IndexedDB workspace. A Home Web owner can grant Vibration roles to signed-in Home Web members. An owner-private Sites preview can use `VIBRATION_SITES_OWNER_EMAIL` for its authenticated test owner.

Vibration AI settings use `VIBRATION_AI_KEY_ENCRYPTION`, a base64-encoded 32-byte encryption key. Model access requires credentials configured inside the Vibration workspace. Run the module regression suite with `npm --prefix modules/vibration test`.

## Application ownership

`app/api/` owns authorization, validation and persistence. `app/lib/` contains domain rules. `public/concept.html` and its ordered enhancement scripts render the public site; `app/account/` is the signed-in customer experience. Keep customer text bilingual and separate from administrator diagnostics. Read `RELEASE-GOVERNANCE.md` before changing accepted behavior.

## Retention maintenance

VPS runs retention at startup and hourly using a process-local, ephemeral maintenance credential. It deletes expired chat history globally and cleans up up to 50 due accounts per run, including private profile objects. Storage deletion failures retain the database pointer for retry. Cloudflare exports a `scheduled` handler and an hourly request-triggered backstop; the hosting operator must attach an hourly cron trigger for cleanup during complete site inactivity. Do not claim the backstop is an unattended scheduler.

## Public interface scripts

Existing public enhancements form an ordered rendering pipeline. Do not reorder them or add another wrapper for a global renderer without a browser regression check. New domain rules belong in tested modules. A broad rewrite of this pipeline is a separate migration; this release makes bounded fixes.


## Prerequisites

- Node.js `>=22.13.0`
- Linux with `flock`, `curl`, and GNU `timeout`

## Sites Lifecycle

The Sites lifecycle CLI runs the locked dependency install before returning this checkout. Edit the source under `app/`, then checkpoint when a coherent milestone is ready to inspect or share. The remote Sites builder runs `npm run build` against the pushed commit. Do not repeat install or build as a normal pre-checkpoint step.

This starter does not use `wrangler.jsonc`.

`install:ci` is intentionally a single, non-retrying `npm ci`. It refuses a concurrent install for the same project, consumes a matching image-seeded npm cache with `--prefer-offline` while retaining registry fallback for a missing cache object, otherwise downloads and verifies the complete vinext tarball recorded in `package-lock.json`, limits npm to one socket, and terminates a stalled install. `build` applies a short timeout and then validates the Sites artifact. These helpers target Linux and use GNU `timeout`; they are not native macOS scripts.

Scripts that need writable project-scoped home, npm, XDG, and temporary paths use `scripts/sites-env.sh`. The `dev` and `start` scripts honor the caller's runtime environment and keep Wrangler logs inside the checkout. The generated `.sites-runtime/` directory is disposable and ignored by Git.

## Included Shape

- edit site code under `app/`
- `.openai/hosting.json` declares optional Sites D1 and R2 bindings
- `vite.config.ts` simulates declared bindings for local development
- `db/index.ts` reads the D1 binding from the Cloudflare Worker environment
- `db/schema.ts` and `db/schema.postgres.ts` define the application schemas
- `examples/d1/` contains an optional D1 example surface
- `drizzle.config.ts` supports local migration generation when needed

## Diagnostic Commands

- `npm run install:ci`: perform the one bounded lockfile install
- `npm run dev`: start the Vite/Vinext development server
- `npm run build`: build and validate the deployable Sites artifact
- `npm run start`: start the built Vinext application
- `npm test`: build, validate, and verify the rendered development-preview metadata
- `npm run validate:artifact`: recheck an existing artifact's manifest and ESM `default.fetch` export
- `npm run db:generate`: generate Drizzle migrations after schema changes

## V90 configuration

The VPS example environment covers database, storage, email, SMS and verification. PM2 reload and the Node application exclude retired AI settings. Deployment applies only normal schema migrations. The V88 transfer archive remains intact, and the original restore tool is available at the V88 commit.

Use build and validation commands for targeted diagnosis after a remote failure, not as part of the normal checkpoint path.

The timeout defaults can be overridden for a controlled canary with `SITES_INSTALL_TIMEOUT`, `SITES_INSTALL_KILL_AFTER`, `SITES_BUILD_TIMEOUT`, and `SITES_BUILD_KILL_AFTER`. A timeout fails the command; the helpers never retry an unchanged install or build.

## Learn More

- [vinext Documentation](https://github.com/cloudflare/vinext)
- [Drizzle D1 Guide](https://orm.drizzle.team/docs/get-started/d1-new)
