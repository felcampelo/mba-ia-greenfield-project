"use client"

import * as React from "react"

import { LoadError } from "@/components/videos/load-error"
import { usePolledResource } from "@/hooks/use-polled-resource"
import type { Video } from "@/lib/api/contracts"
import { videosApi } from "@/lib/videos/api"

const never = () => false

function VideoPlayer({ video }: { video: Video }) {
  const { public_id } = video
  const load = React.useCallback(
    () => videosApi.getStreamUrl(public_id),
    [public_id]
  )
  const { data, error, reload } = usePolledResource(load, never)

  if (error) return <LoadError error={error} onRetry={reload} />

  return (
    <video
      controls
      preload="metadata"
      src={data?.url}
      poster={video.thumbnail_url ?? undefined}
      aria-label={video.title}
      className="aspect-video w-full rounded-[var(--radius-3)] bg-almost-black-1000"
    />
  )
}

export { VideoPlayer }
