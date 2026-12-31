"use client"

import Link from "next/link"

import { Button } from "@/components/ui/button"
import { ApiError } from "@/lib/videos/api"
import { describeError } from "@/lib/videos/messages"

function LoadError({
  error,
  onRetry,
}: {
  error: unknown
  onRetry: () => void
}) {
  const isLoggedOut = error instanceof ApiError && error.status === 401

  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p className="text-body-lg text-destructive-text">
        {describeError(error)}
      </p>
      {isLoggedOut ? (
        <Button asChild>
          <Link href="/login">Entrar</Link>
        </Button>
      ) : (
        <Button variant="outline" onClick={onRetry}>
          Tentar de novo
        </Button>
      )}
    </div>
  )
}

export { LoadError }
