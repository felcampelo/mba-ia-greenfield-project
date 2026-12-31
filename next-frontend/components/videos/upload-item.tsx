"use client"

import { CloseIcon } from "@/components/icons/close-icon"
import { PauseIcon } from "@/components/icons/pause-icon"
import { PlayIcon } from "@/components/icons/play-icon"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import { Progress } from "@/components/ui/progress"
import { ProcessingStatus } from "@/components/videos/processing-status"
import { formatBytes, formatRemaining } from "@/lib/videos/format"
import type { Upload, UploadManager } from "@/lib/videos/upload-manager"

function describe(upload: Upload): string {
  const { status, sentBytes, sizeBytes, bytesPerSecond } = upload
  const amount = `${formatBytes(sentBytes)} de ${formatBytes(sizeBytes)}`
  switch (status) {
    case "queued":
      return "Na fila"
    case "uploading":
      if (sentBytes === 0) return "Preparando…"
      return bytesPerSecond
        ? `${amount} · ${formatBytes(bytesPerSecond)}/s · faltam ${formatRemaining((sizeBytes - sentBytes) / bytesPerSecond)}`
        : amount
    case "paused":
      return `Pausado · ${amount}`
    case "finishing":
      return "Finalizando…"
    case "done":
      return "Enviado."
    case "failed":
      return ""
  }
}

function UploadItem({
  upload,
  manager,
}: {
  upload: Upload
  manager: UploadManager
}) {
  const { id, filename, status, error, publicId, canRetry } = upload
  const percent = Math.floor((upload.sentBytes / upload.sizeBytes) * 100) || 0
  const canPause = status === "uploading" || status === "queued"

  return (
    <li data-slot="upload-item" data-status={status} className="flex flex-col gap-2 py-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-label-md text-foreground">
          {filename}
        </span>
        <span className="text-body-md text-muted-foreground tabular-nums">
          {percent}%
        </span>

        {canPause && (
          <IconButton
            size="sm"
            aria-label={`Pausar ${filename}`}
            onClick={() => manager.pause(id)}
          >
            <PauseIcon />
          </IconButton>
        )}
        {status === "paused" && (
          <IconButton
            size="sm"
            aria-label={`Continuar ${filename}`}
            onClick={() => manager.resume(id)}
          >
            <PlayIcon />
          </IconButton>
        )}
        {status === "failed" && canRetry && (
          <Button variant="outline" onClick={() => manager.resume(id)}>
            Tentar de novo
          </Button>
        )}
        {status !== "finishing" && (
          <IconButton
            size="sm"
            aria-label={`Remover ${filename} da lista`}
            onClick={() => manager.remove(id)}
          >
            <CloseIcon />
          </IconButton>
        )}
      </div>

      <Progress value={percent} aria-label={`Envio de ${filename}`} />

      {error && (
        <p role="alert" className="text-caption text-destructive-text">
          {error}
        </p>
      )}
      {status === "done" && publicId ? (
        <ProcessingStatus publicId={publicId} />
      ) : (
        !error && (
          <p className="text-caption text-muted-foreground">
            {describe(upload)}
          </p>
        )
      )}
    </li>
  )
}

export { UploadItem }
