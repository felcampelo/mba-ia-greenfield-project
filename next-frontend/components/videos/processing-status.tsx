"use client"

import * as React from "react"
import Link from "next/link"

import { usePolledResource } from "@/hooks/use-polled-resource"
import type { Video } from "@/lib/api/contracts"
import { videosApi } from "@/lib/videos/api"
import { describeProcessingError } from "@/lib/videos/messages"

const isProcessing = ({ status }: Video) => status === "processing"

const MESSAGES: Partial<Record<Video["status"], string>> = {
  ready: "Pronto para assistir.",
  processing: "Enviado. O vídeo está sendo processado.",
}

/** Follows a sent video until its processing ends. */
function ProcessingStatus({ publicId }: { publicId: string }) {
  const load = React.useCallback(
    (signal: AbortSignal) => videosApi.get(publicId, signal),
    [publicId]
  )
  const { data: video } = usePolledResource(load, isProcessing)

  if (video?.status === "error") {
    return (
      <p role="alert" className="text-caption text-destructive-text">
        {describeProcessingError(video.error_reason)}
      </p>
    )
  }

  return (
    <p role="status" className="text-caption text-muted-foreground">
      {(video && MESSAGES[video.status]) ?? "Enviado."}{" "}
      <Link
        href={`/videos/${publicId}`}
        className="text-link hover:underline"
      >
        Ver vídeo
      </Link>
    </p>
  )
}

export { ProcessingStatus }
