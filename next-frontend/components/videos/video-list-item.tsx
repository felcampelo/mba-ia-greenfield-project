"use client"

import Link from "next/link"

import { ResumeUploadButton } from "@/components/videos/resume-upload-button"
import { VideoStatusBadge } from "@/components/videos/video-status-badge"
import { VideoThumbnail } from "@/components/videos/video-thumbnail"
import type { Video } from "@/lib/api/contracts"
import { formatBytes, formatDate } from "@/lib/videos/format"
import { describeProcessingError } from "@/lib/videos/messages"

function VideoListItem({
  video,
  isUploading,
}: {
  video: Video
  isUploading: boolean
}) {
  const details = [
    formatBytes(video.size_bytes),
    video.width && `${video.width}×${video.height}`,
    formatDate(video.created_at),
  ].filter(Boolean)

  return (
    <li data-slot="video-list-item" className="flex flex-col gap-4 py-4 sm:flex-row">
      <VideoThumbnail video={video} className="w-full shrink-0 sm:w-44" />

      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <Link
          href={`/videos/${video.public_id}`}
          className="max-w-full truncate rounded-[var(--radius-1)] text-label-lg text-foreground outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {video.title}
        </Link>
        <VideoStatusBadge status={video.status} isUploading={isUploading} />
        <p className="text-caption text-muted-foreground">
          {details.join(" · ")}
        </p>
        {video.status === "error" && (
          <p className="text-caption text-destructive-text">
            {describeProcessingError(video.error_reason)}
          </p>
        )}
        {video.status === "draft" && !isUploading && (
          <ResumeUploadButton video={video} />
        )}
      </div>
    </li>
  )
}

export { VideoListItem }
