import { SERVER_HEADER, SERVER_KINDS, type ServerKind } from "@metamagic/shared";

const SERVER_KEY = "metamagic-server";
let server: string | null = null;
try {
  server = localStorage.getItem(SERVER_KEY);
} catch {
  // rendering on the server, or storage is blocked
}

/** The server this tab works on, once one was picked. Another tab can be on the other one. */
export const pickedServer = () => SERVER_KINDS.find((k) => k === server);

/** Use useSwitchServer() instead, which also clears what was loaded from the other one. */
export function setPickedServer(kind: ServerKind): void {
  server = kind;
  try {
    localStorage.setItem(SERVER_KEY, kind);
  } catch {
    // lasts until the page is reloaded
  }
}

/** fetch() for the API: says which server it's for, and that it comes from MetaMagic. */
export function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const picked = pickedServer();
  return fetch(path, {
    ...init,
    headers: {
      // The API refuses mutations without this (or a JSON/image body): a
      // custom header can't be sent cross-site without a CORS preflight.
      "X-MetaMagic": "1",
      ...(picked && { [SERVER_HEADER]: picked }),
      ...init?.headers,
    },
  });
}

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
    res = await apiFetch(path, {
      ...init,
      signal,
      headers: {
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
