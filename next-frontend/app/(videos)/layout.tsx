import { redirect } from "next/navigation"

import { AppHeader } from "@/components/layout/app-header"
import { UploadTray } from "@/components/videos/upload-tray"
import { getSession } from "@/lib/auth/session"

export default async function VideosLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await getSession()
  if (!session.isLoggedIn) redirect("/login")

  return (
    <>
      <AppHeader email={session.email} />
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-6 py-8">
        <UploadTray />
        {children}
      </main>
    </>
  )
}
