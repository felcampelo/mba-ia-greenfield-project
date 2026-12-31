import type { CreateVideoDto, Video } from "@/lib/api/contracts"

import { ApiError, type VideosApi } from "./api"
import { describeError } from "./messages"
import type { PutPart } from "./put-part"
import { sendParts } from "./send-parts"

const MAX_VIDEO_SIZE_BYTES = 10 * 1024 ** 3
const NOTIFY_INTERVAL_MS = 150
const SPEED_WINDOW_MS = 5_000

const CONTENT_TYPES: Record<string, CreateVideoDto["content_type"]> = {
  mp4: "video/mp4",
  webm: "video/webm",
}

export type UploadStatus =
  | "queued"
  | "uploading"
  | "paused"
  | "finishing"
  | "done"
  | "failed"

export type Upload = {
  id: string
  /** Null until the API creates the draft. */
  publicId: string | null
  filename: string
  sizeBytes: number
  sentBytes: number
  /** Null until there is enough data to estimate it. */
  bytesPerSecond: number | null
  status: UploadStatus
  error: string | null
  /** False when the file itself is the problem. */
  canRetry: boolean
}

type Dependencies = {
  api: Pick<
    VideosApi,
    "startUpload" | "getUploadProgress" | "signParts" | "completeUpload"
  >
  putPart: PutPart
}

/** These leave nothing to resume: a retry has to start a new video. */
const STARTS_OVER = ["UPLOAD_EXPIRED", "UPLOAD_SIZE_MISMATCH", "VIDEO_NOT_FOUND"]

/**
 * Owns every upload of the page, one at a time and in order. Lives outside React
 * so that uploads continue while the user moves between screens.
 */
export class UploadManager {
  private uploads: readonly Upload[] = []
  private readonly files = new Map<string, File>()
  private readonly listeners = new Set<() => void>()
  private active: { id: string; controller: AbortController } | null = null
  private lastNotification = 0

  constructor(private readonly dependencies: Dependencies) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): readonly Upload[] => this.uploads

  add(files: File[]): void {
    for (const file of files) {
      const problem = findProblem(file)
      this.enqueue(file, {
        publicId: null,
        ...(problem && { status: "failed", error: problem, canRetry: false }),
      })
    }
    this.startNext()
  }

  /**
   * Continues a draft left by an earlier visit. Returns why the file cannot be
   * used, or null when it was accepted.
   */
  resumeVideo(video: Video, file: File): string | null {
    if (
      file.name !== video.original_filename ||
      file.size !== video.size_bytes
    ) {
      return `Escolha o mesmo arquivo do envio original: ${video.original_filename}`
    }
    const known = this.uploads.find((u) => u.publicId === video.public_id)
    if (known) this.remove(known.id)
    this.enqueue(file, { publicId: video.public_id })
    this.startNext()
    return null
  }

  pause(id: string): void {
    const upload = this.find(id)
    if (upload?.status !== "queued" && upload?.status !== "uploading") return
    this.update(id, { status: "paused", bytesPerSecond: null })
    if (this.active?.id === id) this.active.controller.abort()
  }

  resume(id: string): void {
    const upload = this.find(id)
    if (!upload?.canRetry) return
    if (upload.status !== "paused" && upload.status !== "failed") return
    this.update(id, { status: "queued", error: null })
    this.startNext()
  }

  /** Forgets the upload. What was already sent stays in the draft for 24 hours. */
  remove(id: string): void {
    this.uploads = this.uploads.filter((upload) => upload.id !== id)
    this.files.delete(id)
    if (this.active?.id === id) this.active.controller.abort()
    this.notify()
  }

  private enqueue(file: File, fields: Partial<Upload>): void {
    const id = crypto.randomUUID()
    this.files.set(id, file)
    this.uploads = [
      ...this.uploads,
      {
        id,
        publicId: null,
        filename: file.name,
        sizeBytes: file.size,
        sentBytes: 0,
        bytesPerSecond: null,
        status: "queued",
        error: null,
        canRetry: true,
        ...fields,
      },
    ]
    this.notify()
  }

  private startNext(): void {
    if (this.active) return
    const next = this.uploads.find(({ status }) => status === "queued")
    if (!next) return

    const controller = new AbortController()
    this.active = { id: next.id, controller }
    void this.run(next.id, controller.signal).finally(() => {
      this.active = null
      this.startNext()
    })
  }

  private async run(id: string, signal: AbortSignal): Promise<void> {
    this.update(id, { status: "uploading" })
    try {
      const plan = await this.plan(id)
      signal.throwIfAborted()
      if (plan) {
        await this.send(id, plan, signal)
        this.update(id, { status: "finishing", bytesPerSecond: null })
        await this.dependencies.api.completeUpload(plan.publicId)
      }
      this.update(id, {
        status: "done",
        sentBytes: this.find(id)?.sizeBytes ?? 0,
      })
      this.files.delete(id)
    } catch (error) {
      if (signal.aborted) return
      const startsOver =
        error instanceof ApiError && STARTS_OVER.includes(error.code)
      this.update(id, {
        status: "failed",
        error: describeError(error),
        bytesPerSecond: null,
        ...(startsOver && { publicId: null, sentBytes: 0 }),
      })
    }
  }

  /** Finds out what is left to send. Null when the API needs nothing more. */
  private async plan(id: string) {
    const { api } = this.dependencies
    const file = this.files.get(id)!
    const { publicId } = this.find(id)!

    if (!publicId) {
      const started = await api.startUpload({
        filename: file.name,
        content_type: contentTypeOf(file)!,
        size_bytes: file.size,
      })
      this.update(id, { publicId: started.public_id })
      return {
        publicId: started.public_id,
        partSize: started.upload.part_size_bytes,
        partNumbers: Array.from(
          { length: started.upload.part_count },
          (_, index) => index + 1
        ),
      }
    }

    try {
      const progress = await api.getUploadProgress(publicId)
      return {
        publicId,
        partSize: progress.part_size_bytes,
        partNumbers: progress.missing_parts,
      }
    } catch (error) {
      // The previous attempt was completed, but its answer never arrived.
      if (error instanceof ApiError && error.code === "UPLOAD_NOT_IN_PROGRESS") {
        return null
      }
      throw error
    }
  }

  private async send(
    id: string,
    plan: { publicId: string; partSize: number; partNumbers: number[] },
    signal: AbortSignal
  ): Promise<void> {
    const file = this.files.get(id)!
    const { publicId, partSize, partNumbers } = plan
    const missingBytes = partNumbers.reduce(
      (sum, part) => sum + partBytes(file, partSize, part),
      0
    )
    const alreadySent = file.size - missingBytes
    const measureSpeed = createSpeedMeter()
    this.update(id, { sentBytes: alreadySent })

    await sendParts({
      file,
      partSize,
      partNumbers,
      signal,
      putPart: this.dependencies.putPart,
      signPart: async (partNumber) => {
        const { parts } = await this.dependencies.api.signParts(publicId, {
          part_numbers: [partNumber],
        })
        return parts[0].url
      },
      onProgress: (sent) => {
        const sentBytes = alreadySent + sent
        if (signal.aborted) {
          // The parts cut short are lost: shows only what will not be sent again.
          this.update(id, { sentBytes })
          return
        }
        const bytesPerSecond = measureSpeed(sent)
        this.update(id, { sentBytes, bytesPerSecond }, { isFrequent: true })
      },
    })
  }

  private find(id: string): Upload | undefined {
    return this.uploads.find((upload) => upload.id === id)
  }

  private update(
    id: string,
    changes: Partial<Upload>,
    { isFrequent = false } = {}
  ): void {
    this.uploads = this.uploads.map((upload) =>
      upload.id === id ? { ...upload, ...changes } : upload
    )
    // Progress events arrive dozens of times per second.
    if (isFrequent && Date.now() - this.lastNotification < NOTIFY_INTERVAL_MS) {
      return
    }
    this.notify()
  }

  private notify(): void {
    this.lastNotification = Date.now()
    this.listeners.forEach((listener) => listener())
  }
}

function contentTypeOf(file: File): CreateVideoDto["content_type"] | undefined {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? ""
  return CONTENT_TYPES[extension]
}

function findProblem(file: File): string | null {
  if (!contentTypeOf(file)) return "Formato não aceito. Envie um MP4 ou WebM."
  if (file.size === 0) return "O arquivo está vazio."
  if (file.size > MAX_VIDEO_SIZE_BYTES) return "O arquivo passa de 10 GB."
  return null
}

function partBytes(file: File, partSize: number, partNumber: number): number {
  return Math.min(partSize, file.size - (partNumber - 1) * partSize)
}

/** Average speed of the last few seconds, null until one second has passed. */
function createSpeedMeter() {
  const samples: { at: number; sent: number }[] = []
  return (sent: number): number | null => {
    const now = Date.now()
    samples.push({ at: now, sent })
    while (now - samples[0].at > SPEED_WINDOW_MS) samples.shift()
    const elapsed = now - samples[0].at
    if (elapsed < 1_000) return null
    return Math.max(0, ((sent - samples[0].sent) / elapsed) * 1_000)
  }
}
