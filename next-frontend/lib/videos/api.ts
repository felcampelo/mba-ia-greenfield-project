import type {
  ApiErrorEnvelope,
  CompletedUpload,
  CreateVideoDto,
  SignedParts,
  SignUploadPartsDto,
  StartedUpload,
  UploadProgress,
  Video,
  VideoList,
  VideoUrl,
} from "@/lib/api/contracts"

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = "ApiError"
  }
}

async function call<T>(
  path: string,
  { body, ...init }: { method?: string; body?: object; signal?: AbortSignal } = {}
): Promise<T> {
  const response = await fetch(`/api/videos${path}`, {
    ...init,
    ...(body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  })
  if (response.ok) return (await response.json()) as T

  const envelope = (await response
    .json()
    .catch(() => ({}))) as Partial<ApiErrorEnvelope>
  throw new ApiError(
    response.status,
    envelope.error ?? "UNKNOWN",
    String(envelope.message ?? response.statusText)
  )
}

/** The video endpoints of the BFF. Every failure is an `ApiError`. */
export const videosApi = {
  list: (page: number, signal?: AbortSignal) =>
    call<VideoList>(`?page=${page}`, { signal }),
  get: (publicId: string, signal?: AbortSignal) =>
    call<Video>(`/${publicId}`, { signal }),
  getStreamUrl: (publicId: string) => call<VideoUrl>(`/${publicId}/stream`),
  getDownloadUrl: (publicId: string) => call<VideoUrl>(`/${publicId}/download`),

  startUpload: (body: CreateVideoDto) =>
    call<StartedUpload>("", { method: "POST", body }),
  getUploadProgress: (publicId: string) =>
    call<UploadProgress>(`/${publicId}/upload`),
  signParts: (publicId: string, body: SignUploadPartsDto) =>
    call<SignedParts>(`/${publicId}/upload/parts`, { method: "POST", body }),
  completeUpload: (publicId: string) =>
    call<CompletedUpload>(`/${publicId}/upload/complete`, { method: "POST" }),
}

export type VideosApi = typeof videosApi
