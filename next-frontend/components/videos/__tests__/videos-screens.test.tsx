// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http, HttpResponse } from "msw"
import { describe, expect, it, vi } from "vitest"

import { ProcessingStatus } from "@/components/videos/processing-status"
import { UploadDropzone } from "@/components/videos/upload-dropzone"
import { UploadProvider } from "@/components/videos/upload-provider"
import { UploadTray } from "@/components/videos/upload-tray"
import { VideoDetails } from "@/components/videos/video-details"
import { VideoList } from "@/components/videos/video-list"
import { buildVideo, buildVideoList } from "@/mocks/factories/videos"
import { server } from "@/mocks/server"

const show = (ui: React.ReactNode) => render(<UploadProvider>{ui}</UploadProvider>)

const serveList = (...args: Parameters<typeof buildVideoList>) =>
  server.use(
    http.get("/api/videos", () => HttpResponse.json(buildVideoList(...args)))
  )

const serveVideo = (video: ReturnType<typeof buildVideo>) =>
  server.use(
    http.get("/api/videos/:publicId", () => HttpResponse.json(video)),
    http.get("/api/videos/:publicId/stream", () =>
      HttpResponse.json({ url: "http://storage.test/stream", expires_at: "" })
    )
  )

describe("<VideoList />", () => {
  it("shows each video with what its status calls for", async () => {
    serveList([
      buildVideo(),
      buildVideo({ public_id: "d", title: "Rascunho", status: "draft" }),
      buildVideo({
        public_id: "e",
        title: "Celular",
        status: "error",
        error_reason: "UNSUPPORTED_FORMAT",
      }),
    ])

    show(<VideoList />)

    const [ready, draft, failed] = await screen.findAllByRole("listitem")
    expect(within(ready).getByText("Pronto")).toBeInTheDocument()
    expect(within(ready).getByText("1:33")).toBeInTheDocument()
    expect(within(ready).getByRole("link", { name: "Minha viagem" })).toHaveAttribute(
      "href",
      "/videos/video-ready"
    )
    expect(within(draft).getByText("Envio incompleto")).toBeInTheDocument()
    expect(within(draft).getByRole("button", { name: "Retomar envio" })).toBeInTheDocument()
    expect(within(failed).getByText(/Formato não aceito/)).toBeInTheDocument()
  })

  it("refreshes by itself while a video is processing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let calls = 0
    server.use(
      http.get("/api/videos", () =>
        HttpResponse.json(
          buildVideoList([buildVideo({ status: ++calls === 1 ? "processing" : "ready" })])
        )
      )
    )

    show(<VideoList />)
    expect(await screen.findByText("Processando")).toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await screen.findByText("Pronto")).toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(10_000)

    // Nothing is left to wait for.
    expect(calls).toBe(2)
    vi.useRealTimers()
  })

  it("moves between pages", async () => {
    const user = userEvent.setup()
    server.use(
      http.get("/api/videos", ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get("page"))
        return HttpResponse.json(
          buildVideoList([buildVideo({ title: `Vídeo da página ${page}` })], { page, total: 21 })
        )
      })
    )

    show(<VideoList />)
    expect(await screen.findByText("Vídeo da página 1")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Próxima" }))

    expect(await screen.findByText("Vídeo da página 2")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Próxima" })).toBeDisabled()
  })

  it("offers to log in again when the session is over", async () => {
    server.use(
      http.get("/api/videos", () =>
        HttpResponse.json({ statusCode: 401, error: "UNAUTHORIZED" }, { status: 401 })
      )
    )

    show(<VideoList />)

    expect(await screen.findByRole("alert")).toHaveTextContent("Sua sessão expirou")
    expect(screen.getByRole("link", { name: "Entrar" })).toHaveAttribute("href", "/login")
  })

  it("tells when there is nothing yet", async () => {
    serveList([])

    show(<VideoList />)

    expect(await screen.findByText(/ainda não enviou/)).toBeInTheDocument()
  })
})

describe("<VideoDetails />", () => {
  it("plays a ready video and shows its metadata", async () => {
    serveVideo(buildVideo({ audio_codec: null }))

    show(<VideoDetails publicId="video-ready" />)

    const player = await screen.findByLabelText("Minha viagem")
    await vi.waitFor(() =>
      expect(player).toHaveAttribute("src", "http://storage.test/stream")
    )
    expect(screen.getByText("1920×1080")).toBeInTheDocument()
    expect(screen.getByText("Sem áudio")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Baixar" })).toBeInTheDocument()
  })

  it.each([
    ["draft", { status: "draft" }, /ainda não terminou/],
    ["processing", { status: "processing" }, /sendo processado/],
    ["error", { status: "error", error_reason: "PROCESSING_FAILED" }, /falhou depois de várias/],
  ] as const)("explains a video in %s, without a player", async (_name, fields, message) => {
    serveVideo(buildVideo(fields))

    show(<VideoDetails publicId="video-ready" />)

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.queryByLabelText("Minha viagem")).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Baixar" })).not.toBeInTheDocument()
  })
})

describe("<UploadTray />", () => {
  it("shows a chosen file that cannot be sent and lets it be removed", async () => {
    // `applyAccept: false`: dropping a file skips the filter of the file picker.
    const user = userEvent.setup({ applyAccept: false })
    show(
      <>
        <UploadTray />
        <UploadDropzone />
      </>
    )
    expect(screen.queryByRole("region", { name: "Envios" })).not.toBeInTheDocument()

    await user.upload(screen.getByLabelText("Arquivos de vídeo"), new File(["x"], "notas.txt"))

    expect(screen.getByRole("alert")).toHaveTextContent("Formato não aceito")
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Remover notas.txt da lista" }))
    expect(screen.queryByRole("region", { name: "Envios" })).not.toBeInTheDocument()
  })
})

describe("<ProcessingStatus />", () => {
  it.each([
    ["ready", { status: "ready" }, /Pronto para assistir/],
    [
      "error",
      { status: "error", error_reason: "UNSUPPORTED_FORMAT" },
      /Formato não aceito/,
    ],
  ] as const)(
    "stops saying it is processing when the video is %s",
    async (_name, finished, message) => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      let calls = 0
      server.use(
        http.get("/api/videos/:publicId", () =>
          HttpResponse.json(
            buildVideo(++calls === 1 ? { status: "processing" } : finished)
          )
        )
      )

      render(<ProcessingStatus publicId="video-ready" />)
      expect(await screen.findByText(/sendo processado/)).toBeInTheDocument()
      await vi.advanceTimersByTimeAsync(3_000)

      expect(await screen.findByText(message)).toBeInTheDocument()
      expect(screen.queryByText(/sendo processado/)).not.toBeInTheDocument()
      vi.useRealTimers()
    }
  )
})
