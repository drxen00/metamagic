export class ApiRequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** GETs get a timeout so a hung/unreachable API surfaces an error instead of
 *  spinning forever (blank drawers, stuck skeletons). Mutations are left
 *  untimed since they may legitimately be long-running. */
const DEFAULT_TIMEOUT_MS = 30_000;

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const signal =
    init?.signal ?? (method === "GET" ? AbortSignal.timeout(DEFAULT_TIMEOUT_MS) : undefined);

  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      signal,
      headers: {
        // The API refuses mutations without this (or a JSON/image body): a
        // custom header can't be sent cross-site without a CORS preflight.
        "X-MetaMagic": "1",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === "TimeoutError";
    throw new ApiRequestError(
      timedOut
        ? "The server didn’t respond. It may be restarting, so try again in a moment."
        : "Couldn't reach the MetaMagic server.",
      0,
    );
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      if (body.error) message = body.error;
      code = body.code;
    } catch {
      // non-JSON error body
    }
    // Only MetaMagic's own "no session" 401 means signed out. Any other 401
    // (an upstream service rejecting a key) must not bounce the user to /login.
    if (
      res.status === 401 &&
      code === "unauthenticated" &&
      typeof window !== "undefined" &&
      window.location.pathname !== "/login"
    ) {
      window.location.href = "/login";
    }
    throw new ApiRequestError(message, res.status);
  }
  return (await res.json()) as T;
}
