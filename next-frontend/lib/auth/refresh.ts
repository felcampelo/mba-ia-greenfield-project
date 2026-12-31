import { env } from "@/lib/env";

import { destroySession, getSession, setSession } from "./session";

type Tokens = { accessToken: string; refreshToken: string };

/**
 * How long the result of a refresh is reused. A request may leave the browser
 * with the old cookie right before the new one arrives; using that refresh token
 * a second time would make the API revoke the whole session.
 */
const REUSE_WINDOW_MS = 60_000;

// Keyed by the token being replaced, so one user never gets another's result.
const refreshes = new Map<string, Promise<Tokens | null>>();

async function requestRefresh(refreshToken: string): Promise<Tokens | null> {
  const res = await fetch(`${env.API_URL}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
  };
  if (!data.access_token || !data.refresh_token) return null;
  return { accessToken: data.access_token, refreshToken: data.refresh_token };
}

function refreshOnce(refreshToken: string): Promise<Tokens | null> {
  const known = refreshes.get(refreshToken);
  if (known) return known;

  const refresh = requestRefresh(refreshToken);
  refreshes.set(refreshToken, refresh);
  const forget = () => refreshes.delete(refreshToken);
  refresh.then(
    (tokens) => (tokens ? setTimeout(forget, REUSE_WINDOW_MS).unref() : forget()),
    forget
  );
  return refresh;
}

export async function withRefresh(
  fetcher: () => Promise<Response>
): Promise<Response> {
  const response = await fetcher();

  if (response.status !== 401) {
    return response;
  }

  const session = await getSession();
  const tokens = await refreshOnce(session.refreshToken);

  if (!tokens) {
    await destroySession();
    return new Response(
      JSON.stringify({
        statusCode: 401,
        error: "UNAUTHORIZED",
        message: "Session expired",
      }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  // Every waiting request writes its own cookie: each has its own response.
  await setSession({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    userId: session.userId,
    email: session.email,
    channelSlug: session.channelSlug,
  });

  return fetcher();
}
