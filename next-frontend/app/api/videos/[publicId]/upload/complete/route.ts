import { forward } from "@/lib/api/forward";
import { upstream } from "@/lib/api/upstream";

type Context = { params: Promise<{ publicId: string }> };

export async function POST(_request: Request, { params }: Context) {
  const path = await params;

  return forward((options) =>
    upstream.POST("/videos/{publicId}/upload/complete", { ...options, params: { path } })
  );
}
