import { CURRENT_VERSION } from "@metamagic/shared/changelog";
import { MediuxBusyError, mediuxFetch, mediuxGet } from "./mediux-api.js";
import { replaceMediuxLink } from "./db.js";
import { PlexError } from "./plex.js";

const HEADERS = {
  "User-Agent": `MetaMagic/${CURRENT_VERSION}`,
  Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
};

const MAX_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 45_000;
const RETRIES = 2;

/** A MediUX image never changes at its id. Undefined for links to anywhere else. */
export const mediuxImageId = (url: string) =>
  url.match(/^https?:\/\/(?:api|img)\.mediux\.(?:pro|io)\/assets\/(?:[^?#]*\/)?([0-9a-f-]{36})/i)?.[1].toLowerCase();

/** MediUX's JPG copy: up to 4K for backgrounds and 1280 × 720 for title cards, mostly a fraction of the size. */
async function fetchJpgCopy(raw: string, maxWaitMs?: number): Promise<Response | undefined> {
  const id = mediuxImageId(raw);
  if (!id) return undefined;
  const config = await mediuxGet<{ images?: { areas?: { assets?: { jpg?: boolean } } } }>("/config", maxWaitMs).catch(
    (err: unknown) => {
      if (err instanceof MediuxBusyError) throw err;
      return undefined;
    },
  );
  if (!config?.images?.areas?.assets?.jpg) return undefined;
  const res = await fetchWithRetry(`https://img.mediux.io/assets/jpg/${id}.jpg`, maxWaitMs);
  return res.ok ? res : undefined; // SVG artwork has no copy
}

/**
 * Convert common artwork *page* URLs into direct image URLs.
 * ThePosterDB: /poster/{id} pages serve HTML, but /api/assets/{id} is the image.
 */
export async function normalizeImageUrl(raw: string, maxWaitMs?: number): Promise<string> {
  const tpdb = raw.match(/^https?:\/\/(?:www\.)?theposterdb\.com\/poster\/(\d+)/i);
  if (tpdb) return `https://theposterdb.com/api/assets/${tpdb[1]}`;
  const mediux = raw.match(/^https?:\/\/api\.mediux\.pro\/assets\/([0-9a-f-]{36})/i);
  if (mediux) {
    // Dead since the move to mediux.io, but saved sets are full of them. The ids
    // carried over; only the API knows the extension the new link needs.
    const id = mediux[1].toLowerCase();
    const asset = await mediuxGet<{ extension: string }>(`/assets/${id}`, maxWaitMs);
    if (!asset) throw new PlexError("This image is no longer on MediUX. Pick another set or image.", 404);
    const url = `https://img.mediux.io/assets/original/${id}.${asset.extension}`;
    replaceMediuxLink(raw, url); // so the lookup happens once, not on every sync
    return url;
  }
  return raw;
}

async function fetchWithRetry(url: string, maxWaitMs?: number): Promise<Response> {
  const isMediux = new URL(url).hostname === "img.mediux.io";
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      if (isMediux) return await mediuxFetch(url, { timeoutMs: FETCH_TIMEOUT_MS, maxWaitMs });
      return await fetch(url, {
        headers: HEADERS,
        redirect: "follow",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof PlexError) throw err; // MediUX asked us to wait
      lastError = err;
      // Back off briefly before retrying transient network/timeout failures.
      if (attempt < RETRIES) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  const host = new URL(url).hostname;
  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new PlexError(
    `Could not download the image from ${host} (${detail}). This is a network problem reaching ${host} from the MetaMagic container. Check the container's internet/DNS.`,
    502,
  );
}

export async function fetchRemoteImage(
  rawUrl: string,
  maxWaitMs?: number,
  /** Take MediUX's smaller JPG copy when there is one. Not for posters: those keep the original. */
  jpgCopy = false,
): Promise<{ buffer: Buffer; contentType: string }> {
  const res =
    (jpgCopy && (await fetchJpgCopy(rawUrl, maxWaitMs))) ||
    (await fetchWithRetry(await normalizeImageUrl(rawUrl, maxWaitMs), maxWaitMs));
  if (!res.ok) {
    throw new PlexError(
      `The image host returned ${res.status}. If the site blocks server downloads, save the file and use Upload instead.`,
      502,
    );
  }
  const contentType = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
  if (!contentType.startsWith("image/")) {
    throw new PlexError(
      `That link returned ${contentType || "unknown content"}, not an image. Paste a direct image link (for ThePosterDB, the poster page link works too).`,
      400,
    );
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Counted while it comes in: a host could keep sending until the memory is full.
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new PlexError("That image is larger than 25 MB.", 400);
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  if (buffer.length === 0) throw new PlexError("The image host returned an empty file.", 502);
  return { buffer, contentType };
}
