import type { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function json(status: number, body: unknown): HttpResponseInit {
  return { status, jsonBody: body };
}

type Handler = (req: HttpRequest, ctx: InvocationContext) => Promise<HttpResponseInit>;

/** Wraps a handler so HttpErrors become JSON responses and anything else is a logged 500. */
export function handle(fn: Handler): Handler {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) {
        return json(err.status, { error: err.message });
      }
      ctx.error("Unhandled error", err);
      return json(500, { error: "Internal server error" });
    }
  };
}

export async function readJson(req: HttpRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "Body must be valid JSON");
  }
}
