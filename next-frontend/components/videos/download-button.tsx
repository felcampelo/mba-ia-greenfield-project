"use client"

import * as React from "react"

import { DownloadIcon } from "@/components/icons/download-icon"
import { Button } from "@/components/ui/button"
import { videosApi } from "@/lib/videos/api"
import { describeError } from "@/lib/videos/messages"

function DownloadButton({ publicId }: { publicId: string }) {
  const [problem, setProblem] = React.useState<string | null>(null)

  async function download() {
    setProblem(null)
    try {
      // The URL answers as an attachment, so the page stays where it is.
      const { url } = await videosApi.getDownloadUrl(publicId)
      window.location.assign(url)
    } catch (error) {
      setProblem(describeError(error))
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="outline" onClick={download}>
        <DownloadIcon />
        Baixar
      </Button>
      {problem && (
        <p role="alert" className="text-caption text-destructive-text">
          {problem}
        </p>
      )}
    </div>
  )
}

export { DownloadButton }
