---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-29T17:00:20.042417400-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-29T18:31:40.453559600-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-29T17:00:20.023275100-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-29T17:00:20.033413300-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-29T17:00:20.040418900-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-29T17:00:20.036417800-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-29T17:00:19.796533600-03:00"
  .claude/skills/testing-guide-nestjs-project/artifacts/future-types.md: "2026-12-29T17:00:19.798534300-03:00"
  .claude/skills/testing-guide-nestjs-project/references/external-systems.md: "2026-12-29T17:00:19.802535100-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified._

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:**

- `nestjs-project/` — backend; the phase text names no subproject, listed from the phase-scope decisions doc.

**Deferred subprojects:** `next-frontend/` — the phase lists no screens; frontend is out of scope for this phase.

**Sequencing notes:** Depende de: Fase 01, Fase 02

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta (Depende de: Fase 01)
- **Phase 04:** Gerenciamento de Vídeos e Canal (Depende de: Fase 02, Fase 03)

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Message Queue Technology | decided | A (BullMQ on Redis) | bullmq@^6.x, @nestjs/bullmq@^11.x, ioredis@^5.x |
| phase-03-videos/TD-02 | phase | Cross-layer | Upload Protocol and Resume Strategy | decided | A (S3 multipart with presigned part URLs) — with the proposed parameters: 10 GiB limit, 64 MiB parts, 1-hour part URLs, 24-hour resume window. | — |
|     └─ Last revision: 2026-12-29 — When the real object size differs in any way from the declared size at… | | | | | | |
| phase-03-videos/TD-03 | phase | Cross-layer | Storage Host Used in Presigned URLs | decided | A (Two endpoints — internal and public) | — |
| phase-03-videos/TD-04 | phase | Backend | S3 Client Library | decided | A (AWS SDK for JavaScript v3) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-05 | phase | Backend | MinIO Distribution for the Local Environment | decided | A (Community fork image `pgsty/silo`, pinned by tag) | — |
|     └─ Last revision: 2026-12-29 — Integration and E2E tests use the same S3-compatible container from Compose, with… | | | | | | |
| phase-03-videos/TD-06 | phase | Backend | Bucket and Object Key Organization | decided | B (Two private buckets, one per file type) | — |
| phase-03-videos/TD-07 | phase | Backend | Worker Runtime Topology | decided | A (Separate container, same codebase) | — |
| phase-03-videos/TD-08 | phase | Backend | Metadata and Thumbnail Extraction | decided | A (System FFmpeg, reading from storage over HTTP) — with the proposed output: duration, resolution, codecs, container and size, plus one frame at 10% of the duration. | — |
| phase-03-videos/TD-09 | phase | Cross-layer | Accepted Formats and Playable Output | decided | A (Accept only web-playable MP4/WebM and serve the original) | — |
|     └─ Last revision: 2026-12-29 — Accepted codecs: MP4 with H.264 video and AAC audio; WebM with VP8, VP9 or AV1… | | | | | | |
| phase-03-videos/TD-10 | phase | Cross-layer | Streaming and Download Delivery | decided | A (Presigned `GET` URLs, served by storage) — with the proposed 6-hour validity. | — |
| phase-03-videos/TD-11 | phase | Backend | Who Can Stream and Download in This Phase | decided | A (Owner only) | — |
|     └─ Last revision: 2026-12-29 — The unique URL (TD-12) returns the video's data in this phase: status, metadata,… | | | | | | |
| phase-03-videos/TD-12 | phase | Cross-layer | Unique Video URL Identifier | decided | A (Short random ID with a unique index) | — |
| phase-03-videos/TD-13 | phase | Cross-layer | Video Status Lifecycle | decided | A (One processing status now, publication as a separate field in Phase 04) | — |
|     └─ Last revision: 2026-12-29 — The draft gets its title automatically from the original filename without the… | | | | | | |
| phase-03-videos/TD-14 | phase | Backend | Processing Failure Handling | decided | A (Automatic retries, then `error`) — with the proposed parameters: 3 attempts, exponential backoff starting at 30 seconds. | — |
|     └─ Last revision: 2026-12-29 — The job is enqueued before the video leaves `draft`, and the status becomes… | | | | | | |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase, related_phases: [3])

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-06 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-07, phase-03-videos/TD-14 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, phase-03-videos/TD-03, phase-03-videos/TD-09 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-02, phase-03-videos/TD-13 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-07, phase-03-videos/TD-08, phase-03-videos/TD-13, phase-03-videos/TD-14 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-06, phase-03-videos/TD-08 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-12 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-03, phase-03-videos/TD-09, phase-03-videos/TD-10, phase-03-videos/TD-11 |
| Download do vídeo pelo usuário | phase-03-videos/TD-03, phase-03-videos/TD-10, phase-03-videos/TD-11 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** It is the only option with an official NestJS 11 module, CommonJS packages and a mature backend, and it matches the diagram's separate queue container. The cost is one more service and a dual write that TD-14 must cover. Option C is the strongest alternative if avoiding Redis and getting an atomic enqueue matter more than ready-made integration. Because A and B share the same API, moving from Redis to PostgreSQL later stays cheap.
**Libraries:** bullmq@^6.x, @nestjs/bullmq@^11.x, ioredis@^5.x

### phase-03-videos/TD-02

**Recommendation:** It is the only option where file bytes touch neither the API nor an extra service, and it resumes from what storage actually holds. The cost is more client logic. Proposed parameters: 10GB read as 10 GiB (10,737,418,240 bytes); 64 MiB parts (160 parts for the largest file, far below the 10,000 limit); part URLs valid for 1 hour and re-issued on demand; a 24-hour resume window, which is MinIO's default expiry for unfinished uploads. The declared size is checked at the start and the real object size again at completion, because the declaration alone is not trustworthy.
**Libraries:** —

**Revisions:**
- 2026-12-29 — When the real object size differs in any way from the declared size at completion, the object is deleted and the video goes from `draft` to `error` with the reason recorded; the user starts a new upload (closes AMB-3). Rationale: Simple rule with no ambiguous state.

### phase-03-videos/TD-03

**Recommendation:** It costs one extra variable and works on any machine without host configuration. It respects the "never `localhost`" rule in `CLAUDE.md`: containers still connect by service name, and `localhost` appears only as the address handed to a client outside Docker.
**Libraries:** —

### phase-03-videos/TD-04

**Recommendation:** TD-02 depends on starting uploads and listing parts, which are public in this SDK and internal or protected in the other. What is lost is only brevity.
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

### phase-03-videos/TD-05

**Recommendation:** It is the only option that starts with a plain `docker compose up` on a clean machine, with no license and no build. The risk is trusting a third-party image, limited here because it is used only locally and the application speaks standard S3. Option C is the fallback if only original MinIO code is acceptable.
**Libraries:** —

**Revisions:**
- 2026-12-29 — Integration and E2E tests use the same S3-compatible container from Compose, with dedicated test buckets. This prevails over the testing guide's local-filesystem storage strategy, which must be updated during implementation (closes IC-1). Rationale: A filesystem adapter cannot issue presigned URLs, assemble multipart uploads or answer `Range`, which would leave the core of the phase untested.

### phase-03-videos/TD-06

**Recommendation:** It separates two kinds of file with different futures at almost no cost, and exposes nothing before Phase 04. Keys use the internal video UUID, never the user's filename (which goes to the database), so they cannot collide or carry unsafe characters. The trade-off is signing thumbnail URLs for now.
**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** It isolates the heavy work, as the phase asks, without duplicating the domain model. The cost is one more Compose service. One job at a time per worker is enough locally, and more replicas can be added later.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** Extracting metadata and one frame does not justify copying 10GB, especially with limited disk. It depends on storage being available, which TD-14's retries cover. Proposed output: duration, width, height, video codec, audio codec, container and size as typed columns, plus one JPEG frame taken at 10% of the duration, which avoids the black opening frame. Uploaded files are untrusted, so the call must restrict FFmpeg's allowed protocols and have a time limit.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** The phase asks for metadata, a thumbnail and streaming, not conversion, and one copy per video keeps storage under control. The real loss is rejecting formats such as MOV. Converting can be added later as another worker step, since the original is always kept.
**Libraries:** —

**Revisions:**
- 2026-12-29 — Accepted codecs: MP4 with H.264 video and AAC audio; WebM with VP8, VP9 or AV1 video and Opus or Vorbis audio. A video with no audio track is accepted. HEVC and any other codec are rejected (closes AMB-2). Rationale: These are the best-supported combinations; HEVC support varies between browsers.

### phase-03-videos/TD-10

**Recommendation:** It applies to reading the same principle as TD-02: the API authorizes and storage moves the bytes. The cost is that a leaked URL works until it expires. Proposed validity: 6 hours for both, long enough for a long viewing session with seeking.
**Libraries:** —

### phase-03-videos/TD-11

**Recommendation:** Nothing in this phase lets a user publish, so nothing should be public yet. Widening access later is safer than restricting it. The cost is adjusting the rule in Phases 04 and 05.
**Libraries:** —

**Revisions:**
- 2026-12-29 — The unique URL (TD-12) returns the video's data in this phase: status, metadata, error reason and a signed thumbnail URL valid for 6 hours. It follows the same owner-only rule as streaming and download (closes AMB-4). Rationale: Follows the rules already decided for streaming and download.

### phase-03-videos/TD-12

**Recommendation:** The only option that is short, unique and hard to enumerate. With 64 bits, one million videos give a collision chance of about 3 in 100 million, and even then the index blocks it. The cost is one extra column. The identifier is created with the draft and never changes.
**Libraries:** —

### phase-03-videos/TD-13

**Recommendation:** Keeps this phase within its scope and leaves publication free for Phase 04, at the cost of one future migration. Transitions are one-way and checked in the database update, so a repeated request or a duplicate job cannot move a video backwards. An abandoned upload stays as `draft`; storage discards its parts when the resume window in TD-02 ends.
**Libraries:** —

**Revisions:**
- 2026-12-29 — The draft gets its title automatically from the original filename without the extension; the client does not send a title, and editing it belongs to Phase 04 (closes AMB-1). Rationale: Keeps the pre-registration automatic without entering the next phase's scope.

### phase-03-videos/TD-14

**Recommendation:** Covers the common failures without adding something the phase does not ask for. Since the original is kept, Option B can be added later without changing data. Proposed parameters: 3 attempts, with exponential backoff starting at 30 seconds. Processing must be safe to repeat, because a queue can deliver the same job twice. If TD-01 is Option A or B, the gap between saving the status and enqueueing is covered by making "complete upload" repeatable and using the video ID as `jobId`: calling it again enqueues a missing job and ignores an existing one.
**Libraries:** —

**Revisions:**
- 2026-12-29 — The job is enqueued before the video leaves `draft`, and the status becomes `processing` only after the queue accepts the job. The worker must accept a video still in `draft`, because it may start before the status is saved. If enqueueing fails, the video stays in `draft` and "complete upload" can be called again, including when storage has already assembled the object (closes AMB-5). Rationale: Avoids videos stuck in `processing` without adding a periodic job.

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem: the factory function can be imported as a plain function by `data-source.ts` while also serving as a DI injection token inside NestJS. Building a custom module recreates solved functionality; third-party packages carry maintenance risk.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, requiring zero custom wiring. Handles string-to-number coercion natively. Using a different tool for env validation vs. request validation is reasonable — env config is validated once at startup, DTOs are validated per-request. Zod is elegant but adds a third validation paradigm to the project.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — The project roadmap explicitly calls for auth, email, and storage in upcoming phases. Namespaced configs provide clear file boundaries per domain, typed injection via `ConfigType<typeof databaseConfig>`, and natural scalability. The `registerAs()` factory is dual-purpose: DI token inside NestJS and plain importable function for `data-source.ts`. Initial files for Phase 01: `src/config/database.config.ts`, `src/config/app.config.ts`.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — Natural outcome of choosing `@nestjs/config` with `registerAs`. The factory is already callable by design. `data-source.ts` imports it, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

### phase-02-auth-frontend/TD-01

**Recommendation:** Three reasons. (1) **Architectural fit.** The strict-BFF model in `next-frontend-config-base/TD-03` already nominates the Route Handler as the only NestJS caller; cookie-based sessions are the natural match, and Auth.js's framework adds layers between the BFF and the cookie that buy nothing because the backend is the auth authority — Auth.js's value (DB adapters, OAuth providers, magic-link, `getServerSession` helpers) is mostly unused in this configuration. (2) **Smaller blast radius.** A ~50-LOC session helper is grep-friendly, debuggable, and test-friendly via the existing MSW+BFF integration test pattern; a misconfigured Auth.js callback is a longer fault-isolation loop. (3) **Compatibility with Next.js 16 / React 19.** Built-in `next/headers` `cookies()` is the canonical primitive both runtimes already use; Auth.js v5 versions track Next.js majors with a lag, adding compatibility risk that Option A does not have. Option C is rejected as unsafe (`localStorage` for refresh tokens) and architecturally regressive (loses RSC personalization).
**Libraries:** —

### phase-02-auth-frontend/TD-02

**Recommendation:** Three reasons. (1) **Defense in depth on the cookie content** — `httpOnly` blocks JS, encryption blocks accidental log/proxy inspection; the marginal cost is one ~3KB dep. (2) **Single cookie to manage** simplifies logout (one `session.destroy()` call) and avoids the orphan-cookie failure mode of Option A. (3) **Room to carry minimal user metadata** (`userId`, `email`, `channelSlug`) lets `app/layout.tsx` RSC render the authenticated chrome (avatar, channel name) without a per-render `/auth/me` round-trip — Phase 04+ gains compound here. Option A is a viable downgrade if the team rejects `iron-session` for any reason; the migration A→B (or B→A) is a one-Route-Handler refactor with no test changes downstream because the BFF interface is unchanged. Option C is rejected: it solves a problem (server-side revocation) the project does not have at the cost of infrastructure the project does not own.
**Libraries:** iron-session

### phase-02-auth-frontend/TD-03

**Recommendation:** The single-flight detail is non-trivial and goes in the helper from day one — tested by MSW with a "two concurrent intercepted upstream calls; one refresh expected" assertion. Option B's client-driven pattern is rejected because it doesn't replace Option A (RSC still needs server-side refresh) — adopting B means doing both. Option C's pre-emptive timer is rejected because the failure modes (multiple tabs, sleep/wake) outweigh the latency saving and force a `"use client"` shell near the root.
**Libraries:** —

### phase-02-auth-frontend/TD-04

**Recommendation:** Three reasons. (1) **Decoupled from TD-05** — works with Route Handlers OR Server Actions; the form code does not change if TD-05 is revisited later. (2) **Aligned with shadcn's canonical form primitive** — the project already commits to `radix-nova` shadcn (`components.json`); `npx shadcn@latest add form` produces react-hook-form wrappers; choosing react-hook-form means using the supported primitive instead of hand-rolling around it. (3) **Zod-first developer ergonomics match the rest of the FE foundation** — `next-frontend-config-base/TD-01` chose Zod 4 for env; the same schemas-as-source-of-truth pattern carries to forms with zero new validator paradigm. Option B is rejected for impedance with shadcn's primitive and for over-investing in progressive-enhancement that the strict-BFF model does not require. Option C is rejected for the per-field boilerplate and the loss of client-side feedback on a project that values quick, type-safe form iteration.
**Libraries:** react-hook-form, @hookform/resolvers

### phase-02-auth-frontend/TD-05

**Recommendation:** Three reasons. (1) **Strict-BFF alignment.** `next-frontend-config-base/TD-03` named Route Handlers as the BFF surface; Option A keeps every mutation visible under `app/api/**`. (2) **Test scaffold already exists** — `next-frontend/CLAUDE.md` § Testing and `next-frontend-msw-foundation` were authored for Route-Handlers-as-functions; Option A reuses them with zero invention. (3) **Single mutation surface** — Phase 02 sets the precedent for Phases 03–07; uniformity beats per-mutation idiom-picking when the cost of inconsistency compounds (Option C). Option B has real ergonomic appeal for the simplest forms but fragments the BFF surface and forces test-pattern reinvention; if the team later wants progressive enhancement for specific forms, the migration A→B is per-form and doesn't require touching unrelated routes — A is the safer default and the cheaper baseline.
**Libraries:** —

### phase-02-auth-frontend/TD-06

**Recommendation:** Two reinforcing reasons. (1) **No first-render flicker, no round-trip** — the session is delivered in the same response as the page HTML; the Client Provider hydrates with the correct initial state; users never see "Login" briefly turn into their avatar. (2) **No new BFF endpoint** — the cookie is the source of truth, RSC reads it, the Provider broadcasts it; the BFF surface stays minimal. The `router.refresh()` requirement after mid-session mutations is a small price (one line in the relevant mutation handler) for the structural benefits. Option B is rejected for the double-read-and-flicker; Option C is dominated by Option B and rejected.
**Libraries:** —

### phase-02-auth-frontend/TD-07

**Recommendation:** Three reasons. (1) **First-paint-correct** — the user sees the right outcome on the first paint, no skeleton, no flicker. (2) **Single integration pattern across both flows** — confirmation is RSC-only; reset is RSC + Client form (TD-04, TD-05 patterns reused) — both share the "RSC owns the token, Client Component owns the input" split. (3) **Email-prefetch behavior** is solved at the backend's idempotent-confirmation level (a small note for `/plan-build` to confirm; not a separate TD). Option B's Route-Handler-as-link-target adds redirects for no clean gain. Option C is dominated.
**Libraries:** —

### openapi-docs-nestjs/TD-01

**Recommendation:** é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.

**Libraries:** @nestjs/swagger

**Revisions:**

- 2026-05-12 — Esclarece que o CLI plugin (`classValidatorShim: true`) cobre apenas inferência de schemas de DTOs a partir de `class-validator`; documentação de operações, respostas tipadas por status code, contratos de erro (alinhados ao envelope de phase-02-auth/TD-07) e exemplos exigem decoradores explícitos (`@ApiOperation`, `@ApiResponse`, `@ApiBody`, `@ApiParam`, `@ApiQuery`, `@ApiExtraModels`). _Rationale:_ openapi.json gerado pelo bootstrap atual está genérico — sem detalhes de parâmetros, schemas de retorno por status, nem contratos de erro — porque a base instalada se apoiou só na introspecção automática. Esta revisão fixa que enriquecimento via decoradores explícitos faz parte da Option A escolhida, não é trabalho fora do escopo do TD.

### openapi-docs-nestjs/TD-02

**Recommendation:** o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.

**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| Telas de cadastro, login, confirmação de conta e recuperação de senha | deferred | phase-02-auth | `next-frontend/` is not initialized in this phase; UI surfaces start in a later phase. |
| "Confirmação de conta via e-mail com link de ativação" | deferred | phase-02-auth-frontend | deferred_to_next_phase — UI landing screen de-scoped 2026-05-14; FE confirmation flow (TD-07) picked up by a future phase. BE side unchanged in `phase-02-auth`. |
| "Logout" | deferred | phase-02-auth-frontend | deferred_to_next_phase — logout button lives inside authenticated chrome (typically Phase 04). Phase 02 still implements POST `/api/auth/logout` (BFF route handler + `session.destroy()`) so the contract is ready when the chrome lands. |
| "Recuperação de senha (destination screen / set-new-password)" | deferred | phase-02-auth-frontend | deferred_to_next_phase — `/forgot-password` ships this phase sending the e-mail; the reset-password destination screen is absent from Figma → link destination remains a 404 until a later phase delivers the screen via `/screen-inventory` extension run. Documented as a known gap. |
| "Telas de cadastro, login, confirmação de conta e recuperação de senha" | deferred | phase-02-auth-frontend | a tela de confirmação da conta não será implementada nesta fase corrente, será adiada — the umbrella bullet's full coverage requires the confirmação and reset-password destination screens; both are deferred per Non-UI rows above. The 3 ship-this-phase telas (signup, login, forgot-password) are inventoried and covered by their own verbs; the umbrella bullet itself is deferred to the phase that lands the missing screens. |

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — do NOT write unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard (delegates to service for business logic) | E2E + Unit if complex internal logic |
| Guard (simple, delegates to Passport) | E2E only |
| Strategy (Passport) | E2E via guard |
| Pipe (custom transformation/validation) | Unit |
| Interceptor (response transform, logging) | Unit and/or E2E |
| Exception Filter | Unit + E2E |
| Middleware | E2E |
| Queue consumer / processor with business logic | Unit (mock deps) + Integration (real DB/storage) |
| Queue consumer / processor with only external system calls | Integration (real systems) |
| Config validation (Joi schema) | Unit (module compilation) — fails with missing or invalid env vars |

External system strategies stated by the guide (`references/external-systems.md`):

| System | Strategy |
|--------|----------|
| Object storage | Local filesystem storage in development and tests. S3 in production. |
| Message queue | Real message broker in Docker; dedicated test queues or clean queues between tests. |

### next-frontend

_Deferred subproject — out of scope for this phase; no testing requirements collected._
