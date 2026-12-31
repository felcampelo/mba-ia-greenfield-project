import type { PutPart } from "./put-part"

const PARALLEL_PARTS = 3
const MAX_ATTEMPTS = 4
const FIRST_RETRY_DELAY_MS = 1_000

export type SendPartsOptions = {
  file: Blob
  partSize: number
  partNumbers: number[]
  /** Called right before each attempt, so a URL never expires while waiting. */
  signPart: (partNumber: number) => Promise<string>
  putPart: PutPart
  signal: AbortSignal
  /** Bytes sent in this call, including parts still in progress. */
  onProgress: (sentBytes: number) => void
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        reject(signal.reason)
      },
      { once: true }
    )
  })
}

/** Sends the given parts of a file, a few at a time, retrying each on failure. */
export async function sendParts({
  file,
  partSize,
  partNumbers,
  signPart,
  putPart,
  signal,
  onProgress,
}: SendPartsOptions): Promise<void> {
  const pending = [...partNumbers]
  const sentByPart = new Map<number, number>()
  // Stops the other parts when one of them fails for good.
  const failure = new AbortController()
  const anySignal = AbortSignal.any([signal, failure.signal])

  const report = (partNumber: number, bytes: number) => {
    sentByPart.set(partNumber, bytes)
    onProgress([...sentByPart.values()].reduce((sum, sent) => sum + sent, 0))
  }

  async function sendPart(partNumber: number): Promise<void> {
    const start = (partNumber - 1) * partSize
    const body = file.slice(start, start + partSize)

    for (let attempt = 1; ; attempt++) {
      try {
        const url = await signPart(partNumber)
        await putPart(url, body, {
          signal: anySignal,
          onProgress: (sent) => report(partNumber, sent),
        })
        report(partNumber, body.size)
        return
      } catch (error) {
        report(partNumber, 0)
        if (anySignal.aborted || attempt === MAX_ATTEMPTS) throw error
        await wait(FIRST_RETRY_DELAY_MS * 2 ** (attempt - 1), anySignal)
      }
    }
  }

  async function work(): Promise<void> {
    for (;;) {
      anySignal.throwIfAborted()
      const partNumber = pending.shift()
      if (partNumber === undefined) return
      await sendPart(partNumber)
    }
  }

  try {
    await Promise.all(Array.from({ length: PARALLEL_PARTS }, work))
  } catch (error) {
    failure.abort(error)
    throw error
  }
}
