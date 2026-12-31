import { forward } from "@/lib/api/forward";
import { upstream } from "@/lib/api/upstream";

type Context = { params: Promise<{ publicId: string }> };

export async function GET(_request: Request, { params }: Context) {
  const path = await params;

  return forward((options) =>
    upstream.GET("/videos/{publicId}/upload", { ...options, params: { path } })
  );
}
