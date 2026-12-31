const UNITS = ["B", "KB", "MB", "GB"]

export function formatBytes(bytes: number): string {
  const exponent = Math.min(
    Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)),
    UNITS.length - 1
  )
  const value = bytes / 1024 ** exponent
  const digits = exponent > 1 ? 1 : 0
  return `${value.toLocaleString("pt-BR", { maximumFractionDigits: digits })} ${UNITS[exponent]}`
}

/** 93.4 → "1:33"; 3725 → "1:02:05" */
export function formatDuration(seconds: number): string {
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = String(total % 60).padStart(2, "0")
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`
}

/** 45 → "45 s"; 130 → "2 min"; 4000 → "1 h 7 min" */
export function formatRemaining(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  })
}
