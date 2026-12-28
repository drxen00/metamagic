import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { OverlayOptions } from "sharp";
import type { FastifyBaseLogger } from "fastify";
import type { Badge, BadgeBox, BadgePosition, MediaItem, OverlayPreset, ServerKind } from "@metamagic/shared";
import { recordActivity } from "./activity.js";
import {
  BADGE_DEFS,
  badgeArt,
  badgeContent,
  joinContent,
  marqueeArt,
  pickRating,
  runtimeText,
  type BadgeArt,
  type BadgeContent,
} from "./badge-art.js";
import { CONFIG_DIR } from "./env.js";
import { mapLimit } from "./map-limit.js";
import { PlexError } from "./plex.js";
import type { MediaServer } from "./media-server.js";
import {
  currentServer,
  deleteOriginalArtwork,
  deleteOverlayState,
  forgetPlainPosters,
  getAppSetting,
  getOriginalArtwork,
  getOverlayPreset,
  getOverlayState,
  listMissingBadges,
  listOverlayPresets,
  recordOriginalArtwork,
  saveOverlayState,
  serverOf,
  setAppSetting,
} from "./db.js";
import { mdblistConfigured, mdblistRatings } from "./lists.js";
import type { ProgressReporter } from "./mediux.js";
import { escapeXml } from "./svg-text.js";
import {
  fetchProviderLogo,
  rawWatchProviders,
  tmdbConfigured,
  tmdbWatchProviders,
  watchRegion,
  type WatchProvider,
} from "./tmdb.js";

const ORIGINALS_DIR = path.join(CONFIG_DIR, "originals");
fs.mkdirSync(ORIGINALS_DIR, { recursive: true });

/** Posters are normalised to this width before compositing. */
const POSTER_WIDTH = 1000;
const POSTER_HEIGHT = 1500;
const POSTER = { width: POSTER_WIDTH, height: POSTER_HEIGHT };
/** How far badges stay from the edge, and from each other. */
const EDGE = 34;
const GAP = 16;

// ---------- Scores Jellyfin doesn't have ----------

const fromMdblist = (badge: Badge) =>
  badge.type === "rating" && (badge.value === "imdb" || badge.value === "rt-audience");

/** Jellyfin only knows TMDb's score and the critics'. With a key, MDBList has the others. */
export async function addMissingScores(
  client: MediaServer,
  preset: Pick<OverlayPreset, "badges">,
  items: MediaItem[],
): Promise<void> {
  if (client.kind !== "jellyfin" || !mdblistConfigured() || !preset.badges.some(fromMdblist)) return;
  const found = await mdblistRatings(items);
  for (const item of items) item.ratings = [...(item.ratings ?? []), ...(found.get(item.ratingKey) ?? [])];
}

// ---------- Badge label derivation ----------

function resolutionLabel(item: MediaItem): string | undefined {
  const r = item.videoResolution?.toLowerCase();
  if (!r) return undefined;
  if (r === "4k" || r === "2160") return "4K";
  if (r === "1080") return "1080p";
  if (r === "720") return "720p";
  if (r === "480" || r === "sd") return "SD";
  return r.toUpperCase();
}

function audioLabel(item: MediaItem): string | undefined {
  const c = item.audioCodec?.toLowerCase();
  if (!c) return undefined;
  const map: Record<string, string> = {
    truehd: "TrueHD",
    eac3: "DD+",
    ac3: "DD",
    dca: "DTS",
    "dca-ma": "DTS-HD",
    dts: "DTS",
    flac: "FLAC",
    aac: "AAC",
    opus: "Opus",
    mp3: "MP3",
  };
  const base = map[c] ?? c.toUpperCase();
  return item.audioChannels && item.audioChannels >= 8 ? `${base} 7.1` : base;
}

function ratingLabel(item: MediaItem, badge: Badge): string | undefined {
  const score = pickRating(item, badge.value)?.value;
  return score ? `★ ${score.toFixed(1)}` : undefined;
}

function newLabel(item: MediaItem, badge: Badge): string | undefined {
  const days = Number(badge.value ?? "30") || 30;
  if (!item.addedAt) return undefined;
  const ageDays = (Date.now() / 1000 - item.addedAt) / 86400;
  return ageDays <= days ? "NEW" : undefined;
}

// ---------- Streaming service (auto-detected per title) ----------

/** Per-item data resolved ahead of rendering (anything needing network I/O). */
export interface OverlayContext {
  /** The title's streaming service and its real colored logo, if it's on one. */
  streaming?: { name: string; logoPath: string; image: Buffer };
}

/**
 * Resolve a title's streaming service via TMDb watch-providers (subscription
 * services, in TMDb's display-priority order — the first is the badge). In
 * preview mode a title on no service falls back to the region's top service so
 * the badge stays visible and draggable; real applies just skip that title.
 */
async function resolveStreaming(
  item: MediaItem,
  preview: boolean,
): Promise<OverlayContext["streaming"]> {
  if (!tmdbConfigured()) return undefined;
  const region = watchRegion();
  let provider: WatchProvider | undefined;
  if (item.tmdbId && (item.type === "movie" || item.type === "show")) {
    const mediaType = item.type === "show" ? "tv" : "movie";
    const providers = await tmdbWatchProviders(item.tmdbId, mediaType, region).catch(() => []);
    provider = providers.find((p) => p.logoPath);
  }
  if (!provider && preview) {
    provider = (await rawWatchProviders(region).catch(() => []))[0];
  }
  if (!provider?.logoPath) return undefined;
  const image = await fetchProviderLogo(provider.logoPath).catch(() => undefined);
  return image ? { name: provider.name, logoPath: provider.logoPath, image } : undefined;
}

/** Resolve what a preset needs for this item before compositing. */
export async function overlayContext(
  preset: OverlayPreset,
  item: MediaItem,
  preview = false,
): Promise<OverlayContext> {
  if (!preset.badges.some((b) => b.type === "streaming")) return {};
  return { streaming: await resolveStreaming(item, preview) };
}

/** The text a badge shows for this item, or undefined when it doesn't apply. */
export function badgeLabel(
  badge: Badge,
  item: MediaItem,
  ctx: OverlayContext = {},
): string | undefined {
  switch (badge.type) {
    case "resolution":
      return resolutionLabel(item);
    case "hdr":
      return item.hdr === "dv" ? "DOLBY VISION" : item.hdr ? "HDR" : undefined;
    case "audio":
      return audioLabel(item);
    case "rating":
      return ratingLabel(item, badge);
    case "new":
      return newLabel(item, badge);
    case "text":
      return badge.value?.trim() || undefined;
    case "streaming":
      return ctx.streaming?.name;
    case "edition":
      return item.edition?.trim().toUpperCase() || undefined;
    case "ageRating":
      return item.contentRating?.replace(/^[a-z]{2}\//i, "").trim() || undefined;
    case "network":
      return item.type === "show" ? item.studio : undefined;
    case "runtime":
      return runtimeText(item)?.toUpperCase();
  }
}

/** What the design preview shows for a badge the title has nothing for. */
const SAMPLE: MediaItem = {
  ratingKey: "",
  title: "",
  type: "show",
  videoResolution: "4k",
  hdr: "dv",
  audioCodec: "truehd",
  audioFormat: "atmos",
  audienceRating: 8.4,
  ratings: [
    { image: "imdb://image.rating", value: 8.4 },
    { image: "rottentomatoes://image.rating.ripe", value: 9.1 },
    { image: "rottentomatoes://image.rating.upright", value: 8.8 },
    { image: "themoviedb://image.rating", value: 8.2 },
  ],
  edition: "IMAX",
  contentRating: "PG-13",
  studio: "HBO",
  duration: 155 * 60_000,
};

/**
 * A representative label for the design preview, used only when the item doesn't
 * supply a real value. This keeps a freshly-added badge visible and draggable in
 * the live preview even on items that lack that attribute (e.g. a resolution
 * badge on a TV show, which has no video stream at the series level). Real
 * applies never use this — they skip items the badge doesn't actually match.
 */
function sampleLabel(badge: Badge): string {
  switch (badge.type) {
    case "resolution":
      return "4K";
    case "hdr":
      return "HDR";
    case "audio":
      return "TrueHD 7.1";
    case "rating":
      return "★ 8.4";
    case "new":
      return "NEW";
    case "text":
      return badge.value?.trim() || "TEXT";
    case "streaming":
      // Only reached when no logo could be resolved (e.g. no TMDb key).
      return "STREAMING";
    default:
      return badgeLabel(badge, SAMPLE) ?? "";
  }
}

/** Real label, or (in preview mode) a sample so the badge is still shown. */
function labelFor(
  badge: Badge,
  item: MediaItem,
  preview: boolean,
  ctx: OverlayContext,
): string | undefined {
  return badgeLabel(badge, item, ctx) ?? (preview ? sampleLabel(badge) : undefined);
}

// ---------- SVG badge rendering ----------

interface RenderedBadge {
  /** Ready-to-composite SVG for text badges. */
  svg?: Buffer;
  /** Raw logo image for logo badges — rounded and sized at composite time. */
  logo?: Buffer;
  width: number;
  height: number;
}

/**
 * A streaming-service badge: the service's real logo as a rounded square tile,
 * sized like the text badges (≈1.6× their height so the mark stays legible).
 * The tile *is* the logo — no pill or text around it, so it always fits its box.
 */
function renderLogoBadge(badge: Badge, logo: Buffer): RenderedBadge {
  const size = Math.round(128 * (badge.scale ?? 1));
  return { logo, width: size, height: size };
}

/** Crop a logo to a size×size rounded square (PNG with transparent corners). */
async function logoTile(logo: Buffer, size: number): Promise<Buffer> {
  const radius = Math.round(size * 0.22);
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`,
  );
  return sharp(logo)
    .resize(size, size, { fit: "cover" })
    .ensureAlpha()
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

function renderBadge(badge: Badge, label: string): RenderedBadge {
  const scale = badge.scale ?? 1;
  const fontSize = Math.round(46 * scale);
  const padX = Math.round(28 * scale);
  const height = Math.round(fontSize + 34 * scale);
  // DejaVu Sans renders ~0.62em per char at this weight; pad generously so the
  // pill never clips (fontconfig metrics vary between hosts).
  const width = Math.round(label.length * fontSize * 0.64 + padX * 2);
  const radius = Math.round(height / 5);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="${radius}" ry="${radius}"
        fill="${badge.color ?? "#111827"}" fill-opacity="0.88"/>
  <text x="50%" y="50%" dy="0.35em" text-anchor="middle"
        font-family="DejaVu Sans, Helvetica, Arial, sans-serif"
        font-size="${fontSize}" font-weight="bold" fill="#ffffff"
        letter-spacing="${1.5 * scale}">${escapeXml(label)}</text>
</svg>`;

  return { svg: Buffer.from(svg), width, height };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** Free placement from normalised (0–1) top-left coords, kept on the poster. */
function freePlacement(
  x: number,
  y: number,
  badgeWidth: number,
  badgeHeight: number,
): { left: number; top: number } {
  const left = clamp(Math.round(x * POSTER_WIDTH), 0, Math.max(0, POSTER_WIDTH - badgeWidth));
  const top = clamp(Math.round(y * POSTER_HEIGHT), 0, Math.max(0, POSTER_HEIGHT - badgeHeight));
  return { left, top };
}

/** A badge ready to place: how big it is, and how to draw it. */
interface SizedBadge {
  /** Index into preset.badges — lets the UI map a dragged box back to its badge. */
  index: number;
  /** A second badge drawn on this one's plate. */
  joined?: number;
  label: string;
  width: number;
  height: number;
  classic?: RenderedBadge;
  drawn?: { art: BadgeArt; scale: number };
}

type PlacedBadge = SizedBadge & { left: number; top: number };

/** Each badge that applies, with what it shows. For every style but classic. */
async function badgeContents(
  preset: OverlayPreset,
  item: MediaItem,
  preview: boolean,
  ctx: OverlayContext,
): Promise<{ index: number; badge: Badge; label: string; content: BadgeContent }[]> {
  const service = ctx.streaming && {
    name: ctx.streaming.name,
    tile: await logoTile(ctx.streaming.image, 120),
  };
  return preset.badges.flatMap((badge, index) => {
    const label = labelFor(badge, item, preview, ctx);
    const content =
      badgeContent(badge, item, label, service) ??
      (preview ? badgeContent(badge, SAMPLE, label, service) : undefined);
    return content ? [{ index, badge, label: label ?? "", content }] : [];
  });
}

const sameSpot = (a: Badge, b: Badge) => a.position === b.position && a.x === b.x && a.y === b.y;

async function sizeBadges(
  preset: OverlayPreset,
  item: MediaItem,
  preview: boolean,
  ctx: OverlayContext,
): Promise<SizedBadge[]> {
  const { style } = preset;
  if (style === "classic") {
    return preset.badges.flatMap((badge, index) => {
      const label = labelFor(badge, item, preview, ctx);
      if (!label) return [];
      const classic =
        badge.type === "streaming" && ctx.streaming
          ? renderLogoBadge(badge, ctx.streaming.image)
          : renderBadge(badge, label);
      return [{ index, label, width: classic.width, height: classic.height, classic }];
    });
  }
  const contents = await badgeContents(preset, item, preview, ctx);
  // HDR in the same place as the resolution goes on its plate: "4K | HDR".
  const quality = contents.find((c) => c.badge.type === "resolution");
  const hdr = quality && contents.find((c) => c.badge.type === "hdr" && sameSpot(c.badge, quality.badge));
  return Promise.all(
    contents
      .filter((c) => c !== hdr)
      .map(async ({ index, badge, label, content }) => {
        const joins = hdr && index === quality.index;
        const art = await badgeArt(
          style === "marquee" ? "glass" : style,
          joins ? joinContent(content, hdr.content) : content,
        );
        const scale = Math.min(badge.scale, (POSTER_WIDTH - EDGE * 2) / art.width);
        return {
          index,
          joined: joins ? hdr.index : undefined,
          label: joins ? `${label} ${hdr.label}` : label,
          width: Math.round(art.width * scale),
          height: Math.round(art.height * scale),
          drawn: { art, scale },
        };
      }),
  );
}

/** Resolve every applicable badge to a concrete pixel box on the 1000×1500 canvas. */
async function placeBadges(
  preset: OverlayPreset,
  item: MediaItem,
  preview: boolean,
  ctx: OverlayContext,
): Promise<PlacedBadge[]> {
  const placed: PlacedBadge[] = [];
  const perPosition = new Map<BadgePosition, SizedBadge[]>();
  for (const sized of await sizeBadges(preset, item, preview, ctx)) {
    const badge = preset.badges[sized.index];
    // A dragged badge carries free (x, y) coords that override the preset corner.
    if (typeof badge.x === "number" && typeof badge.y === "number") {
      placed.push({ ...sized, ...freePlacement(badge.x, badge.y, sized.width, sized.height) });
    } else {
      const position = badge.position ?? "bottom-right";
      perPosition.set(position, [...(perPosition.get(position) ?? []), sized]);
    }
  }
  for (const [position, sharing] of perPosition) {
    // In the middle, drawn badges sit side by side. Everywhere else they stack.
    const sideBySide = position.endsWith("center") && preset.style !== "classic";
    let edge = EDGE;
    for (const line of sideBySide ? lines(sharing) : sharing.map((s) => [s])) {
      const height = Math.max(...line.map((s) => s.height));
      const width = line.reduce((sum, s) => sum + s.width + GAP, -GAP);
      let left = position.endsWith("left")
        ? EDGE
        : position.endsWith("right")
          ? POSTER_WIDTH - EDGE - width
          : Math.round((POSTER_WIDTH - width) / 2);
      for (const s of line) {
        const inLine = edge + Math.round((height - s.height) / 2);
        const top = position.startsWith("top") ? inLine : POSTER_HEIGHT - inLine - s.height;
        placed.push({ ...s, left: Math.max(0, left), top: clamp(top, 0, POSTER_HEIGHT - s.height) });
        left += s.width + GAP;
      }
      edge += height + GAP;
    }
  }
  return placed;
}

/** Break badges into lines that fit the poster's width. */
function lines(badges: SizedBadge[]): SizedBadge[][] {
  const result: SizedBadge[][] = [];
  let room = 0;
  for (const badge of badges) {
    if (!result.length || badge.width > room) {
      result.push([]);
      room = POSTER_WIDTH - EDGE * 2;
    }
    result[result.length - 1].push(badge);
    room -= badge.width + GAP;
  }
  return result;
}

const svgImage = (width: number, height: number, inside: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${inside}</svg>`,
  );

/** One badge by itself, to show while it's dragged. */
async function badgeImage({ classic, drawn, width, height }: SizedBadge): Promise<string> {
  const png = drawn
    ? await sharp(svgImage(width, height, `${BADGE_DEFS}<g transform="scale(${drawn.scale})">${drawn.art.body}</g>`))
        .png()
        .toBuffer()
    : classic!.logo
      ? await logoTile(classic!.logo, width)
      : await sharp(classic!.svg).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Where the badges land, for dragging them. In a marquee that changes their order. */
export async function badgeLayout(
  preset: OverlayPreset,
  item: MediaItem,
  preview = false,
): Promise<BadgeBox[]> {
  const ctx = await overlayContext(preset, item, preview);
  if (preset.style === "marquee") {
    const contents = await badgeContents(preset, item, preview, ctx);
    const { slots } = await marqueeArt(contents.map((c) => c.content), preset.bar, POSTER);
    return Promise.all(
      slots.map(async ({ x, y, width, height, body }, i) => {
        const png = await sharp(svgImage(Math.round(width), Math.round(height), BADGE_DEFS + body)).png().toBuffer();
        return {
          index: contents[i].index,
          label: contents[i].label,
          imageUrl: `data:image/png;base64,${png.toString("base64")}`,
          x: x / POSTER_WIDTH,
          y: y / POSTER_HEIGHT,
          w: width / POSTER_WIDTH,
          h: height / POSTER_HEIGHT,
        };
      }),
    );
  }
  return Promise.all(
    (await placeBadges(preset, item, preview, ctx)).map(async (p) => ({
      index: p.index,
      joined: p.joined,
      label: p.label,
      imageUrl: await badgeImage(p),
      x: p.left / POSTER_WIDTH,
      y: p.top / POSTER_HEIGHT,
      w: p.width / POSTER_WIDTH,
      h: p.height / POSTER_HEIGHT,
    })),
  );
}

/** Drawn badges on a poster, with a blurred copy of it behind the see-through ones. */
async function drawnLayers(
  poster: Buffer,
  arts: { art: BadgeArt; left: number; top: number; scale: number }[],
): Promise<OverlayOptions[]> {
  const put = (part: "plate" | "body") =>
    arts
      .map((a) => `<g transform="translate(${a.left} ${a.top}) scale(${a.scale})">${a.art[part]}</g>`)
      .join("");
  const layers: OverlayOptions[] = [];
  if (arts.some((a) => a.art.plate)) {
    // Blurred small and enlarged again: looks the same and is many times faster.
    const small = await sharp(poster).resize(POSTER_WIDTH / 4).blur(6).toBuffer();
    const frosted = await sharp(small)
      .resize(POSTER_WIDTH, POSTER_HEIGHT)
      .modulate({ saturation: 1.35, brightness: 0.92 })
      .ensureAlpha()
      .composite([{ input: svgImage(POSTER_WIDTH, POSTER_HEIGHT, put("plate")), blend: "dest-in" }])
      .png({ compressionLevel: 1 })
      .toBuffer();
    layers.push({ input: frosted });
  }
  layers.push({ input: svgImage(POSTER_WIDTH, POSTER_HEIGHT, BADGE_DEFS + put("body")) });
  return layers;
}

/**
 * Composite a preset's badges onto poster bytes. No Plex or disk access; pass a
 * pre-resolved `ctx` to skip the TMDb lookup (it's resolved here otherwise).
 */
export async function compositePoster(
  original: Buffer,
  preset: OverlayPreset,
  item: MediaItem,
  preview = false,
  ctx?: OverlayContext,
): Promise<Buffer> {
  const resolved = ctx ?? (await overlayContext(preset, item, preview));
  const poster = await sharp(original)
    .resize(POSTER_WIDTH, POSTER_HEIGHT, { fit: "cover" })
    .png({ compressionLevel: 1 })
    .toBuffer();
  let layers: OverlayOptions[];
  if (preset.style === "marquee") {
    const contents = await badgeContents(preset, item, preview, resolved);
    const art = await marqueeArt(contents.map((c) => c.content), preset.bar, POSTER);
    // The editor puts the badges on itself, from badgeLayout, so they can move while they're dragged.
    if (preview) art.body = art.empty;
    layers = contents.length ? await drawnLayers(poster, [{ art, left: 0, top: 0, scale: 1 }]) : [];
  } else {
    const placed = await placeBadges(preset, item, preview, resolved);
    layers =
      preset.style === "classic"
        ? await Promise.all(
            placed.map(async ({ classic, left, top }) => ({
              input: classic!.logo ? await logoTile(classic!.logo, classic!.width) : classic!.svg,
              left,
              top,
            })),
          )
        : await drawnLayers(
            poster,
            placed.map(({ drawn, left, top }) => ({ ...drawn!, left, top })),
          );
  }
  return sharp(poster).composite(layers).jpeg({ quality: 92 }).toBuffer();
}

// ---------- Original artwork safety net ----------

function originalPath(ratingKey: string): string {
  return path.join(ORIGINALS_DIR, `${ratingKey}.bin`);
}

/**
 * The untouched poster for an item. On first use the current Plex poster is
 * saved to /config/originals; afterwards the saved copy is returned — so
 * re-applying overlays never stacks badges on top of badges.
 */
export async function loadOriginalPoster(
  client: MediaServer,
  item: MediaItem,
  persist = true,
): Promise<{ buffer: Buffer; contentType: string }> {
  await dropIfReplaced(client, item);
  const saved = getOriginalArtwork(item.ratingKey);
  if (saved) {
    const file = path.join(ORIGINALS_DIR, saved.fileName);
    if (fs.existsSync(file)) {
      return { buffer: fs.readFileSync(file), contentType: saved.contentType };
    }
    // Its file is gone (config wiped). Go back to the original in Plex first, or the
    // poster with badges would be saved as one.
    if (persist && saved.posterKey) {
      await client.setArtwork(item.ratingKey, "poster", saved.posterKey);
      item = await client.item(item.ratingKey);
    }
    if (persist) deleteOriginalArtwork(item.ratingKey);
  }

  if (!item.thumb) throw new PlexError(`${item.title} has no poster to overlay.`, 400);
  const url = client.imageUrl(item.thumb, POSTER_WIDTH, POSTER_HEIGHT);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new PlexError(`Could not reach your media server to download the poster for ${item.title}.`, 502);
  }
  if (!res.ok) throw new PlexError(`Your media server returned ${res.status} for ${item.title}'s poster.`, 502);
  const buffer = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get("content-type")?.split(";")[0] ?? "image/jpeg";

  // Only persist as the restorable "original" during a real apply — previewing
  // must not create backups (it would inflate the restore count).
  if (persist) {
    const posterKey = await client.selectedPoster(item.ratingKey).catch(() => undefined);
    const fileName = `${item.ratingKey}.bin`;
    fs.writeFileSync(originalPath(item.ratingKey), buffer);
    recordOriginalArtwork(item.ratingKey, fileName, contentType, posterKey);
  }
  return { buffer, contentType };
}

/** Forget an item's saved original and what was drawn on it. */
function dropOriginal(ratingKey: string): void {
  deleteOverlayState(ratingKey);
  const saved = getOriginalArtwork(ratingKey);
  if (!saved) return;
  fs.rmSync(path.join(ORIGINALS_DIR, saved.fileName), { force: true });
  deleteOriginalArtwork(ratingKey);
}

/** Forget the saved original, but not that the title had badges: they belong on its new poster too. */
function outdateOriginal(ratingKey: string): void {
  const state = getOverlayState(ratingKey);
  dropOriginal(ratingKey);
  if (state) saveOverlayState(ratingKey, { hash: state.hash, presetId: state.presetId });
}

/**
 * Forget the saved original when somebody picked another poster in Plex since:
 * reusing it would bring the old poster back. Plex also gives a poster a new
 * address on every metadata refresh, so a new address alone doesn't settle it.
 */
async function dropIfReplaced(client: MediaServer, item: MediaItem): Promise<void> {
  const state = getOverlayState(item.ratingKey);
  if (!state?.thumb || state.thumb === item.thumb) return;
  if (state.poster && (await client.selectedPoster(item.ratingKey)) === state.poster) {
    saveOverlayState(item.ratingKey, { ...state, thumb: item.thumb });
  } else {
    outdateOriginal(item.ratingKey);
  }
}

/**
 * Every poster MetaMagic sets goes through here. The saved original is no longer
 * what the title shows, and badges the title had go on the new poster right away,
 * so it doesn't matter which came first.
 */
export async function replacePoster(
  client: MediaServer,
  ratingKey: string,
  change: () => Promise<void>,
): Promise<void> {
  await takeTurns(ratingKey, async () => {
    await change();
    // The poster with our badges was picked again: nothing was replaced.
    // shortcut: only knows the newest one, keep the keys of older ones if people pick those in Plex.
    const drawn = getOverlayState(ratingKey)?.poster;
    if (drawn && (await client.selectedPoster(ratingKey)) === drawn) return;
    outdateOriginal(ratingKey);
  });
  if (!getOverlayState(ratingKey) || getOverlayState(ratingKey)?.thumb) return;
  // The poster itself is set. If this fails, the hourly look puts the badges on.
  await redrawBadges(client, [ratingKey]).catch(() => undefined);
}

/** Put badges back on titles whose poster was replaced. */
async function redrawBadges(client: MediaServer, ratingKeys: string[]): Promise<void> {
  const groups = new Map<number, { preset: OverlayPreset; items: MediaItem[] }>();
  for (const item of await client.items(ratingKeys)) {
    if (!item.thumb) continue;
    const preset = await drawnWith(item);
    if (!preset) {
      dropOriginal(item.ratingKey);
      continue;
    }
    if (!groups.has(preset.id)) groups.set(preset.id, { preset, items: [] });
    groups.get(preset.id)!.items.push(item);
  }
  for (const { preset, items } of groups.values()) await overlayItems(client, preset, items);
}

/** The preset a title's badges came from, unless it was deleted. */
async function drawnWith(item: MediaItem): Promise<OverlayPreset | undefined> {
  const state = getOverlayState(item.ratingKey);
  if (!state) return undefined;
  if (state.presetId) return getOverlayPreset(state.presetId) ?? undefined;
  // Drawn before 1.1.1, when that wasn't written down. The fingerprint tells.
  for (const preset of listOverlayPresets()) {
    if (overlayHash(preset, item, await overlayContext(preset, item)) === state.hash) return preset;
  }
  return undefined;
}

/** Restore the stored original poster and forget the backup. */
export async function restoreOriginal(client: MediaServer, ratingKey: string): Promise<boolean> {
  const saved = getOriginalArtwork(ratingKey);
  if (!saved) return false;
  // Pick the very same poster again. Plex may no longer have it, and doesn't
  // always say so, hence the second look before falling back to our copy.
  let back = false;
  if (saved.posterKey) {
    try {
      await client.setArtwork(ratingKey, "poster", saved.posterKey);
      back = (await client.selectedPoster(ratingKey)) === saved.posterKey;
    } catch (err) {
      if (err instanceof PlexError && err.status === undefined) throw err; // Plex is unreachable
    }
  }
  const file = path.join(ORIGINALS_DIR, saved.fileName);
  if (!back && fs.existsSync(file)) {
    await client.uploadArtwork(ratingKey, "poster", fs.readFileSync(file), saved.contentType);
    back = true;
  }
  dropOriginal(ratingKey);
  return back;
}

// ---------- Apply ----------

/**
 * What an item's poster shows: the design, and each badge's text for this title.
 * Built from what a library listing has, so checking a whole library is cheap.
 */
function overlayHash(preset: OverlayPreset, item: MediaItem, ctx: OverlayContext): string {
  const labels = preset.badges.map((b) => {
    if (!needsDetails(preset, b)) return badgeLabel(b, item, ctx) ?? "";
    // Listings leave these out. HDR and Atmos only change along with the file.
    if (b.type === "hdr") return [item.mediaId, item.videoResolution];
    if (b.type === "audio") return [item.mediaId, item.audioCodec];
    // shortcut: a score is only redrawn once one of Plex's two main scores moves too,
    // read every title's details each hour if that turns out too slow for people.
    const scores = [item.rating, item.audienceRating, item.mediaId];
    return serverOf(item.ratingKey) === "jellyfin" && fromMdblist(b) ? [...scores, mdblistConfigured()] : scores;
  });
  // Classic presets are hashed as before there were styles, so they aren't all redrawn.
  const { style, bar, badges } = preset;
  const design = style === "classic" ? [badges] : style === "marquee" ? [style, bar, badges] : [style, badges];
  return createHash("sha1").update(JSON.stringify([...design, labels])).digest("hex");
}

/** Whether a badge shows something only the per-item metadata call has. */
function needsDetails(preset: OverlayPreset, badge: Badge): boolean {
  return (
    badge.type === "hdr" ||
    (badge.type === "rating" && !!badge.value) ||
    (badge.type === "audio" && preset.style !== "classic")
  );
}

async function drawOverlay(
  client: MediaServer,
  preset: OverlayPreset,
  item: MediaItem,
  hash: string,
  ctx: OverlayContext,
): Promise<"applied" | "current" | "skipped"> {
  const key = item.ratingKey;
  await dropIfReplaced(client, item);
  const state = getOverlayState(key);
  if (state?.thumb && state.hash === hash) return "current";

  const hadOriginal = !!getOriginalArtwork(key);
  if (!preset.badges.some((b) => badgeLabel(b, item, ctx))) {
    // Nothing applies (any more, e.g. "NEW" ran out): back to the plain poster.
    const restored = await restoreOriginal(client, key);
    const thumb = restored ? (await client.item(key)).thumb : item.thumb;
    saveOverlayState(key, { hash, thumb, presetId: preset.id });
    return restored ? "applied" : "skipped";
  }

  const { buffer } = await loadOriginalPoster(client, item);
  try {
    const composed = await compositePoster(buffer, preset, item, false, ctx);
    await client.uploadArtwork(key, "poster", composed, "image/jpeg");
  } catch (err) {
    // The poster in Plex didn't change, so there is nothing to restore later.
    if (!hadOriginal) outdateOriginal(key);
    throw err;
  }
  if (item.librarySectionId) {
    await client.lockArtwork(item.librarySectionId, item.type, key, "poster");
  }
  const [{ thumb }, poster] = await Promise.all([client.item(key), client.selectedPoster(key)]);
  saveOverlayState(key, { hash, thumb, poster, presetId: preset.id });
  return "applied";
}

/**
 * Whole runs take turns ("run"), and so does everything that changes one title's
 * poster (its key): two at once could save an overlaid poster as an original, or
 * put badges on the poster somebody just replaced.
 */
const turns = new Map<string, Promise<unknown>>();
function takeTurns<T>(key: string, work: () => Promise<T>): Promise<T> {
  const run = (turns.get(key) ?? Promise.resolve()).then(work);
  const done = run
    .catch(() => undefined)
    .then(() => {
      if (turns.get(key) === done) turns.delete(key);
    });
  turns.set(key, done);
  return run;
}

/** Plex is still matching a title that just arrived, and may swap its first poster. */
function settling(item: MediaItem): boolean {
  const age = Date.now() / 1000 - (item.addedAt ?? 0);
  if (age < 0) return false; // some tools date titles ahead
  return age < 5 * 60 || (age < 60 * 60 && (!item.thumb || (!item.tmdbId && !item.tvdbId)));
}

export interface OverlayRun {
  applied: number;
  /** Already showed the right badges. */
  current: number;
  skipped: number;
  failed: number;
  titles: string[];
}

/**
 * Overlay a whole library, or just some items. Titles that already show the
 * right badges are left alone. `automatic` runs also leave out titles that
 * arrived a moment ago, and come back for them.
 */
export function applyOverlays(
  client: MediaServer,
  preset: OverlayPreset,
  sectionId: string,
  ratingKeys: string[] | undefined,
  report?: ProgressReporter<{ ratingKey: string; title: string }>,
  automatic = false,
): Promise<OverlayRun> {
  report?.setCurrent("Waiting for another overlay run to finish…");
  return takeTurns("run", async () => {
    report?.setCurrent("Reading the library…");
    const items = ratingKeys ? await client.items(ratingKeys) : await client.allItems(sectionId);
    return overlayItems(client, preset, items, report, automatic);
  });
}

async function overlayItems(
  client: MediaServer,
  preset: OverlayPreset,
  items: MediaItem[],
  report?: ProgressReporter<{ ratingKey: string; title: string }>,
  automatic = false,
): Promise<OverlayRun> {
  const run: OverlayRun = { applied: 0, current: 0, skipped: 0, failed: 0, titles: [] };

  const due: { item: MediaItem; hash: string; ctx: OverlayContext }[] = [];
  await mapLimit(items, 8, async (item) => {
    if (automatic && settling(item)) {
      lookAgain.add(client.kind);
      return;
    }
    if (automatic && !item.thumb) return;
    const ctx = await overlayContext(preset, item);
    const hash = overlayHash(preset, item, ctx);
    const state = getOverlayState(item.ratingKey);
    if (state?.hash === hash && state.thumb === item.thumb) {
      if (state.presetId !== preset.id) saveOverlayState(item.ratingKey, { ...state, presetId: preset.id });
      run.current++;
    } else due.push({ item, hash, ctx });
  });

  if (preset.badges.some((b) => needsDetails(preset, b))) {
    const full = await client.items(due.map((d) => d.item.ratingKey));
    const details = new Map(full.map((i) => [i.ratingKey, i]));
    for (const { item } of due) {
      const { hdr, audioFormat, ratings } = details.get(item.ratingKey) ?? {};
      Object.assign(item, { hdr, audioFormat, ratings });
    }
    await addMissingScores(client, preset, due.map((d) => d.item));
  }

  let started = 0;
  await mapLimit(due, 3, async ({ item, hash, ctx }) => {
    report?.setCurrent(`Overlaying ${++started}/${due.length}…`);
    try {
      const result = await takeTurns(item.ratingKey, () => drawOverlay(client, preset, item, hash, ctx));
      run[result]++;
      if (result === "applied") {
        run.titles.push(item.title);
        report?.log(`✓ ${item.title}`);
        report?.push({ ratingKey: item.ratingKey, title: item.title });
      } else if (result === "skipped") {
        report?.log(`· ${item.title} — no badges apply`);
      }
    } catch (err) {
      run.failed++;
      report?.log(`✗ ${item.title} — ${err instanceof Error ? err.message : "failed"}`);
    }
  });

  report?.log(`• done: ${overlayRunSummary(run)}`);
  return run;
}

export function overlayRunSummary(run: OverlayRun): string {
  return [
    `${run.applied} updated`,
    run.current && `${run.current} already up to date`,
    run.skipped && `${run.skipped} without a matching badge`,
    run.failed && `${run.failed} failed`,
  ]
    .filter(Boolean)
    .join(", ");
}

export function restoreAll(
  client: MediaServer,
  ratingKeys: string[],
  report?: ProgressReporter<{ ratingKey: string }>,
): Promise<{ restored: number; failed: number }> {
  report?.setCurrent("Waiting for another overlay run to finish…");
  return takeTurns("run", async () => {
    let restored = 0;
    let failed = 0;
    let started = 0;
    const listed = await client.items(ratingKeys).catch(() => []);
    const byKey = new Map(listed.map((i) => [i.ratingKey, i]));
    await mapLimit(ratingKeys, 3, async (ratingKey) => {
      report?.setCurrent(`Restoring ${++started}/${ratingKeys.length}…`);
      const item = byKey.get(ratingKey) ?? { ratingKey, title: `Item ${ratingKey}`, type: "movie" };
      try {
        const back = await takeTurns(ratingKey, async () => {
          await dropIfReplaced(client, item);
          return restoreOriginal(client, ratingKey);
        });
        if (back) {
          restored++;
          report?.log(`✓ ${item.title}`);
        } else {
          report?.log(`· ${item.title} — has a newer poster, or the saved one is gone. Left as it is`);
        }
      } catch (err) {
        if (err instanceof PlexError && err.status === 404) {
          dropOriginal(ratingKey);
          report?.log(`· ${item.title} — no longer in your library`);
          return;
        }
        failed++;
        report?.log(`✗ ${item.title} — ${err instanceof Error ? err.message : "failed"}`);
      }
    });
    forgetPlainPosters();
    report?.log(`• restored ${restored}${failed ? `, ${failed} failed` : ""}`);
    return { restored, failed };
  });
}

// ---------- Keeping libraries up to date ----------

/** Servers where a preset changed or a title was still settling: look again soon. */
const lookAgain = new Set<ServerKind>();
const lastRun = new Map<ServerKind, number>();
const HOUR = 60 * 60 * 1000;

/** Which preset each library is kept up to date with, on every server. */
function savedAutoOverlays(): { sectionId: string; presetId: number }[] {
  try {
    const saved = JSON.parse(getAppSetting("overlay_auto") ?? "{}") as Record<string, number>;
    return Object.entries(saved).map(([sectionId, presetId]) => ({ sectionId, presetId }));
  } catch {
    return [];
  }
}

/** The ones on the current server. */
export function autoOverlays(): { sectionId: string; presetId: number }[] {
  const kind = currentServer();
  return savedAutoOverlays().filter((a) => serverOf(a.sectionId) === kind);
}

/** Keep a library up to date with a preset, or stop (no preset). */
export function setAutoOverlay(sectionId: string, presetId?: number): void {
  const others = savedAutoOverlays().filter((a) => a.sectionId !== sectionId);
  const next = presetId ? [...others, { sectionId, presetId }] : others;
  setAppSetting(
    "overlay_auto",
    next.length ? JSON.stringify(Object.fromEntries(next.map((a) => [a.sectionId, a.presetId]))) : "",
  );
}

/** A preset was saved or removed: redraw, or stop keeping libraries up to date with it. */
export function overlayPresetChanged(presetId: number, removed = false): void {
  for (const a of savedAutoOverlays().filter((o) => o.presetId === presetId)) {
    if (removed) setAutoOverlay(a.sectionId);
    else lookAgain.add(serverOf(a.sectionId));
  }
}

/** True when there's something to check before the hourly look. */
export function overlaysNeedALook(kind: ServerKind): boolean {
  return lookAgain.has(kind) && autoOverlays().length > 0;
}

/**
 * Bring every library that keeps a preset up to date: badges for new titles and
 * replaced posters, and new text where a title changed. Hourly, unless `now`.
 */
export async function runAutoOverlays(
  client: MediaServer,
  log: FastifyBaseLogger,
  { now = false } = {},
): Promise<void> {
  if (!now && Date.now() - (lastRun.get(client.kind) ?? 0) < HOUR) return;
  lastRun.set(client.kind, Date.now());
  lookAgain.delete(client.kind);
  const missing = listMissingBadges();
  if (missing.length) {
    await redrawBadges(client, missing).catch((err) => log.warn({ err }, "couldn't put badges back"));
  }
  for (const { sectionId, presetId } of autoOverlays()) {
    const preset = getOverlayPreset(presetId);
    if (!preset) continue;
    try {
      const run = await applyOverlays(client, preset, sectionId, undefined, undefined, true);
      if (run.failed) log.warn({ sectionId, failed: run.failed }, "some overlays failed");
      if (!run.applied) continue;
      const more = run.titles.length - 3;
      recordActivity({
        kind: "overlay-apply",
        title: `“${preset.name}” overlay`,
        detail: `${run.titles.slice(0, 3).join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
        status: "ok",
        trigger: "automatic",
      });
    } catch (err) {
      // The library is gone from Plex.
      if (err instanceof PlexError && err.status === 404) setAutoOverlay(sectionId);
      else log.error({ err, sectionId }, "automatic overlays threw");
    }
  }
}
