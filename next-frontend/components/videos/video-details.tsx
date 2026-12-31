"use client"

import * as React from "react"

import { DownloadButton } from "@/components/videos/download-button"
import { LoadError } from "@/components/videos/load-error"
import { ResumeUploadButton } from "@/components/videos/resume-upload-button"
import { VideoPlayer } from "@/components/videos/video-player"
import { VideoStatusBadge } from "@/components/videos/video-status-badge"
import { usePolledResource } from "@/hooks/use-polled-resource"
import { useUploads } from "@/hooks/use-uploads"
import type { Video } from "@/lib/api/contracts"
import { videosApi } from "@/lib/videos/api"
import { formatBytes, formatDate, formatDuration } from "@/lib/videos/format"
import { describeProcessingError } from "@/lib/videos/messages"

const isProcessing = ({ status }: Video) => status === "processing"

const WAITING_MESSAGES: Partial<Record<Video["status"], string>> = {
  draft: "O envio deste vídeo ainda não terminou.",
  processing: "O vídeo está sendo processado. Esta página se atualiza sozinha.",
}

function metadataOf(video: Video): [label: string, value: string][] {
  const rows: [string, string | null][] = [
    ["Duração", video.duration_seconds && formatDuration(video.duration_seconds)],
    ["Resolução", video.width && `${video.width}×${video.height}`],
    ["Formato", video.container?.toUpperCase() ?? null],
    ["Codec de vídeo", video.video_codec],
    ["Codec de áudio", video.status === "ready" ? (video.audio_codec ?? "Sem áudio") : null],
    ["Tamanho", formatBytes(video.size_bytes)],
    ["Arquivo original", video.original_filename],
    ["Enviado em", formatDate(video.created_at)],
  ].map(([label, value]) => [String(label), value ? String(value) : null])
  return rows.filter((row): row is [string, string] => row[1] !== null)
}

function VideoDetails({ publicId }: { publicId: string }) {
  const { uploads } = useUploads()
  const upload = uploads.find((item) => item.publicId === publicId)
  const load = React.useCallback(
    (signal: AbortSignal) => videosApi.get(publicId, signal),
    [publicId]
  )
  const { data: video, error, reload } = usePolledResource(
    load,
    isProcessing,
    String(upload?.status === "done")
  )

  if (error && !video) return <LoadError error={error} onRetry={reload} />
  if (!video) {
    return <p className="text-body-md text-muted-foreground">Carregando…</p>
  }

  const isUploading = upload !== undefined && upload.status !== "done"

  return (
    <article className="flex flex-col gap-6">
      {video.status === "ready" && <VideoPlayer video={video} />}

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
          <h1 className="max-w-full text-h1 break-words text-foreground">
            {video.title}
          </h1>
          <VideoStatusBadge status={video.status} isUploading={isUploading} />
        </div>
        {video.status === "ready" && <DownloadButton publicId={publicId} />}
      </div>

      {WAITING_MESSAGES[video.status] && (
        <p role="status" className="text-body-lg text-muted-foreground">
          {WAITING_MESSAGES[video.status]}
        </p>
      )}
      {video.status === "draft" && !isUploading && (
        <ResumeUploadButton video={video} />
      )}
      {video.status === "error" && (
        <p role="alert" className="text-body-lg text-destructive-text">
          {describeProcessingError(video.error_reason)}
        </p>
      )}

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {metadataOf(video).map(([label, value]) => (
          <div key={label} className="flex flex-col">
            <dt className="text-caption text-muted-foreground">{label}</dt>
            <dd className="text-body-lg break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </article>
  )
}

export { VideoDetails }
