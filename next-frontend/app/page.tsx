import Link from "next/link"

import { AppHeader } from "@/components/layout/app-header"
import { Button } from "@/components/ui/button"
import { getSession } from "@/lib/auth/session"

export default async function Home() {
  const session = await getSession()

  return (
    <>
      <AppHeader email={session.isLoggedIn ? session.email : undefined} />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-start justify-center gap-4 px-6 py-10">
        <h1 className="text-display text-foreground">
          Envie e assista aos seus vídeos
        </h1>
        <p className="text-body-lg text-muted-foreground">
          Arquivos de até 10 GB, com envio que continua de onde parou.
        </p>
        <Button asChild size="md">
          {session.isLoggedIn ? (
            <Link href="/videos">Ir para meus vídeos</Link>
          ) : (
            <Link href="/signup">Criar conta</Link>
          )}
        </Button>
      </main>
    </>
  )
}
