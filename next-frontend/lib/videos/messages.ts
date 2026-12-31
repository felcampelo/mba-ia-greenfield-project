import type { Video } from "@/lib/api/contracts"

import { ApiError } from "./api"

const API_ERRORS: Record<string, string> = {
  UNAUTHORIZED: "Sua sessão expirou. Entre novamente.",
  API_UNAVAILABLE: "O servidor não respondeu. Tente de novo em instantes.",
  VIDEO_NOT_FOUND: "Vídeo não encontrado.",
  VIDEO_NOT_READY: "O vídeo ainda não está pronto.",
  UPLOAD_NOT_IN_PROGRESS: "Este vídeo não está mais recebendo o envio.",
  UPLOAD_EXPIRED:
    "O envio ficou parado por mais de 24 horas e expirou. Comece de novo.",
  UPLOAD_SIZE_MISMATCH:
    "O arquivo recebido não tem o tamanho esperado. Comece de novo.",
  PROCESSING_QUEUE_UNAVAILABLE:
    "O arquivo chegou, mas o processamento está indisponível. Tente de novo em instantes.",
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    return API_ERRORS[error.code] ?? `Algo deu errado: ${error.message}`
  }
  return "Sem conexão com o servidor. Verifique sua rede e tente de novo."
}

const PROCESSING_ERRORS: Record<NonNullable<Video["error_reason"]>, string> = {
  UPLOAD_SIZE_MISMATCH: "O arquivo recebido não tinha o tamanho esperado.",
  INVALID_VIDEO_FILE:
    "O arquivo não é um vídeo válido ou está corrompido.",
  UNSUPPORTED_FORMAT:
    "Formato não aceito. Use MP4 (H.264 com AAC) ou WebM (VP8, VP9 ou AV1 com Opus ou Vorbis).",
  PROCESSING_FAILED: "O processamento falhou depois de várias tentativas.",
}

export function describeProcessingError(reason: Video["error_reason"]): string {
  return reason ? PROCESSING_ERRORS[reason] : "O processamento falhou."
}
