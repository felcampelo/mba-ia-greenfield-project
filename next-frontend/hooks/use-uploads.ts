"use client"

import { useContext, useSyncExternalStore } from "react"

import { UploadContext } from "@/components/videos/upload-provider"

/** The uploads of this page and the actions on them. */
export function useUploads() {
  const manager = useContext(UploadContext)
  if (!manager) throw new Error("useUploads needs an <UploadProvider>")

  const uploads = useSyncExternalStore(
    manager.subscribe,
    manager.getSnapshot,
    manager.getSnapshot
  )
  return { uploads, manager }
}
