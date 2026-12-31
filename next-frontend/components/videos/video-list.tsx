"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"
import { LoadError } from "@/components/videos/load-error"
import { VideoListItem } from "@/components/videos/video-list-item"
import { usePolledResource } from "@/hooks/use-polled-resource"
import { useUploads } from "@/hooks/use-uploads"
import type { VideoList as VideoPage } from "@/lib/api/contracts"
import { videosApi } from "@/lib/videos/api"

const hasProcessing = ({ items }: VideoPage) =>
  items.some(({ status }) => status === "processing")

function VideoList() {
  const [page, setPage] = React.useState(1)
  const { uploads } = useUploads()
  const load = React.useCallback(
    (signal: AbortSignal) => videosApi.list(page, signal),
    [page]
  )
  // A draft appears and a finished upload starts processing: both change the list.
  const version = uploads
    .map(({ publicId, status }) => `${publicId}:${status === "done"}`)
    .join()
  const { data, error, reload } = usePolledResource(load, hasProcessing, version)

  if (error && !data) return <LoadError error={error} onRetry={reload} />
  if (!data) {
    return <p className="text-body-md text-muted-foreground">Carregando…</p>
  }
  if (data.total === 0) {
    return (
      <p className="text-body-lg text-muted-foreground">
        Você ainda não enviou nenhum vídeo.
      </p>
    )
  }

  const pageCount = Math.max(1, Math.ceil(data.total / data.limit))
  const isUploading = (publicId: string) =>
    uploads.some(
      (upload) => upload.publicId === publicId && upload.status !== "done"
    )

  return (
    <>
      <ul className="divide-y divide-border">
        {data.items.map((video) => (
          <VideoListItem
            key={video.public_id}
            video={video}
            isUploading={isUploading(video.public_id)}
          />
        ))}
      </ul>
      {pageCount > 1 && (
        <nav aria-label="Páginas" className="flex items-center justify-center gap-4 pt-4">
          <Button
            variant="outline"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Anterior
          </Button>
          <span className="text-body-md text-muted-foreground">
            Página {page} de {pageCount}
          </span>
          <Button
            variant="outline"
            disabled={page >= pageCount}
            onClick={() => setPage(page + 1)}
          >
            Próxima
          </Button>
        </nav>
      )}
    </>
  )
}

export { VideoList }
