import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { PutPart } from "../put-part"
import { sendParts } from "../send-parts"

const PART_SIZE = 4
const file = new Blob(["aaaabbbbccccdd"])

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

function setup(putPart: PutPart, partNumbers = [1, 2, 3, 4]) {
  const controller = new AbortController()
  const progress: number[] = []
  const signPart = vi.fn(async (part: number) => `url-${part}`)
  const result = sendParts({
    file,
    partSize: PART_SIZE,
    partNumbers,
    signPart,
    putPart,
    signal: controller.signal,
    onProgress: (sent) => progress.push(sent),
  })
  // Observed by each test; avoids an unhandled rejection meanwhile.
  result.catch(() => {})
  return { result, controller, progress, signPart }
}

describe("sendParts", () => {
  it("sends only the requested parts, each with its own bytes", async () => {
    const sent: Record<string, string> = {}
    const { result, progress } = setup(async (url, body) => {
      sent[url] = await body.text()
    }, [2, 4])

    await result

    expect(sent).toEqual({ "url-2": "bbbb", "url-4": "dd" })
    expect(progress.at(-1)).toBe(6)
  })

  it("sends at most three parts at the same time", async () => {
    let active = 0
    let peak = 0
    const { result } = setup(async () => {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 10))
      active--
    })

    await vi.runAllTimersAsync()
    await result

    expect(peak).toBe(3)
  })

  it("signs a new URL and tries again when a part fails", async () => {
    let attempts = 0
    const { result, signPart, progress } = setup(async (_url, _body, { onProgress }) => {
      onProgress(3)
      if (++attempts === 1) throw new Error("network")
    }, [1])

    await vi.runAllTimersAsync()
    await result

    expect(signPart).toHaveBeenCalledTimes(2)
    // The bytes of the failed attempt do not count.
    expect(progress).toEqual([3, 0, 3, 4])
  })

  it("gives up after four attempts and stops the other parts", async () => {
    const aborted: string[] = []
    const { result } = setup((url, _body, { signal }) => {
      if (url === "url-1") return Promise.reject(new Error("storage is down"))
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          aborted.push(url)
          reject(signal.reason)
        })
      })
    })

    await vi.runAllTimersAsync()

    await expect(result).rejects.toThrow("storage is down")
    expect(aborted).toEqual(["url-2", "url-3"])
  })

  it("stops at once when aborted, without trying again", async () => {
    const putPart = vi.fn<PutPart>(
      (_url, _body, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason))
        })
    )
    const { result, controller } = setup(putPart)
    await vi.advanceTimersByTimeAsync(0)

    controller.abort()
    await vi.runAllTimersAsync()

    await expect(result).rejects.toThrow()
    expect(putPart).toHaveBeenCalledTimes(3)
  })
})
