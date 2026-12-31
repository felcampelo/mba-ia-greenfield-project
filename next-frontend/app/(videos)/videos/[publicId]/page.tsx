import type { Metadata } from "next"

import { VideoDetails } from "@/components/videos/video-details"

export const metadata: Metadata = { title: "Vídeo · StreamTube" }

export default async function VideoPage({
  params,
}: {
  params: Promise<{ publicId: string }>
}) {
  const { publicId } = await params

  return <VideoDetails key={publicId} publicId={publicId} />
}
