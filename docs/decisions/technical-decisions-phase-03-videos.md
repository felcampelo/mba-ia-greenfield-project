---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-29
scope_description: "Backend foundation for video upload and processing: job queue, resumable 10GB direct-to-storage upload, storage client and layout, worker topology, FFmpeg metadata/thumbnail extraction, playable formats, streaming and download delivery, unique URL, status lifecycle, and failure handling."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers the storage and queue integrations, the upload handshake, the video worker, and the streaming/download endpoints. Covered by every TD below.
- `next-frontend/` — Frontend deferred: the Phase 03 capabilities list no screens, and the frontend is out of scope for this phase. No frontend-only decision in this document. The `Cross-layer` TDs fix the contract a future client will follow.

**Inherited constraints (not reopened):** object storage is S3, with MinIO locally (`docs/diagrams/software-arch.mermaid`); namespaced config plus Joi validation (`phase-01-configuracao-base/TD-02`, `TD-03`); global JWT guard with `@Public()` opt-out (`phase-02-auth/TD-02`); class-validator DTOs (`phase-02-auth/TD-06`); `{ statusCode, error, message }` error contract (`phase-02-auth/TD-07`).

**Installed versions checked** (`nestjs-project/package-lock.json`): `@nestjs/core` 11.1.16, `typeorm` 0.3.28, `pg` 8.20.0. Runtime image: `node:25.6.0-slim`. The project compiles to CommonJS and is tested with Jest 30, which matters for ESM-only packages.

---

## TD-01: Message Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the queue as "TBD". The load is few jobs, each lasting seconds to minutes, so crash recovery, retries and NestJS integration matter more than throughput. The choice adds (or avoids) a Compose service and constrains TD-07 and TD-14.

**Options:**

### Option A: BullMQ on Redis
- Jobs live in Redis; the worker holds a renewable lock per job, and a job whose worker dies returns to the queue. Integrates through the official `@nestjs/bullmq` module (11.0.5 supports NestJS 11 and BullMQ 3 to 6).
- **Pros:** Redis is BullMQ's default backend and, per its docs, the most battle-tested. Retries, exponential backoff, `UnrecoverableError` and de-duplication by `jobId` are built in. CommonJS packages, compatible with the current Jest setup.
- **Cons:** Adds a Redis service, which must run with `maxmemory-policy=noeviction` and persistence. Saving to PostgreSQL and enqueueing are two separate writes, so the gap between them must be handled (TD-14).

### Option B: BullMQ on PostgreSQL
- Same BullMQ API, with jobs stored in a dedicated schema of the existing PostgreSQL 17 (BullMQ 6 only).
- **Pros:** No new infrastructure. Same retry and lock features as Option A.
- **Cons:** Newer backend than Redis. `@nestjs/bullmq` 11.0.5 has no root `backendFactory` option (it appears in the ESM-only 12.x line), so wiring needs a process-wide override. BullMQ migrations become an extra deploy step beside TypeORM's. The guide documents no way to enqueue inside the application's own transaction.

### Option C: pg-boss (PostgreSQL)
- Job queue native to PostgreSQL 13+. `send()` accepts a `db` adapter, so the job can be created in the same transaction that updates the video.
- **Pros:** No new infrastructure. Atomic "status changed + job created", which removes the dual-write gap. Heartbeats detect dead workers on long jobs.
- **Cons:** No official NestJS module and no TypeORM adapter: both must be written. Version 12 is ESM-only, a compatibility risk with this CommonJS + Jest project. The queue shares load and failure domain with the main database, unlike the separate container in the diagram.

### Option D: RabbitMQ
- Dedicated AMQP broker, used through `@golevelup/nestjs-rabbitmq` or `@nestjs/microservices`.
- **Pros:** Mature, language-agnostic broker; suits several independent consumers.
- **Cons:** 30-minute default delivery acknowledgement timeout, which long jobs must raise. Delayed retries need dead-letter/TTL topology instead of one option. `@golevelup/nestjs-rabbitmq` 9 requires NestJS ≥ 11.1.24, above the installed version. Heaviest option for a single consumer.

**Evidence:** [BullMQ PostgreSQL backend](https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/postgresql.md), [BullMQ production guide](https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/going-to-production.md), [pg-boss adapters](https://github.com/timgit/pg-boss/blob/master/docs/api/adapters.md), [pg-boss queues](https://github.com/timgit/pg-boss/blob/master/docs/api/queues.md), [RabbitMQ consumers](https://www.rabbitmq.com/docs/consumers); peer versions from the npm registry.

**Recommendation:** **Option A (BullMQ on Redis)** — It is the only option with an official NestJS 11 module, CommonJS packages and a mature backend, and it matches the diagram's separate queue container. The cost is one more service and a dual write that TD-14 must cover. Option C is the strongest alternative if avoiding Redis and getting an atomic enqueue matter more than ready-made integration. Because A and B share the same API, moving from Redis to PostgreSQL later stays cheap.

**Decision:** A (BullMQ on Redis)
**Libraries:** bullmq@^6.x, @nestjs/bullmq@^11.x, ioredis@^5.x

---

## TD-02: Upload Protocol and Resume Strategy

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload"

**Context:** The file must not pass through the API, the draft must exist as soon as the upload starts, and "Pontos de Atenção" requires resuming after a connection failure. S3 caps a single `PUT` at 5 GB, so one presigned `PUT` cannot carry 10GB. The handshake lives on both sides: the backend issues it and the client executes it.

**Options:**

### Option A: S3 multipart with presigned part URLs
- The API creates the draft and the multipart upload, then signs one URL per part. The client sends parts straight to storage and calls the API to complete. To resume, the API uses `ListParts` to report which parts already arrived and signs only the missing ones.
- **Pros:** No file bytes reach the API. Resume state lives in storage, not in the client. Parts can be sent in parallel and retried alone. No extra service; works on both S3 and MinIO. The API runs the completion, so it knows exactly when to enqueue processing.
- **Cons:** Chunking, retry and progress logic falls on the client. More endpoints (start, sign parts, list parts, complete, abort). Storage must be reachable by the client (TD-03).

### Option B: tus protocol through a dedicated `tusd` service
- A separate `tusd` container receives resumable uploads and writes them to S3 as multipart; hooks notify the API.
- **Pros:** Open resumable-upload standard with ready-made clients. Bytes bypass the API.
- **Cons:** Every byte still crosses an application-side service that buffers parts on local disk. Authentication and draft creation go through hooks, and tusd's docs warn that hooks are usually not retried. One more service to run and secure.

### Option C: tus server embedded in the API (`@tus/server` + `@tus/s3-store`)
- Same protocol, mounted inside the NestJS process.
- **Pros:** Standard protocol and direct access to the application's services.
- **Cons:** The whole file passes through the API, which breaks the phase's requirement. ESM-only packages.

**Evidence:** [S3 upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html), [S3 multipart limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [ListParts](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListParts.html), [CompleteMultipartUpload](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CompleteMultipartUpload.html), [MinIO API settings](https://github.com/minio/minio/blob/master/docs/config/README.md), [tusd S3 backend](https://github.com/tus/tusd/blob/main/docs/_storage-backends/aws-s3.md), [tusd hooks](https://github.com/tus/tusd/blob/main/docs/_advanced-topics/hooks.md).

**Recommendation:** **Option A (S3 multipart with presigned part URLs)** — It is the only option where file bytes touch neither the API nor an extra service, and it resumes from what storage actually holds. The cost is more client logic. Proposed parameters: 10GB read as 10 GiB (10,737,418,240 bytes); 64 MiB parts (160 parts for the largest file, far below the 10,000 limit); part URLs valid for 1 hour and re-issued on demand; a 24-hour resume window, which is MinIO's default expiry for unfinished uploads. The declared size is checked at the start and the real object size again at completion, because the declaration alone is not trustworthy.

**Decision:** A (S3 multipart with presigned part URLs) — with the proposed parameters: 10 GiB limit, 64 MiB parts, 1-hour part URLs, 24-hour resume window.

**Revisions:**

- 2026-12-29 — When the real object size differs in any way from the declared size at completion, the object is deleted and the video goes from `draft` to `error` with the reason recorded; the user starts a new upload (closes AMB-3). Rationale: Simple rule with no ambiguous state.

---

## TD-03: Storage Host Used in Presigned URLs

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Inside Compose the API reaches storage by its service name, but a client outside Docker cannot resolve that name. The signature covers the `Host` header, so the host cannot be swapped after signing. The choice spans Joi schema, `.env.example`, `compose.yaml` and the storage service. Applies if TD-02 or TD-10 uses presigned URLs.

**Options:**

### Option A: Two endpoints — internal and public
- Server-side calls use an internal endpoint (the Compose service name); a second endpoint, used only to sign URLs, holds the address the client sees (`http://localhost:9000` in development).
- **Pros:** Explicit, with no DNS tricks. Signing is a local computation, so the API never connects to the public address. Same shape in production (private endpoint plus public domain). Tests running inside the container can point the public endpoint at the service name.
- **Cons:** Two variables to keep right; a wrong public value only fails when the client uses the URL.

### Option B: One hostname valid inside and outside Docker
- A Compose network alias and a host-side name resolve to the same storage address.
- **Pros:** A single variable and a single client.
- **Cons:** Depends on each machine's name resolution, possibly a manual `hosts` entry for every developer and evaluator.

### Option C: Reverse proxy in front of storage
- A proxy publishes storage and rewrites `Host` to the internal name.
- **Pros:** One public entry point, close to a production topology.
- **Cons:** One more service, through which every 10GB upload would pass. Proxy limits and buffering need tuning.

**Evidence:** [AWS SDK v3 request presigner](https://github.com/aws/aws-sdk-js-v3/blob/main/packages/s3-request-presigner/README.md), [SigV4 query-string authentication](https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html).

**Recommendation:** **Option A (two endpoints)** — It costs one extra variable and works on any machine without host configuration. It respects the "never `localhost`" rule in `CLAUDE.md`: containers still connect by service name, and `localhost` appears only as the address handed to a client outside Docker.

**Decision:** A (Two endpoints — internal and public)

---

## TD-04: S3 Client Library

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** API and worker need a client for S3 in production and MinIO locally, including signed multipart parts if TD-02 is Option A.

**Options:**

### Option A: AWS SDK for JavaScript v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`)
- Official S3 client; a custom endpoint and path-style addressing point it at MinIO.
- **Pros:** Every multipart command (create, sign part, list, complete, abort) is public API. Same code on S3 and MinIO. CommonJS build available.
- **Cons:** More verbose. Since v3.729 it adds CRC32 checksums by default, so signed part URLs should set `requestChecksumCalculation: 'WHEN_REQUIRED'` to avoid signing a checksum the client did not compute.

### Option B: MinIO JavaScript client (`minio`)
- MinIO's own SDK for S3-compatible storage.
- **Pros:** Compact API with short helpers for presigned `GET` and `PUT`.
- **Cons:** TD-02 needs low-level multipart calls that the source does not offer as public API: starting an upload is marked `@internal` and `listParts`, required to resume, is `protected`. Its server project has been archived, which raises doubt about long-term maintenance.

**Evidence:** [AWS SDK v3 checksum selection](https://github.com/aws/aws-sdk-js-v3/blob/main/packages-internal/checksums/src/submodules/flexible-checksums/getChecksumAlgorithmForRequest.ts), [AWS SDK v3 custom endpoint](https://github.com/aws/aws-sdk-js-v3/blob/main/supplemental-docs/CLIENTS.md), [minio-js client source](https://github.com/minio/minio-js/blob/master/src/internal/client.ts).

**Recommendation:** **Option A (AWS SDK v3)** — TD-02 depends on starting uploads and listing parts, which are public in this SDK and internal or protected in the other. What is lost is only brevity.

**Decision:** A (AWS SDK for JavaScript v3)
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

---

## TD-05: MinIO Distribution for the Local Environment

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** MinIO as local storage is already decided and is not reopened; what is open is **where the image comes from**. The `minio/minio` repository is archived and its README says it is no longer maintained. On 2026-12-29, anonymous requests for `minio/minio` and `minio/mc` were refused by Docker Hub and not found on Quay, so the usual Compose snippet no longer starts on a clean machine. The same applies to the common `minio/mc` init container for creating buckets.

**Options:**

### Option A: Community fork image (`pgsty/silo`, formerly `pgsty/minio`), pinned by tag
- Independent AGPLv3 fork of the MinIO server that publishes public multi-arch images. It keeps the S3 protocol and the `MINIO_*` variables, but renames the executable to `silo`.
- **Pros:** Public image, no license or build. Active: latest release dated 2026-12-26, with security fixes.
- **Cons:** Third-party maintainer, not affiliated with MinIO. The product name differs from "MinIO" in the diagram, which the documentation must explain.

### Option B: AIStor Free (MinIO's official successor image)
- Image published by MinIO on Quay under a proprietary free license.
- **Pros:** Comes from the original vendor and is maintained.
- **Cons:** S3 operations are blocked until a license is installed, so every developer and evaluator must obtain one. Terms limit it to a single node, for development and test.

### Option C: Build the archived MinIO source in our own Dockerfile
- Compiles the last upstream version from source (Go 1.24+).
- **Pros:** Original MinIO code, with no third party and no license step.
- **Cons:** Slow first build. No further security fixes.

**Evidence:** [MinIO README](https://github.com/minio/minio), [pgsty/silo README](https://github.com/pgsty/silo), [AIStor container install](https://docs.min.io/aistor/installation/container/install/), [AIStor Free agreement](https://www.min.io/legal/aistor-free-agreement); registry availability checked with `docker manifest inspect`.

**Recommendation:** **Option A (community fork, pinned)** — It is the only option that starts with a plain `docker compose up` on a clean machine, with no license and no build. The risk is trusting a third-party image, limited here because it is used only locally and the application speaks standard S3. Option C is the fallback if only original MinIO code is acceptable.

**Decision:** A (Community fork image `pgsty/silo`, pinned by tag)

**Revisions:**

- 2026-12-29 — Integration and E2E tests use the same S3-compatible container from Compose, with dedicated test buckets. This prevails over the testing guide's local-filesystem storage strategy, which must be updated during implementation (closes IC-1). Rationale: A filesystem adapter cannot issue presigned URLs, assemble multipart uploads or answer `Range`, which would leave the core of the phase untested.

---

## TD-06: Bucket and Object Key Organization

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** API and worker must agree on where each file lives. Videos and thumbnails differ in size, access pattern and future exposure. "Pontos de Atenção" asks for storage growth to be planned from the start.

**Options:**

### Option A: One private bucket with prefixes
- `videos/{videoId}/original.{ext}` and `videos/{videoId}/thumbnail.jpg` in the same bucket.
- **Pros:** One bucket to configure. Everything about a video sits under one prefix, easy to delete together.
- **Cons:** Access and lifecycle rules must be written per prefix. Making only thumbnails public later is more error-prone.

### Option B: Two private buckets, one per file type
- A videos bucket with `{videoId}/original.{ext}` and a thumbnails bucket with `{videoId}/default.jpg`. Both private in this phase.
- **Pros:** Access, lifecycle and cost can be set per type. Thumbnails can become public or go behind a CDN later without moving objects or touching videos.
- **Cons:** Two buckets to create and configure. Deleting a video touches both.

### Option C: Private videos bucket, public thumbnails bucket
- Same split, with anonymous read on thumbnails from day one.
- **Pros:** Permanent, cacheable thumbnail URLs with no signing.
- **Cons:** Exposes images of videos nobody has published yet, before Phase 04 defines publication and visibility.

**Recommendation:** **Option B (two private buckets)** — It separates two kinds of file with different futures at almost no cost, and exposes nothing before Phase 04. Keys use the internal video UUID, never the user's filename (which goes to the database), so they cannot collide or carry unsafe characters. The trade-off is signing thumbnail URLs for now.

**Decision:** B (Two private buckets, one per file type)

---

## TD-07: Worker Runtime Topology

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The diagram shows a "Video Worker" separate from the API. What is open is how it runs and where its code lives. Depends on TD-01.

**Options:**

### Option A: Separate container, same codebase
- A second entry point in `nestjs-project/` starts a NestJS application context with no HTTP server. A new Compose service runs it from an image that includes FFmpeg.
- **Pros:** FFmpeg's CPU use and crashes do not affect the API. Reuses entities, config and storage code. The worker can be scaled or restarted alone. Matches the diagram.
- **Cons:** One more service, and a second image or build stage. API and worker deploy from the same code version.

### Option B: Worker inside the API process
- The API registers the queue consumer itself, optionally as a sandboxed child process.
- **Pros:** Simplest setup; no new service.
- **Cons:** Processing competes with requests for the same container's CPU and memory. The API image carries FFmpeg. Contradicts the diagram and weakens "sem impacto na performance".

### Option C: Separate container in a new subproject
- A `video-worker/` project with its own dependencies.
- **Pros:** Full isolation, including dependencies.
- **Cons:** Duplicates entities, config and storage code, or forces a shared package, which the repository does not have.

**Evidence:** [NestJS standalone applications](https://docs.nestjs.com/standalone-applications), [NestJS queues](https://docs.nestjs.com/techniques/queues).

**Recommendation:** **Option A (separate container, same codebase)** — It isolates the heavy work, as the phase asks, without duplicating the domain model. The cost is one more Compose service. One job at a time per worker is enough locally, and more replicas can be added later.

**Decision:** A (Separate container, same codebase)

---

## TD-08: Metadata and Thumbnail Extraction

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The diagram already sets FFmpeg as the tool. What is open is how the worker calls it and how it reads a file of up to 10GB. The development machine has about 36 GB of free disk, shared with the stored originals. Depends on TD-07.

**Options:**

### Option A: System FFmpeg, reading from storage over HTTP
- `ffprobe` and `ffmpeg` come from the image's Linux packages and run as child processes. They receive a signed internal URL and seek within it by byte range.
- **Pros:** Reads only the parts it needs, with no local copy of the video. No wrapper library. Starts at once, even for large files.
- **Cons:** Depends on storage staying reachable during the job. Files with unusual structure may cause many small reads. Argument handling and output parsing are ours.

### Option B: System FFmpeg on a full temporary copy
- The worker downloads the original to disk, processes it and deletes it.
- **Pros:** Local reads are predictable and independent of the network once downloaded.
- **Cons:** Up to 10GB of temporary disk per job, plus the download time, just to read a header and one frame. Needs cleanup after crashes.

### Option C: npm packages (`fluent-ffmpeg` with `ffmpeg-static`/`ffprobe-static`)
- A JavaScript wrapper plus binaries installed through npm.
- **Pros:** No change to the image; fluent API.
- **Cons:** `fluent-ffmpeg` is deprecated and its README says it no longer works properly with recent FFmpeg versions. Binary versions depend on third-party packages.

**Evidence:** [FFmpeg documentation](https://ffmpeg.org/ffmpeg-all.html) (`http` protocol `seekable`, `-ss` as input option, `-frames:v`), [fluent-ffmpeg README](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg).

**Recommendation:** **Option A (system FFmpeg over HTTP)** — Extracting metadata and one frame does not justify copying 10GB, especially with limited disk. It depends on storage being available, which TD-14's retries cover. Proposed output: duration, width, height, video codec, audio codec, container and size as typed columns, plus one JPEG frame taken at 10% of the duration, which avoids the black opening frame. Uploaded files are untrusted, so the call must restrict FFmpeg's allowed protocols and have a time limit.

**Decision:** A (System FFmpeg, reading from storage over HTTP) — with the proposed output: duration, resolution, codecs, container and size, plus one frame at 10% of the duration.

---

## TD-09: Accepted Formats and Playable Output

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)"

**Context:** Range streaming only helps if the browser can play the file. MP4 and WebM are broadly supported; MOV and MKV are not reliable. Either uploads are restricted or the worker converts them. The rule affects what the client may send, worker time and storage used. Depends on TD-08.

**Options:**

### Option A: Accept only web-playable files and serve the original
- Only MP4 and WebM with browser-supported codecs. The type is checked at the start of the upload and confirmed by `ffprobe` afterwards; an incompatible file ends in error.
- **Pros:** Light processing, limited to what the phase lists. One copy of each video. Download and streaming use the same object.
- **Cons:** Rejects common formats such as iPhone MOV. A wrong codec is only found after the upload finishes. No quality levels.

### Option B: Accept more formats and convert to MP4 (H.264/AAC)
- The worker produces a web-ready MP4 for every upload that needs it.
- **Pros:** Users can send almost any file, and playback is predictable.
- **Cons:** Re-encoding large files is CPU-heavy and slow. Needs temporary disk and a second stored copy.

### Option C: Adaptive streaming (HLS)
- The worker generates several qualities split into segments plus a playlist.
- **Pros:** Best playback experience on unstable connections.
- **Cons:** The heaviest processing and storage. Needs a player that supports HLS and a way to authorize many segments. Beyond what the phase lists.

**Evidence:** [MDN media containers](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Containers), [MDN video codecs](https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Video_codecs).

**Recommendation:** **Option A (web-playable originals only)** — The phase asks for metadata, a thumbnail and streaming, not conversion, and one copy per video keeps storage under control. The real loss is rejecting formats such as MOV. Converting can be added later as another worker step, since the original is always kept.

**Decision:** A (Accept only web-playable MP4/WebM and serve the original)

**Revisions:**

- 2026-12-29 — Accepted codecs: MP4 with H.264 video and AAC audio; WebM with VP8, VP9 or AV1 video and Opus or Vorbis audio. A video with no audio track is accepted. HEVC and any other codec are rejected (closes AMB-2). Rationale: These are the best-supported combinations; HEVC support varies between browsers.

---

## TD-10: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Playback without a full download needs HTTP `Range` requests answered with `206 Partial Content`. What is open is who sends the bytes. The installed NestJS 11.1.16 does not handle `Range` in `StreamableFile`, so serving through the API means writing that logic. Affects the backend contract and how the player gets its source.

**Options:**

### Option A: Presigned `GET` URLs, served by storage
- The API checks permission and returns a temporary URL as JSON. The player requests ranges directly from storage, which answers `206`. Download uses a second URL signed with an `attachment` content disposition and the original filename.
- **Pros:** No video bytes through the API. Range support comes from storage. Matches the diagram's "Frontend → Object Storage (Streams)". Same mechanism for streaming and download.
- **Cons:** Anyone holding the URL can use it until it expires. Expiry is checked on every request, so seeking after it fails and the client must ask for a new URL.

### Option B: API proxies the bytes with `Range`/`206`
- The API receives `Range`, reads that slice from storage and forwards it.
- **Pros:** Permission checked on every request. Stable URL. Storage stays private from clients.
- **Cons:** All playback and download traffic crosses the API, hurting performance as viewers grow. Range handling is ours to write and test. A `<video>` element cannot send the JWT header, so another credential would be needed anyway.

**Evidence:** [S3 GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html), [S3 presigned URLs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html), [GetObject response overrides](https://github.com/aws/aws-sdk-js-v3/blob/main/clients/client-s3/src/commands/GetObjectCommand.ts); `Range` absence confirmed in the installed `@nestjs/common` and `@nestjs/platform-express` sources.

**Recommendation:** **Option A (presigned URLs)** — It applies to reading the same principle as TD-02: the API authorizes and storage moves the bytes. The cost is that a leaked URL works until it expires. Proposed validity: 6 hours for both, long enough for a long viewing session with seeking.

**Decision:** A (Presigned `GET` URLs, served by storage) — with the proposed 6-hour validity.

---

## TD-11: Who Can Stream and Download in This Phase

**Scope:** Backend

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Publication and visibility arrive in Phase 04 and anonymous viewing in Phase 05, but the streaming and download endpoints are created now. Without an explicit rule, the implementer would have to guess. The JWT guard is global, so opening an endpoint requires a deliberate `@Public()`.

**Options:**

### Option A: Owner only
- Only the channel owner can request the streaming or download URL, and only when the video is ready.
- **Pros:** Exposes nothing that has not been published. Uses the existing guard. Later phases only widen access.
- **Cons:** Phase 05 must change the rule. Demonstrating this phase requires logging in.

### Option B: Anyone with the link, once ready
- Endpoints are public and depend only on the video's status.
- **Pros:** Closer to the final product, with anonymous viewing. Easy to demonstrate.
- **Cons:** A video is reachable before its owner publishes it, which clashes with the draft concept in Phase 04 and would have to be restricted later.

**Recommendation:** **Option A (owner only)** — Nothing in this phase lets a user publish, so nothing should be public yet. Widening access later is safer than restricting it. The cost is adjusting the rule in Phases 04 and 05.

**Decision:** A (Owner only)

**Revisions:**

- 2026-12-29 — The unique URL (TD-12) returns the video's data in this phase: status, metadata, error reason and a signed thumbnail URL valid for 6 hours. It follows the same owner-only rule as streaming and download (closes AMB-4). Rationale: Follows the rules already decided for streaming and download.

---

## TD-12: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** "Pontos de Atenção" asks for a URL that is short, unique and never conflicts. Entities use UUID primary keys by project rule, so the question is whether the public URL uses that key or its own identifier. The value appears in backend routes and in frontend links.

**Options:**

### Option A: Short random ID with a unique index
- 11 URL-safe characters (64 random bits) from Node's native `crypto`, stored in its own column. The unique index guarantees no conflict, and a collision triggers a new attempt.
- **Pros:** Short, not guessable in sequence and independent of the primary key. No dependency. The database enforces uniqueness.
- **Cons:** One more column and index, plus a small retry path.

### Option B: Encoded sequence (Sqids)
- A sequential number converted into a short string.
- **Pros:** Very short, and conflict-free by construction.
- **Cons:** Reversible: it reveals how many videos exist and allows walking through them, which weakens "unlisted" in Phase 04. Needs a sequence alongside the UUID key, plus a dependency.

### Option C: The UUID primary key in the URL
- Uses the existing `id`.
- **Pros:** No extra column or code; practically no collisions.
- **Cons:** 36 characters, which does not meet the "short URL" requirement. Ties the public address to the internal key.

**Evidence:** [Node.js `crypto.randomBytes`](https://nodejs.org/api/crypto.html#cryptorandombytessize-callback). `nanoid` generates equivalent IDs, but its current version (6.0.2) declares no support for Node 25, used by the project image.

**Recommendation:** **Option A (short random ID)** — The only option that is short, unique and hard to enumerate. With 64 bits, one million videos give a collision chance of about 3 in 100 million, and even then the index blocks it. The cost is one extra column. The identifier is created with the draft and never changes.

**Decision:** A (Short random ID with a unique index)

---

## TD-13: Video Status Lifecycle

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** API, worker and client must share the same states. The word "rascunho" has two uses in the plan: here, the record created when the upload starts; in Phase 04, a video not yet published. The model must not block that later flow.

**Options:**

### Option A: One processing status now, publication as a separate field in Phase 04
- `draft → processing → ready | error`. `draft` covers creation and upload in progress. Phase 04 adds its own publication field.
- **Pros:** Covers exactly what this phase needs. Processing and publication stay independent, so a video can be ready and unpublished. No unused field now.
- **Cons:** Phase 04 needs a migration. The meaning of `draft` must be documented to avoid confusion with "not published".

### Option B: Two fields from now on (processing and publication)
- The publication field is created already, always "unpublished" in this phase.
- **Pros:** Final model from the start; Phase 04 does not change the table for this.
- **Cons:** Anticipates a Phase 04 decision and leaves a field with no use or test in this phase.

### Option C: One status for the whole life of the video
- `draft → processing → ready → published`, plus `error`.
- **Pros:** A single field to query.
- **Cons:** Mixes two independent subjects. Unpublishing or reprocessing a published video creates ambiguous transitions.

**Recommendation:** **Option A (processing status only)** — Keeps this phase within its scope and leaves publication free for Phase 04, at the cost of one future migration. Transitions are one-way and checked in the database update, so a repeated request or a duplicate job cannot move a video backwards. An abandoned upload stays as `draft`; storage discards its parts when the resume window in TD-02 ends.

**Decision:** A (One processing status now, publication as a separate field in Phase 04)

**Revisions:**

- 2026-12-29 — The draft gets its title automatically from the original filename without the extension; the client does not send a title, and editing it belongs to Phase 04 (closes AMB-1). Rationale: Keeps the pre-registration automatic without entering the next phase's scope.

---

## TD-14: Processing Failure Handling

**Scope:** Backend

**Capability:** Transversal — covers: "Serviço de processamento em segundo plano (filas)", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** Failures are either temporary (storage unavailable, worker restarted) or permanent (corrupt file, unsupported codec). It must be clear what is retried, when the video becomes `error`, and what the user can do. Depends on TD-01, TD-09 and TD-13.

**Options:**

### Option A: Automatic retries, then `error`
- Temporary failures are retried with growing intervals; permanent ones go straight to `error`. The reason is recorded and shown to the owner. The original file is kept.
- **Pros:** Recovers alone from short outages and does not insist on bad files. Uses features the queue already has. No new endpoint.
- **Cons:** After an outage longer than the retries, the user must upload again, even though the original is still stored.

### Option B: Option A plus owner-triggered reprocessing
- Adds an endpoint for the owner to send a video in `error` back to the queue.
- **Pros:** Avoids a new 10GB upload after a long outage.
- **Cons:** One more endpoint, transition and abuse limit, not listed in the phase's capabilities. Useless for permanent failures.

### Option C: No retries, straight to `error`
- Any failure ends processing.
- **Pros:** Simplest behavior.
- **Cons:** A brief network failure forces the user to upload up to 10GB again.

**Evidence:** [BullMQ retries](https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/guide/retrying-failing-jobs.md), [BullMQ `UnrecoverableError`](https://github.com/taskforcesh/bullmq/blob/master/docs/gitbook/patterns/stop-retrying-jobs.md), [BullMQ job options](https://github.com/taskforcesh/bullmq/blob/master/src/interfaces/base-job-options.ts).

**Recommendation:** **Option A (automatic retries, then `error`)** — Covers the common failures without adding something the phase does not ask for. Since the original is kept, Option B can be added later without changing data. Proposed parameters: 3 attempts, with exponential backoff starting at 30 seconds. Processing must be safe to repeat, because a queue can deliver the same job twice. If TD-01 is Option A or B, the gap between saving the status and enqueueing is covered by making "complete upload" repeatable and using the video ID as `jobId`: calling it again enqueues a missing job and ignores an existing one.

**Decision:** A (Automatic retries, then `error`) — with the proposed parameters: 3 attempts, exponential backoff starting at 30 seconds.

**Revisions:**

- 2026-12-29 — The job is enqueued before the video leaves `draft`, and the status becomes `processing` only after the queue accepts the job. The worker must accept a video still in `draft`, because it may start before the status is saved. If enqueueing fails, the video stays in `draft` and "complete upload" can be called again, including when storage has already assembled the object (closes AMB-5). Rationale: Avoids videos stuck in `processing` without adding a periodic job.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Message Queue Technology | A (BullMQ on Redis) | A (BullMQ on Redis) |
| TD-02 | Cross-layer | Upload Protocol and Resume Strategy | A (S3 multipart with presigned part URLs) | A (S3 multipart with presigned part URLs) |
| TD-03 | Cross-layer | Storage Host Used in Presigned URLs | A (Two endpoints) | A (Two endpoints — internal and public) |
| TD-04 | Backend | S3 Client Library | A (AWS SDK v3) | A (AWS SDK for JavaScript v3) |
| TD-05 | Backend | MinIO Distribution for the Local Environment | A (Community fork image, pinned) | A (Community fork image `pgsty/silo`, pinned by tag) |
| TD-06 | Backend | Bucket and Object Key Organization | B (Two private buckets) | B (Two private buckets, one per file type) |
| TD-07 | Backend | Worker Runtime Topology | A (Separate container, same codebase) | A (Separate container, same codebase) |
| TD-08 | Backend | Metadata and Thumbnail Extraction | A (System FFmpeg over HTTP) | A (System FFmpeg, reading from storage over HTTP) |
| TD-09 | Cross-layer | Accepted Formats and Playable Output | A (Web-playable originals only) | A (Accept only web-playable MP4/WebM and serve the original) |
| TD-10 | Cross-layer | Streaming and Download Delivery | A (Presigned URLs) | A (Presigned `GET` URLs, served by storage) |
| TD-11 | Backend | Who Can Stream and Download in This Phase | A (Owner only) | A (Owner only) |
| TD-12 | Cross-layer | Unique Video URL Identifier | A (Short random ID) | A (Short random ID with a unique index) |
| TD-13 | Cross-layer | Video Status Lifecycle | A (Processing status only) | A (One processing status now, publication as a separate field in Phase 04) |
| TD-14 | Backend | Processing Failure Handling | A (Automatic retries, then `error`) | A (Automatic retries, then `error`) |

---

## Not Verified in This Research

These points come from documentation only and must be tested during implementation:

- No candidate MinIO image was downloaded or run. The fork's behavior with presigned multipart uploads, `Range`/`206` and `MINIO_API_STALE_UPLOADS_EXPIRY` is assumed from its stated compatibility with upstream.
- How much `ffprobe`/`ffmpeg` reads over HTTP from a multi-gigabyte file was not measured, including MP4 files with the index at the end.
- The ESM-only packages (`pg-boss` 12, `@nestjs/bullmq` 12, `@tus/*`) were not run under this project's Jest setup; the incompatibility is a risk, not a confirmed failure.

### Outcome During Implementation

2026-12-30 — None of the decisions changed. What happened to each point above:

- **MinIO fork:** confirmed with `pgsty/silo`. Presigned multipart uploads, resuming, `Range` with `206` and refusal of unsigned access all work (see SI-03.1 and SI-03.4 in `docs/phases/phase-03-videos/progress.md`). The 24-hour expiry is configured, but waiting for it to happen was not tested.
- **FFmpeg over HTTP:** measured. From a 2.73 GB MP4 with the index at the end, it read about 95 MB for metadata and thumbnail (see `docs/phases/phase-03-videos/measurements.md`).
- **ESM-only packages:** not tested, because the versions adopted (`@nestjs/bullmq` 11, AWS SDK v3) do not depend on them.
