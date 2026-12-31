"use client"

import * as React from "react"
import Image from "next/image"

import { VideoIcon } from "@/components/icons/video-icon"
import type { Video } from "@/lib/api/contracts"
import { cn } from "@/lib/utils"
import { formatDuration } from "@/lib/videos/format"

/**
 * Every answer of the API signs a new URL for the same image. Keeping the first
 * one avoids downloading it again each time the list is refreshed.
 */
function SignedImage({ url }: { url: string }) {
  const [src, setSrc] = React.useState(url)

  return (
    // The storage is only reachable from the browser, not by the optimizer.
    <Image
      src={src}
      alt=""
      fill
      unoptimized
      className="object-contain"
      onError={() => setSrc(url)}
    />
  )
}

function VideoThumbnail({
  video,
  className,
}: {
  video: Video
  className?: string
}) {
  return (
    <div
      className={cn(
        "relative flex aspect-video items-center justify-center overflow-hidden rounded-[var(--radius-2)] bg-muted",
        className
      )}
    >
      {video.thumbnail_url ? (
        <SignedImage url={video.thumbnail_url} />
      ) : (
        <VideoIcon className="size-8 text-muted-foreground" />
      )}
      {video.duration_seconds !== null && (
        <span className="absolute right-1 bottom-1 rounded-[var(--radius-1)] bg-overlay px-1 text-caption text-neutral-100">
          {formatDuration(video.duration_seconds)}
        </span>
      )}
    </div>
  )
}

export { VideoThumbnail }
