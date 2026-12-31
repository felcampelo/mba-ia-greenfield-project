"use client"

import * as React from "react"

import { Button } from "@/components/ui/button"
import { useUploads } from "@/hooks/use-uploads"
import type { Video } from "@/lib/api/contracts"

/** The browser forgets the file when the page closes, so it is chosen again. */
function ResumeUploadButton({ video }: { video: Video }) {
  const { manager } = useUploads()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [problem, setProblem] = React.useState<string | null>(null)

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (file) setProblem(manager.resumeVideo(video, file))
    event.target.value = ""
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="outline" onClick={() => inputRef.current?.click()}>
        Retomar envio
      </Button>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept={video.content_type}
        aria-label={`Arquivo de ${video.title}`}
        onChange={handleChange}
      />
      {problem && (
        <p role="alert" className="text-caption text-destructive-text">
          {problem}
        </p>
      )}
    </div>
  )
}

export { ResumeUploadButton }
