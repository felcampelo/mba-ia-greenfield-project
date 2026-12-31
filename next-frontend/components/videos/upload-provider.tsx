"use client"

import * as React from "react"

import { videosApi } from "@/lib/videos/api"
import { putPart } from "@/lib/videos/put-part"
import { UploadManager, type Upload } from "@/lib/videos/upload-manager"

const UploadContext = React.createContext<UploadManager | null>(null)

const isInProgress = ({ status }: Upload) =>
  status === "queued" || status === "uploading" || status === "finishing"

function UploadProvider({ children }: { children: React.ReactNode }) {
  const [manager] = React.useState(
    () => new UploadManager({ api: videosApi, putPart })
  )

  // Closing the page interrupts the uploads: the browser asks before leaving.
  React.useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (manager.getSnapshot().some(isInProgress)) event.preventDefault()
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [manager])

  return (
    <UploadContext.Provider value={manager}>{children}</UploadContext.Provider>
  )
}

export { UploadProvider, UploadContext }
