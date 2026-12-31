import "server-only";

import type { ApiErrorEnvelope } from "@/lib/api/contracts";
import { withRefresh } from "@/lib/auth/refresh";
import { getSession } from "@/lib/auth/session";

type UpstreamResult = { data?: unknown; error?: unknown; response: Response };

function errorResponse(statusCode: number, error: string, message: string) {
  return Response.json({ statusCode, error, message } as ApiErrorEnvelope, {
    status: statusCode,
  });
}

/**
 * Calls the API as the logged-in user, renewing the access token when needed,
 * and passes its status and body through.
 */
export async function forward(
  call: (options: { headers: { Authorization: string } }) => Promise<UpstreamResult>
): Promise<Response> {
  const session = await getSession();
  if (!session.isLoggedIn) {
    return errorResponse(401, "UNAUTHORIZED", "Not logged in");
  }

  try {
    return await withRefresh(async () => {
      const { accessToken } = await getSession();
      const { data, error, response } = await call({
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      return Response.json(data ?? error, { status: response.status });
    });
  } catch {
    return errorResponse(502, "API_UNAVAILABLE", "The API did not respond");
  }
}
