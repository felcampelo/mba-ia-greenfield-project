import type { Metadata } from "next"

import { UploadDropzone } from "@/components/videos/upload-dropzone"
import { VideoList } from "@/components/videos/video-list"

export const metadata: Metadata = { title: "Meus vídeos · StreamTube" }

export default function VideosPage() {
  return (
    <>
      <UploadDropzone />
      <section className="flex flex-col gap-2">
        <h1 className="text-h1 text-foreground">Meus vídeos</h1>
        <VideoList />
      </section>
    </>
  )
}
