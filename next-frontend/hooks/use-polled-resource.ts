"use client"

import { useCallback, useEffect, useState } from "react"

const POLL_INTERVAL_MS = 3_000

type State<T> = { source: unknown; data?: T; error?: unknown }

/**
 * Loads a resource and keeps reloading it while `shouldPoll` says it can still
 * change. `load` and `shouldPoll` must be stable; a new `load` is a new resource,
 * and a new `version` reloads the same one without hiding what is on screen.
 */
export function usePolledResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  shouldPoll: (data: T) => boolean,
  version: string = ""
) {
  const [state, setState] = useState<State<T>>({ source: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined

    async function run() {
      try {
        const data = await load(controller.signal)
        if (controller.signal.aborted) return
        setState({ source: load, data })
        if (shouldPoll(data)) timer = setTimeout(run, POLL_INTERVAL_MS)
      } catch (error) {
        if (controller.signal.aborted) return
        // Keeps what was already loaded: the failure may be momentary.
        setState((previous) => ({
          source: load,
          data: previous.source === load ? previous.data : undefined,
          error,
        }))
      }
    }

    void run()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [load, shouldPoll, version, attempt])

  const reload = useCallback(() => setAttempt((count) => count + 1), [])
  const isCurrent = state.source === load

  return {
    data: isCurrent ? state.data : undefined,
    error: isCurrent ? state.error : undefined,
    reload,
  }
}
