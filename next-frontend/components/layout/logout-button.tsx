"use client"

import { Button } from "@/components/ui/button"

function LogoutButton() {
  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" })
    // A full page load also drops the uploads kept in memory.
    window.location.assign("/login")
  }

  return (
    <Button variant="ghost" onClick={logout} className="min-w-0 px-2 sm:px-4">
      Sair
    </Button>
  )
}

export { LogoutButton }
