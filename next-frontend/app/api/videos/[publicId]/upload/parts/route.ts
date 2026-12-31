import type { SignUploadPartsDto } from "@/lib/api/contracts";
import { forward } from "@/lib/api/forward";
import { upstream } from "@/lib/api/upstream";

type Context = { params: Promise<{ publicId: string }> };

export async function POST(request: Request, { params }: Context) {
  const path = await params;
  const body = (await request.json()) as SignUploadPartsDto;

  return forward((options) =>
    upstream.POST("/videos/{publicId}/upload/parts", {
      ...options,
      params: { path },
      body,
    })
  );
}
