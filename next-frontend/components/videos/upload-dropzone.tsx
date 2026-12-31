"use client"

import * as React from "react"

import { UploadIcon } from "@/components/icons/upload-icon"
import { Button } from "@/components/ui/button"
import { useUploads } from "@/hooks/use-uploads"
import { cn } from "@/lib/utils"

const ACCEPTED_FILES = "video/mp4,video/webm,.mp4,.webm"

function UploadDropzone() {
  const { manager } = useUploads()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [isDragging, setIsDragging] = React.useState(false)

  function handleDrop(event: React.DragEvent) {
    event.preventDefault()
    setIsDragging(false)
    manager.add([...event.dataTransfer.files])
  }

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    manager.add([...(event.target.files ?? [])])
    // Allows choosing the same file again.
    event.target.value = ""
  }

  return (
    <div
      data-slot="upload-dropzone"
      data-dragging={isDragging}
      onDragOver={(event) => {
        event.preventDefault()
        setIsDragging(true)
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={cn(
        "flex flex-col items-center gap-3 rounded-[var(--radius-3)] border-2 border-dashed border-border px-6 py-10 text-center transition-colors",
        isDragging && "border-link bg-muted/40"
      )}
    >
      <UploadIcon className="size-10 text-muted-foreground" />
      <p className="text-body-lg text-foreground">
        Arraste seus vídeos para cá
      </p>
      <Button onClick={() => inputRef.current?.click()}>
        Escolher arquivos
      </Button>
      <p className="text-caption text-muted-foreground">
        MP4 (H.264 e AAC) ou WebM, até 10 GB cada
      </p>
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        accept={ACCEPTED_FILES}
        aria-label="Arquivos de vídeo"
        onChange={handleChange}
      />
    </div>
  )
}

export { UploadDropzone }
