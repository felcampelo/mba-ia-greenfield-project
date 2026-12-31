---
libs:
  "bullmq":
    version: "^6.x"
    context7_id: "/taskforcesh/bullmq"
    fetched_at: "2026-12-29T18:32:37-03:00"
  "@nestjs/bullmq":
    version: "^11.x"
    context7_id: "/nestjs/bull"
    fetched_at: "2026-12-29T18:32:37-03:00"
  "ioredis":
    version: "^5.x"
    context7_id: "/redis/ioredis"
    fetched_at: "2026-12-29T18:32:37-03:00"
  "@aws-sdk/client-s3":
    version: "^3.x"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-29T18:32:37-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.x"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-29T18:32:37-03:00"
  "ffmpeg":
    version: "5.1.9 (Debian 12 package, not an npm library)"
    context7_id: "/websites/ffmpeg_documentation"
    fetched_at: "2026-12-30"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-29T18:31:40.453559600-03:00"
---

# phase-03-videos — Library References

Distilled docs for libraries decided in this phase, fetched via Context7 and narrowed to what the TDs use. Latest versions seen on 2026-12-29: `bullmq` 6.9.7, `@nestjs/bullmq` 11.0.5 (latest of the 11.x line), `@aws-sdk/*` 3.1199.0. Snippets are illustrative; names of queues, buckets and config keys are defined by the plan, not here.

### bullmq

**Source:** `/taskforcesh/bullmq` (docs served for v6.9.1). Supports TD-01 and TD-14.

**Installation.** In v6 `ioredis` is an optional peer dependency and is no longer installed automatically; Redis users install it explicitly.

**Job options used by TD-14** — 3 attempts, exponential backoff from 30 seconds:

```typescript
await queue.add('process', { videoId }, {
  jobId: videoId,
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
});
```

- `attempts` is the total number of tries (default 1). Exponential backoff waits `2 ^ (attempts - 1) * delay` ms.
- Adding a job whose `jobId` still exists is ignored. **Completed and failed jobs that are kept also count as duplicates** (both are kept by default). Jobs removed by `removeOnComplete` / `removeOnFail` do not.
- A `jobId` cannot be `0` or start with `0:`; a UUID is valid.
- Throwing `UnrecoverableError` moves the job to failed with no retries, whatever `attempts` says. Use it for permanent failures (TD-14).

**Failure events.** The `failed` event fires on every failed attempt, after `attemptsMade` has been incremented, so the last attempt is the one where `job.attemptsMade >= job.opts.attempts` or the error is `UnrecoverableError`. `worker.close()` does not wait for asynchronous work started in event listeners.

**Locks and stalled jobs.** The worker holds a renewable lock per job (`lockDuration` 30 s by default). If the process dies, the job returns to the queue; after more than `maxStalledCount` recoveries (default 1) it fails with "job stalled more than allowable limit", without running the processor again. Delivery is at least once, so processing must be idempotent.

**Shutdown.** `worker.close()` waits for active jobs, with no built-in timeout. Jobs killed midway are treated as stalled.

**Redis requirements.** Minimum 5.0.0, recommended 6.2.0 or newer. `maxmemory-policy` must be `noeviction`, and persistence should be enabled, preferably AOF.

### @nestjs/bullmq

**Source:** `/nestjs/bull`, `/nestjs/docs.nestjs.com`, and the published types of `@nestjs/bullmq@11.0.5`. Supports TD-01 and TD-07.

**Version constraint.** Use 11.x: it is CommonJS and accepts `@nestjs/core` ^10 or ^11 and `bullmq` ^3 to ^6. Version 12 is ESM-only. Current docs describe 12.x; options such as `backendFactory` do not exist in 11.0.5.

**Connection and queue registration** (combined with the project's `registerAs` convention):

```typescript
BullModule.forRootAsync({
  imports: [ConfigModule],
  inject: [queueConfig.KEY],
  useFactory: (config: ConfigType<typeof queueConfig>) => ({
    connection: { host: config.host, port: config.port },
  }),
});
BullModule.registerQueue({ name: 'video-processing' });
```

**Producer:** `constructor(@InjectQueue('video-processing') private readonly queue: Queue) {}`. In tests, `module.get(getQueueToken('video-processing'))`.

**Consumer:**

```typescript
@Processor('video-processing', { concurrency: 1 })
export class VideoProcessor extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> { /* ... */ }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) { /* ... */ }
}
```

- The worker starts wherever a `@Processor` class is registered as a provider. For TD-07, register it only in the worker's module, never in the API's.
- Workers and queues are closed in `onApplicationShutdown`, which only runs with `app.enableShutdownHooks()` or `app.close()`.
- The worker entry point uses `NestFactory.createApplicationContext(WorkerModule)`, with no HTTP server.

### ioredis

**Source:** `/redis/ioredis` (docs served for v5.11.1). Supports TD-01.

- Passing plain options (`{ host, port, password }`) as `connection` lets BullMQ create the client and set `maxRetriesPerRequest: null` for workers. This is the simplest path and needs no direct use of `ioredis` in application code.
- When creating the instance manually and passing it to a worker, set `maxRetriesPerRequest: null`; the ioredis default is 20 and BullMQ rejects it for workers.
- An `ioredis` 6 line exists. `bullmq` 6 accepts `>=5.0.0`; this phase decided on 5.x.

### @aws-sdk/client-s3

**Source:** `/aws/aws-sdk-js-v3`. Supports TD-02, TD-03, TD-04 and TD-06.

**Client for S3-compatible storage:**

```typescript
new S3Client({
  endpoint,                 // internal or public endpoint (TD-03)
  region,
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
});
```

- Without `forcePathStyle`, the bucket becomes part of the hostname, which does not resolve against a local container.
- `requestChecksumCalculation` defaults to `WHEN_SUPPORTED`, which adds a CRC32 checksum to requests. `WHEN_REQUIRED` avoids it, including on presigned part URLs.

**Multipart sequence (TD-02):**

| Step | Command | Notes |
|------|---------|-------|
| Start | `CreateMultipartUploadCommand` | `Bucket`, `Key`, `ContentType` → returns `UploadId` |
| Send parts | `UploadPartCommand`, presigned | `UploadId`, `PartNumber` (1 to 10,000); each part at least 5 MiB, except the last |
| Resume | `ListPartsCommand` | Returns `PartNumber`, `ETag`, `Size`; at most 1,000 per page, use `PartNumberMarker` |
| Finish | `CompleteMultipartUploadCommand` | `MultipartUpload.Parts` with `PartNumber` and `ETag`, in ascending order |
| Cancel | `AbortMultipartUploadCommand` | Discards the parts sent |

- `ListPartsCommand` on an expired, finished or cancelled upload fails with `NoSuchUpload`.
- `HeadObjectCommand` returns `ContentLength`, used for the real-size check, and answers 404 when the object does not exist (403 if the credentials lack `s3:ListBucket`).
- Check errors by `error.name` or `error.$metadata.httpStatusCode`.

### @aws-sdk/s3-request-presigner

**Source:** `/aws/aws-sdk-js-v3`. Supports TD-02, TD-03, TD-10 and TD-11.

```typescript
const url = await getSignedUrl(publicClient, new GetObjectCommand({
  Bucket,
  Key,
  ResponseContentDisposition: disposition, // only for download
}), { expiresIn: 6 * 60 * 60 });
```

- `expiresIn` is in seconds and defaults to 900. The maximum is 7 days.
- The `Host` header is signed, taken from the client's endpoint. Sign with a client configured with the public endpoint (TD-03). Signing makes no network call.
- The payload is unsigned and `content-type` is not signed by default, so the URL does not limit what is sent. This is why the size is checked again at completion.
- `ResponseContentDisposition` overrides the header in the response without changing the object. A filename from the user must be encoded before it goes there.
- Storage checks expiry on every request, including each `Range` request made while seeking.

### ffmpeg

**Source:** `/websites/ffmpeg_documentation`, consulted while implementing SI-03.10. Supports TD-08 and TD-09. A system tool installed by `nestjs-project/Dockerfile.dev`, so it has no entry in `package.json`.

| Option | Command | Use |
|--------|---------|-----|
| `-protocol_whitelist` | both | "," separated list of allowed protocols; by default all are allowed |
| `-format_whitelist` | both | "," separated list of allowed demuxers; by default all are allowed |
| `-show_entries`, `-of json`, `-show_error` | `ffprobe` | Print only the chosen fields, and failures, as JSON |
| `-ss` before `-i` | `ffmpeg` | Seeks to the closest seek point instead of reading up to it; with transcoding, the exact frame is still delivered |
| `-map 0:V:0` | `ffmpeg` | First video stream that is not cover art (`v` in lowercase also matches cover art) |
| `-frames:v 1` | `ffmpeg` | Stops after one frame |

Behavior observed with version 5.1.9 while implementing, not taken from the documentation:

- Restricting only the protocols is not enough: an HLS playlist renamed to `.mp4` is still recognized, and its HTTP addresses would be opened.
- A connection lost while reading is reported with the same code as a corrupted file (`AVERROR_INVALIDDATA`, -1094995529).
- Seeking past the end of the video track produces no output and exit code 0.
