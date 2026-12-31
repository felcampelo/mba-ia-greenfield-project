import type { Video, VideoList } from "@/lib/api/contracts";

const baseVideo: Video = {
  public_id: "video-ready",
  title: "Minha viagem",
  status: "ready",
  error_reason: null,
  original_filename: "Minha viagem.mp4",
  content_type: "video/mp4",
  size_bytes: 157_286_400,
  duration_seconds: 93.4,
  width: 1920,
  height: 1080,
  video_codec: "h264",
  audio_codec: "aac",
  container: "mp4",
  thumbnail_url: null,
  created_at: "2026-12-30T12:00:00.000Z",
};

const UNPROCESSED = {
  duration_seconds: null,
  width: null,
  height: null,
  video_codec: null,
  audio_codec: null,
  container: null,
} satisfies Partial<Video>;

export const buildVideo = (overrides: Partial<Video> = {}): Video => ({
  ...baseVideo,
  ...(overrides.status && overrides.status !== "ready" && UNPROCESSED),
  ...overrides,
});

export const buildVideoList = (
  items: Video[],
  overrides: Partial<VideoList> = {}
): VideoList => ({
  items,
  total: items.length,
  page: 1,
  limit: 20,
  ...overrides,
});
