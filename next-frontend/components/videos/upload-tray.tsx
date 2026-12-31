"use client"

import { UploadItem } from "@/components/videos/upload-item"
import { useUploads } from "@/hooks/use-uploads"

/** Uploads of this visit, visible on every video screen. */
function UploadTray() {
  const { uploads, manager } = useUploads()
  if (uploads.length === 0) return null

  return (
    <section
      aria-label="Envios"
      className="rounded-[var(--radius-3)] border border-border bg-card px-4 py-2"
    >
      <h2 className="pt-2 text-label-lg text-foreground">Envios</h2>
      <ul className="divide-y divide-border">
        {uploads.map((upload) => (
          <UploadItem key={upload.id} upload={upload} manager={manager} />
        ))}
      </ul>
    </section>
  )
}

export { UploadTray }
