import Link from "next/link"

import { BrandLogo } from "@/components/auth/brand-logo"
import { LogoutButton } from "@/components/layout/logout-button"
import { Button } from "@/components/ui/button"

function AppHeader({ email }: { email?: string }) {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex w-full max-w-5xl items-center gap-2 px-6 py-3">
        <Link
          href="/"
          className="rounded-[var(--radius-1)] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <BrandLogo size="md" />
        </Link>

        <nav className="ml-auto flex items-center gap-1 sm:gap-2">
          {email ? (
            <>
              <Button asChild variant="ghost" className="min-w-0 px-2 sm:px-4">
                <Link href="/videos">Meus vídeos</Link>
              </Button>
              <span className="hidden text-body-md text-muted-foreground md:inline">
                {email}
              </span>
              <LogoutButton />
            </>
          ) : (
            <Button asChild>
              <Link href="/login">Entrar</Link>
            </Button>
          )}
        </nav>
      </div>
    </header>
  )
}

export { AppHeader }
