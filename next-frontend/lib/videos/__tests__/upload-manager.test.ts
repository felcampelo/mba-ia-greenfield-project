import { beforeEach, describe, expect, it, vi } from "vitest"

import { buildVideo } from "@/mocks/factories/videos"

import { ApiError } from "../api"
import type { PutPart } from "../put-part"
import { UploadManager } from "../upload-manager"

const PART_SIZE = 4
const video = (name = "a.mp4", content = "aaaabbbbcc") => new File([content], name)

function createApi() {
  return {
    startUpload: vi.fn(async ({ size_bytes }: { size_bytes: number }) => ({
      public_id: "new-video",
      title: "a",
      status: "draft" as const,
      upload: {
        part_size_bytes: PART_SIZE,
        part_count: Math.ceil(size_bytes / PART_SIZE),
      },
    })),
    getUploadProgress: vi.fn(async () => ({
      part_size_bytes: PART_SIZE,
      part_count: 3,
      uploaded_parts: [1, 3],
      missing_parts: [2],
    })),
    signParts: vi.fn(async (_id: string, { part_numbers }: { part_numbers: number[] }) => ({
      parts: part_numbers.map((part_number) => ({ part_number, url: `part-${part_number}` })),
      expires_at: "",
    })),
    completeUpload: vi.fn(async (public_id: string) => ({
      public_id,
      status: "processing" as const,
    })),
  }
}

/** Stays pending until the upload is interrupted. */
const hang: PutPart = (_url, _body, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason))
  })

describe("UploadManager", () => {
  let api: ReturnType<typeof createApi>
  let putPart: ReturnType<typeof vi.fn<PutPart>>
  let manager: UploadManager

  beforeEach(() => {
    api = createApi()
    putPart = vi.fn<PutPart>(async () => {})
    manager = new UploadManager({ api, putPart })
  })

  const upload = (index = 0) => manager.getSnapshot()[index]
  const waitForStatus = (status: string, index = 0) =>
    vi.waitFor(() => expect(upload(index).status).toBe(status))
  const sentParts = () => putPart.mock.calls.map(([url]) => url)

  it("creates the video, sends every part and completes it", async () => {
    manager.add([video()])

    await waitForStatus("done")

    expect(api.startUpload).toHaveBeenCalledWith({
      filename: "a.mp4",
      content_type: "video/mp4",
      size_bytes: 10,
    })
    expect(sentParts()).toEqual(["part-1", "part-2", "part-3"])
    expect(api.completeUpload).toHaveBeenCalledExactlyOnceWith("new-video")
    expect(upload()).toMatchObject({ publicId: "new-video", sentBytes: 10 })
  })

  it("refuses files the API would not accept, without calling it", () => {
    const huge = video("huge.mp4")
    Object.defineProperty(huge, "size", { value: 10 * 1024 ** 3 + 1 })

    manager.add([video("notes.txt"), video("empty.webm", ""), huge])

    expect(manager.getSnapshot().map(({ error }) => error)).toEqual([
      "Formato não aceito. Envie um MP4 ou WebM.",
      "O arquivo está vazio.",
      "O arquivo passa de 10 GB.",
    ])
    expect(manager.getSnapshot().every(({ canRetry }) => !canRetry)).toBe(true)
    expect(api.startUpload).not.toHaveBeenCalled()
  })

  it("sends one file at a time, in order", async () => {
    putPart.mockImplementation(hang)
    manager.add([video("first.mp4"), video("second.webm")])
    await vi.waitFor(() => expect(putPart).toHaveBeenCalled())
    expect(upload(1).status).toBe("queued")

    manager.remove(upload(0).id)

    await waitForStatus("uploading")
    expect(upload()).toMatchObject({ filename: "second.webm" })
  })

  it("pauses showing only what is safe and resumes with the missing parts", async () => {
    putPart.mockImplementation((url, body, options) => {
      if (url !== "part-2") return Promise.resolve()
      options.onProgress(body.size)
      return hang(url, body, options)
    })
    manager.add([video()])
    await vi.waitFor(() => expect(sentParts()).toContain("part-3"))

    manager.pause(upload().id)

    // Part 2 was still in progress, so its bytes are not counted.
    await vi.waitFor(() => expect(upload()).toMatchObject({ status: "paused", sentBytes: 6 }))

    putPart.mockReset().mockResolvedValue(undefined)
    manager.resume(upload().id)
    await waitForStatus("done")
    expect(sentParts()).toEqual(["part-2"])
    expect(api.startUpload).toHaveBeenCalledTimes(1)
  })

  it("shows why it failed and continues the same video on retry", async () => {
    api.completeUpload.mockRejectedValueOnce(
      new ApiError(503, "PROCESSING_QUEUE_UNAVAILABLE", "")
    )
    manager.add([video()])
    await waitForStatus("failed")
    expect(upload().error).toMatch(/processamento está indisponível/)

    manager.resume(upload().id)

    await waitForStatus("done")
    expect(api.startUpload).toHaveBeenCalledTimes(1)
  })

  it("starts a new video on retry when the upload expired", async () => {
    api.completeUpload.mockRejectedValueOnce(new ApiError(410, "UPLOAD_EXPIRED", ""))
    manager.add([video()])
    await waitForStatus("failed")

    manager.resume(upload().id)

    await waitForStatus("done")
    expect(api.startUpload).toHaveBeenCalledTimes(2)
  })

  it("is done when the API had already completed the upload", async () => {
    api.completeUpload.mockRejectedValueOnce(new TypeError("connection lost"))
    api.getUploadProgress.mockRejectedValueOnce(
      new ApiError(409, "UPLOAD_NOT_IN_PROGRESS", "")
    )
    manager.add([video()])
    await waitForStatus("failed")

    manager.resume(upload().id)

    await waitForStatus("done")
    expect(api.completeUpload).toHaveBeenCalledTimes(1)
  })

  describe("resumeVideo", () => {
    const draft = buildVideo({
      public_id: "old-draft",
      status: "draft",
      original_filename: "a.mp4",
      size_bytes: 10,
    })

    it("sends only what the draft is missing", async () => {
      expect(manager.resumeVideo(draft, video())).toBeNull()

      await waitForStatus("done")

      expect(sentParts()).toEqual(["part-2"])
      expect(api.startUpload).not.toHaveBeenCalled()
      expect(api.completeUpload).toHaveBeenCalledWith("old-draft")
    })

    it.each([
      ["name", video("b.mp4")],
      ["size", video("a.mp4", "other")],
    ])("refuses a file with another %s", (_what, file) => {
      expect(manager.resumeVideo(draft, file)).toMatch(/mesmo arquivo/)
      expect(manager.getSnapshot()).toHaveLength(0)
    })
  })
})
