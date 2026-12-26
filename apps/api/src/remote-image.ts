import { PlexError } from "./plex.js";

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
  // MediUX's Cloudflare CDN is happier with a same-site referer.
  Referer: "https://mediux.io/",
};

const MAX_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 45_000;
const RETRIES = 2;

const mediuxImages = new Map<string, string>();
let mediuxPausedUntil = 0;

/**
 * MediUX moved to mediux.io and its old image links stopped working, but saved
 * sets are full of them. The ids carried over; only the API knows the extension
 * the new link needs.
 */
async function mediuxImageUrl(id: string): Promise<string> {
  const known = mediuxImages.get(id);
  if (known) return known;
  const wait = mediuxPausedUntil - Date.now();
  if (wait > 60_000) throw new PlexError("MediUX asked for fewer requests. Try again in a few minutes.", 503);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  const res = await fetchWithRetry(`https://api.mediux.io/assets/${id}`, {});
  if (res.status === 429 || res.status === 503) {
    // MediUX's rules: wait as long as it says, or 10 minutes after a bare 429.
    const seconds = Number(res.headers.get("retry-after")) || (res.status === 429 ? 600 : 30);
    mediuxPausedUntil = Date.now() + seconds * 1000;
  }
  if (res.status === 404 || res.status === 410) {
    throw new PlexError("This image is no longer on MediUX. Pick another set or image.", 404);
  }
  if (!res.ok) throw new PlexError(`MediUX returned ${res.status} when looking up an image.`, 502);
  const { data } = (await res.json()) as { data: { extension: string } };
  const url = `https://img.mediux.io/assets/original/${id}.${data.extension}`;
  mediuxImages.set(id, url);
  return url;
}

/**
 * Convert common artwork *page* URLs into direct image URLs.
 * ThePosterDB: /poster/{id} pages serve HTML, but /api/assets/{id} is the image.
 */
export async function normalizeImageUrl(raw: string): Promise<string> {
  const tpdb = raw.match(/^https?:\/\/(?:www\.)?theposterdb\.com\/poster\/(\d+)/i);
  if (tpdb) return `https://theposterdb.com/api/assets/${tpdb[1]}`;
  const mediux = raw.match(/^https?:\/\/api\.mediux\.pro\/assets\/([0-9a-f-]{36})/i);
  if (mediux) return mediuxImageUrl(mediux[1].toLowerCase());
  return raw;
}

async function fetchWithRetry(
  url: string,
  headers: Record<string, string> = BROWSER_HEADERS,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      return await fetch(url, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      lastError = err;
      // Back off briefly before retrying transient network/timeout failures.
      if (attempt < RETRIES) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  const host = new URL(url).hostname;
  const detail = lastError instanceof Error ? lastError.message : String(lastError);
  throw new PlexError(
    `Could not download the image from ${host} (${detail}). This is a network problem reaching ${host} from the MetaMagic container, not a MetaMagic bug — check the container's internet/DNS.`,
    502,
  );
}

export async function fetchRemoteImage(
  rawUrl: string,
): Promise<{ buffer: Buffer; contentType: string }> {
  const url = await normalizeImageUrl(rawUrl);
  const res = await fetchWithRetry(url);
  if (!res.ok) {
    throw new PlexError(
      `The image host returned ${res.status}. If the site blocks server downloads, save the file and use Upload instead.`,
      502,
    );
  }
  const contentType = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
  if (!contentType.startsWith("image/")) {
    throw new PlexError(
      `That link returned ${contentType || "unknown content"}, not an image. Paste a direct image link (for ThePosterDB, the poster page link works — it's converted automatically).`,
      400,
    );
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) throw new PlexError("The image host returned an empty file.", 502);
  if (buffer.length > MAX_BYTES) throw new PlexError("That image is larger than 25 MB.", 400);
  return { buffer, contentType };
}
