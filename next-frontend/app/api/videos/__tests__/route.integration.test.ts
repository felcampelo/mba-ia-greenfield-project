import { http, HttpResponse } from "msw";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "@/lib/env";
import { server } from "@/mocks/server";

const cookieMap = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    get: (name: string) =>
      cookieMap.has(name) ? { name, value: cookieMap.get(name)! } : undefined,
    set: (name: string, value: string) => { cookieMap.set(name, value); },
    delete: (name: string) => { cookieMap.delete(name); },
  }),
}));

type Handler = (
  request: Request,
  context: { params: Promise<{ publicId: string }> }
) => Promise<Response>;

const context = { params: Promise.resolve({ publicId: "video-ready" }) };

const { setSession, getSession } = await import("@/lib/auth/session");

let collection: { GET: Handler; POST: Handler };
let video: { GET: Handler };
let stream: { GET: Handler };
let download: { GET: Handler };
let upload: { GET: Handler };
let parts: { POST: Handler };
let complete: { POST: Handler };

// The upstream client keeps the `fetch` that exists when it is created, so the
// routes can only be imported after MSW has replaced it.
beforeAll(async () => {
  collection = await import("@/app/api/videos/route");
  video = await import("@/app/api/videos/[publicId]/route");
  stream = await import("@/app/api/videos/[publicId]/stream/route");
  download = await import("@/app/api/videos/[publicId]/download/route");
  upload = await import("@/app/api/videos/[publicId]/upload/route");
  parts = await import("@/app/api/videos/[publicId]/upload/parts/route");
  complete = await import("@/app/api/videos/[publicId]/upload/complete/route");
});

const get = (path = "") => new Request(`http://localhost/api/videos${path}`);
const post = (path: string, body?: object) =>
  new Request(`http://localhost/api/videos${path}`, {
    method: "POST",
    body: body && JSON.stringify(body),
  });

let sessionCount = 0;

beforeEach(async () => {
  cookieMap.clear();
  await setSession({
    accessToken: "access-token",
    refreshToken: `refresh-token-${++sessionCount}`,
    userId: "",
    email: "alice@example.com",
    channelSlug: "",
  });
});

describe("/api/videos", () => {
  it("lists as the logged-in user, passing the page on", async () => {
    let received: Request | undefined;
    server.use(
      http.get(`${env.API_URL}/videos`, ({ request }) => {
        received = request;
        return HttpResponse.json({ items: [], total: 0, page: 2, limit: 20 });
      })
    );

    const res = await collection.GET(get("?page=2"), context);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], total: 0, page: 2, limit: 20 });
    expect(new URL(received!.url).search).toBe("?page=2");
    expect(received!.headers.get("authorization")).toBe("Bearer access-token");
  });

  it("starts an upload with the body it received", async () => {
    const res = await collection.POST(
      post("", { filename: "a.mp4", content_type: "video/mp4", size_bytes: 10 }),
      context
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ public_id: "video-new", title: "a" });
  });

  it("passes API errors through", async () => {
    const res = await video.GET(get("/unknown"), {
      params: Promise.resolve({ publicId: "unknown" }),
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "VIDEO_NOT_FOUND" });
  });

  it.each([
    ["video", () => video.GET(get(), context), 200, { public_id: "video-ready" }],
    ["stream", () => stream.GET(get(), context), 200, { url: "http://storage.test/stream" }],
    ["download", () => download.GET(get(), context), 200, { url: "http://storage.test/download" }],
    ["upload", () => upload.GET(get(), context), 200, { missing_parts: [2] }],
    ["parts", () => parts.POST(post("", { part_numbers: [2] }), context), 200, { parts: [{ part_number: 2 }] }],
    ["complete", () => complete.POST(post(""), context), 202, { status: "processing" }],
  ])("forwards %s", async (_name, call, status, body) => {
    const res = await call();

    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject(body);
  });

  it("answers 401 without calling the API when logged out", async () => {
    cookieMap.clear();
    let calls = 0;
    server.use(
      http.get(`${env.API_URL}/videos`, () => {
        calls++;
        return HttpResponse.json({});
      })
    );

    const res = await collection.GET(get(), context);

    expect(res.status).toBe(401);
    expect(calls).toBe(0);
  });

  it("renews an expired access token and repeats the call", async () => {
    server.use(
      http.get(`${env.API_URL}/videos`, ({ request }) =>
        request.headers.get("authorization") === "Bearer renewed"
          ? HttpResponse.json({ items: [], total: 0, page: 1, limit: 20 })
          : HttpResponse.json({ statusCode: 401 }, { status: 401 })
      ),
      http.post(`${env.API_URL}/auth/refresh`, () =>
        HttpResponse.json({ access_token: "renewed", refresh_token: "renewed-rt" })
      )
    );

    const res = await collection.GET(get(), context);

    expect(res.status).toBe(200);
    expect((await getSession()).refreshToken).toBe("renewed-rt");
  });

  it("answers 502 when the API is unreachable", async () => {
    server.use(http.get(`${env.API_URL}/videos`, () => HttpResponse.error()));

    const res = await collection.GET(get(), context);

    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: "API_UNAVAILABLE" });
  });
});
