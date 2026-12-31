# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, etc.) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Object storage:** `docker compose exec minio silo healthcheck ready` — expect exit code 0
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `minio` — S3-compatible object storage, API on port `9000`, console on `http://localhost:9001`, user/password `streamtube`. Uses `pgsty/silo`, a community fork: MinIO no longer publishes its own images, and the executable is named `silo`
- `video-worker` — consumes the `video-processing` queue (metadata and thumbnail with FFmpeg). Same code and image as the API, in its own process, with no HTTP port
- `redis` — Redis 8, port `6379`, backs the BullMQ job queue. Must keep `maxmemory-policy noeviction`

The development image includes FFmpeg because tests run in `nestjs-api`. The API process itself must never run it: video processing belongs to the worker.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db

# Tear down the entire environment
docker compose down
```

### Video worker

`docker compose up -d` also starts `video-worker`, unlike the API server, which is started by hand. On a fresh clone it keeps restarting until `npm install` runs in `nestjs-api`; after that it recovers by itself.

```bash
docker compose logs -f video-worker      # ready when it prints "Consuming queue video-processing"
docker compose restart video-worker      # required after changing code: it has no watch mode
docker compose stop video-worker         # the API keeps working; jobs wait in the queue
```

- It takes about 30 seconds to start, because the code is compiled from the mounted volume. Types are not checked at that point: run `npx tsc --noEmit`.
- When stopped, it finishes the video in progress before exiting. If it dies instead, the queue delivers the video again about a minute after it is back.
- The `start:worker:*` scripts use `exec` so that the stop signal reaches Node. Without it, the shell started by npm receives the signal and the job is cut in half.
- Only this process consumes the queue: never import `VideoProcessingModule` in `AppModule`.

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker:prod                # Run the compiled video worker

npm test                                 # Unit tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests (always with --runInBand)

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run openapi:export                   # Rewrite openapi.json; run after changing an endpoint or DTO
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Every Jest run uses a dedicated database, never the development one: `src/test/global-setup.ts` drops and recreates `${DB_NAME}_test` (`streamtube_test`) and applies the migrations before the first suite. It also switches the run to the `-test` buckets and to the `streamtube_test` queue prefix. Set `TEST_DB_NAME` (must end in `_test`) to use another database, e.g. to run the unit/integration and e2e commands at the same time — in that case also give one of them different `S3_BUCKET_VIDEOS`, `S3_BUCKET_THUMBNAILS` and `QUEUE_PREFIX` values, since those are shared otherwise.

Within a run, integration and e2e suites share that single test database. They **must** be run with `--runInBand`:

```bash
docker compose exec nestjs-api npm test -- --runInBand
docker compose exec nestjs-api npm run test:e2e   # already configured
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles: ["dotenv/config"]` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Two entry points share this codebase: `src/main.ts` (`AppModule`, the HTTP API) and `src/worker.ts` (`WorkerModule`, the video worker, with no HTTP server)
- Each domain feature gets its own module (e.g., `AuthModule`, `VideosModule`) registered in `AppModule`; `VideoProcessingModule` is the exception, registered only in `WorkerModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Videos

Upload, processing, streaming and download of videos, delivered in Phase 03. Decisions (TD-01 to TD-14) are in `docs/decisions/technical-decisions-phase-03-videos.md`, and the full API contract in `docs/phases/phase-03-videos/phase-03-videos.md`.

### Flow

1. `POST /videos` creates the row as `draft` and opens a multipart upload in the storage.
2. The client asks for signed URLs and sends each part with `PUT` directly to the storage. Interrupted uploads continue with only the missing parts, for up to 24 hours.
3. `POST .../upload/complete` joins the parts, checks the real size, enqueues the job and moves the video to `processing`.
4. The worker reads the file from the storage by signed URL, stores the metadata and the thumbnail and moves the video to `ready`, or to `error` with a reason.
5. The owner gets a signed URL to stream (`Range` / `206`, answered by the storage) or download.

**Video bytes never pass through the API.** Do not add an endpoint that receives or returns them.

### Endpoints

All require a JWT and only serve the owner. A video of someone else answers `404 VIDEO_NOT_FOUND`, exactly like one that does not exist.

| Endpoint | Purpose |
|---|---|
| `POST /videos` | Create the draft and open the upload |
| `GET /videos` | List the owner's videos, newest first (`page`, `limit`). Added for the video screens, outside the Phase 03 plan |
| `GET /videos/{public_id}` | Status, metadata, error reason and thumbnail URL |
| `GET /videos/{public_id}/upload` | Parts received and missing, to resume |
| `POST /videos/{public_id}/upload/parts` | Sign upload URLs (valid for 1 hour) |
| `POST /videos/{public_id}/upload/complete` | Finish the upload and enqueue the processing; safe to repeat |
| `GET /videos/{public_id}/stream` | Playback URL (6 hours) |
| `GET /videos/{public_id}/download` | Download URL with the original filename (6 hours) |

`public_id` is a random 11-character id. The internal `id`, the `upload_id` and the storage keys are never exposed.

### Modules

| Folder | Responsibility | Loaded by |
|---|---|---|
| `src/videos/` | Entity `Video` (belongs to a channel), controller, upload (`VideoUploadService`), queries and URLs (`VideosService`), status transitions (`VideoStatusService`) | API; the worker loads only `VideoStatusModule` |
| `src/storage/` | `StorageService`, the only code that talks to S3 | API and worker |
| `src/queue/` | Job contract and `VideoProcessingProducer` | API and worker |
| `src/media/` | `MediaService`: runs `ffprobe`/`ffmpeg` and decides which formats are accepted | Worker |
| `src/video-processing/` | `VideoProcessor` (queue consumer) and `VideoProcessingService` | Worker |

### Status

`draft` → `processing` → `ready` or `error`. A `draft` also goes to `error` when the file does not have the declared size.

- Change it only through `VideoStatusService`: each transition is an `UPDATE` conditioned on the current status, so repeated calls and duplicated jobs never move a video backwards.
- `error_reason` is one of `UPLOAD_SIZE_MISMATCH`, `INVALID_VIDEO_FILE`, `UNSUPPORTED_FORMAT`, `PROCESSING_FAILED`.

### Queue

- BullMQ queue `video-processing`, job `process-video`, payload `{ "video_id": "<uuid>" }`. The video id is also the job id, so a video never has two jobs.
- The job is enqueued **before** the video leaves `draft`, so the worker must accept a `draft` video.
- Temporary failures: 3 attempts with exponential backoff from 30 seconds, then `PROCESSING_FAILED`. Rejected files (`MediaRejectedError`) end at the first attempt. The original file is always kept.

### Storage

- Two private buckets, created on startup: `S3_BUCKET_VIDEOS` (`{id}/original.{mp4|webm}`) and `S3_BUCKET_THUMBNAILS` (`{id}/default.jpg`).
- `S3_ENDPOINT` is the address the containers use. `S3_PUBLIC_ENDPOINT` only signs URLs for clients outside Docker; signing with the wrong one produces URLs that do not open.

### Accepted formats

MP4 (H.264 with AAC) and WebM (VP8, VP9 or AV1 with Opus or Vorbis), with or without audio. Files are served as uploaded, never converted. Uploaded files are untrusted: keep the protocol and format lists of `MediaCommandRunner` restricted.

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
