export type PutPart = (
  url: string,
  body: Blob,
  options: { signal: AbortSignal; onProgress: (sentBytes: number) => void }
) => Promise<void>

/**
 * Sends one part straight to the storage. Uses XMLHttpRequest because `fetch`
 * does not report upload progress.
 */
export const putPart: PutPart = (url, body, { signal, onProgress }) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)

    const request = new XMLHttpRequest()
    const abort = () => request.abort()
    signal.addEventListener("abort", abort)

    request.upload.onprogress = ({ loaded }) => onProgress(loaded)
    request.onload = () =>
      request.status === 200
        ? resolve()
        : reject(new Error(`The storage answered ${request.status}`))
    request.onerror = () => reject(new Error("The storage is unreachable"))
    request.onabort = () => reject(signal.reason)
    request.onloadend = () => signal.removeEventListener("abort", abort)

    request.open("PUT", url)
    request.send(body)
  })
