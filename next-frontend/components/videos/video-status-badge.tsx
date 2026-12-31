import type { ComponentProps } from "react"

import { Badge } from "@/components/ui/badge"
import type { Video } from "@/lib/api/contracts"

const STATUSES: Record<
  Video["status"],
  { label: string; variant: ComponentProps<typeof Badge>["variant"] }
> = {
  draft: { label: "Envio incompleto", variant: "outline" },
  processing: { label: "Processando", variant: "info" },
  ready: { label: "Pronto", variant: "success" },
  error: { label: "Erro", variant: "destructive" },
}

function VideoStatusBadge({
  status,
  isUploading = false,
}: {
  status: Video["status"]
  isUploading?: boolean
}) {
  if (status === "draft" && isUploading) {
    return <Badge variant="info">Enviando</Badge>
  }
  const { label, variant } = STATUSES[status]
  return <Badge variant={variant}>{label}</Badge>
}

export { VideoStatusBadge }
