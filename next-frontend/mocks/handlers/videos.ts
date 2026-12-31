import { http, HttpResponse } from "msw";

import type {
  ApiErrorEnvelope,
  CompletedUpload,
  SignedParts,
  StartedUpload,
  UploadProgress,
  Video,
  VideoList,
  VideoUrl,
} from "@/lib/api/contracts";
import { env } from "@/lib/env";
import { buildVideo, buildVideoList } from "@/mocks/factories/videos";

const VIDEOS = `${env.API_URL}/videos`;
const PART_SIZE = 67_108_864;

const videos = [
  buildVideo(),
  buildVideo({ public_id: "video-draft", title: "Rascunho", status: "draft" }),
  buildVideo({
    public_id: "video-error",
    title: "Celular",
    status: "error",
    error_reason: "UNSUPPORTED_FORMAT",
  }),
];

const notFound = () =>
  HttpResponse.json<Video | ApiErrorEnvelope>(
    { statusCode: 404, error: "VIDEO_NOT_FOUND", message: "Video not found" },
    { status: 404 }
  );

const videoUrl = (name: string): VideoUrl => ({
  url: `http://storage.test/${name}`,
  expires_at: "2026-12-30T18:00:00.000Z",
});

export const handlers = [
  http.get(VIDEOS, () => HttpResponse.json<VideoList>(buildVideoList(videos))),

  http.post(VIDEOS, async ({ request }) => {
    const { filename, size_bytes } = (await request.json()) as {
      filename: string;
      size_bytes: number;
    };
    return HttpResponse.json<StartedUpload>(
      {
        public_id: "video-new",
        title: filename.replace(/\.[^.]*$/, ""),
        status: "draft",
        upload: {
          part_size_bytes: PART_SIZE,
          part_count: Math.ceil(size_bytes / PART_SIZE),
        },
      },
      { status: 201 }
    );
  }),

  http.get(`${VIDEOS}/:publicId`, ({ params }) => {
    const video = videos.find(({ public_id }) => public_id === params.publicId);
    return video ? HttpResponse.json<Video | ApiErrorEnvelope>(video) : notFound();
  }),

  http.get(`${VIDEOS}/:publicId/stream`, () =>
    HttpResponse.json<VideoUrl>(videoUrl("stream"))
  ),

  http.get(`${VIDEOS}/:publicId/download`, () =>
    HttpResponse.json<VideoUrl>(videoUrl("download"))
  ),

  http.get(`${VIDEOS}/:publicId/upload`, () =>
    HttpResponse.json<UploadProgress>({
      part_size_bytes: PART_SIZE,
      part_count: 3,
      uploaded_parts: [1, 3],
      missing_parts: [2],
    })
  ),

  http.post(`${VIDEOS}/:publicId/upload/parts`, async ({ request }) => {
    const { part_numbers } = (await request.json()) as { part_numbers: number[] };
    return HttpResponse.json<SignedParts>({
      parts: part_numbers.map((part_number) => ({
        part_number,
        url: `http://storage.test/part/${part_number}`,
      })),
      expires_at: "2026-12-30T13:00:00.000Z",
    });
  }),

  http.post(`${VIDEOS}/:publicId/upload/complete`, ({ params }) =>
    HttpResponse.json<CompletedUpload>(
      { public_id: String(params.publicId), status: "processing" },
      { status: 202 }
    )
  ),
];
