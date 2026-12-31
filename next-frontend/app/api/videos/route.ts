import type { CreateVideoDto } from "@/lib/api/contracts";
import { forward } from "@/lib/api/forward";
import { upstream } from "@/lib/api/upstream";

function numberParam(params: URLSearchParams, name: string) {
  const value = params.get(name);
  return value === null ? undefined : Number(value);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = {
    page: numberParam(searchParams, "page"),
    limit: numberParam(searchParams, "limit"),
  };

  return forward((options) =>
    upstream.GET("/videos", { ...options, params: { query } })
  );
}

export async function POST(request: Request) {
  const body = (await request.json()) as CreateVideoDto;

  return forward((options) => upstream.POST("/videos", { ...options, body }));
}
