import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { Badge, BarSide, MediaItem, OverlayStyle } from "@metamagic/shared";
import { escapeXml, fontAttributes, measureText, type Face } from "./svg-text.js";

/**
 * The drawn badge styles: glass, onyx, marquee and gauge. A badge is a row of
 * parts (text, logos, a divider) on a plate; the style decides the plate.
 */

type DrawnStyle = Exclude<OverlayStyle, "classic">;

const LOGOS = path.join(import.meta.dirname, "../assets/badges");
const FACE: Face = { family: "Inter", weight: 800 };
/** Inter's capitals are this tall, which is what centres a line of them. */
const CAP_HEIGHT = 0.727;
const DARK = "#17120a";

// ---------- Parts ----------

interface Logo {
  uri: string;
  /** Width divided by height. */
  ratio: number;
}

type Part =
  | { kind: "text"; text: string; size: number; spacing: number; fill: string; gap?: number }
  | { kind: "logo"; logo: Logo; height: number; gap?: number }
  | { kind: "divider"; gap?: number };

interface Score {
  text: string;
  /** 0 to 1, how far the ring goes round. */
  share: number;
  color: string;
  logo: Logo;
  /** The logo's height next to 46px digits. */
  height: number;
}

/** What a badge says about a title. */
export type BadgeContent = { parts: Part[]; score?: Score; tone?: "signal" };

const logos = new Map<string, Logo | undefined>();

/** A bundled logo by folder and name, or nothing when there is none by that name. */
function logo(folder: string, name: string): Logo | undefined {
  const key = `${folder}/${name}`;
  if (!logos.has(key)) {
    const file = path.join(LOGOS, `${key}.png`);
    const png = fs.existsSync(file) ? fs.readFileSync(file) : undefined;
    logos.set(
      key,
      png && {
        uri: `data:image/png;base64,${png.toString("base64")}`,
        ratio: png.readUInt32BE(16) / png.readUInt32BE(20), // the size in a PNG's header
      },
    );
  }
  return logos.get(key);
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/\+/g, " plus ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const words = (text: string, size = 36, fill = "#fff"): Part => ({
  kind: "text",
  text: text.toUpperCase(),
  size,
  spacing: 0.02,
  fill,
});
const digits = (text: string, size = 48): Part => ({ kind: "text", text, size, spacing: -0.02, fill: "#fff" });

/** Logos get about the same area, so a wide one isn't tiny next to a square one. */
function sized(found: Logo, area = 8000, max = 58): Part {
  return { kind: "logo", logo: found, height: Math.min(max, Math.sqrt(area / found.ratio)) };
}
const logoOr = (found: Logo | undefined, text: string, area?: number, max?: number): BadgeContent => ({
  parts: [found ? sized(found, area, max) : words(text)],
});

// ---------- What each badge shows ----------

function resolution(item: MediaItem): BadgeContent | undefined {
  const r = item.videoResolution?.toLowerCase();
  if (!r) return undefined;
  if (r === "4k" || r === "2160") return { parts: [digits("4K", 50)] };
  return { parts: [digits(/^\d+$/.test(r) ? `${r}P` : r.toUpperCase())] };
}

function audio(item: MediaItem): BadgeContent | undefined {
  const codec = item.audioCodec?.toLowerCase();
  if (!codec) return undefined;
  const profile = item.audioProfile?.toLowerCase();
  const name =
    item.audioFormat === "atmos"
      ? ({ truehd: "truehd_atmos", eac3: "plus_atmos" }[codec] ?? "atmos")
      : item.audioFormat === "dtsx"
        ? "dtsx"
        : codec === "dca-ma" || (codec === "dca" && profile === "ma")
          ? "ma"
          : codec === "dca" && profile === "hra"
            ? "hra"
            : ({ truehd: "truehd", eac3: "plus", ac3: "digital", dca: "dts", dts: "dts" }[codec] ?? codec);
  return logoOr(logo("audio", name), codec, 10_000);
}

/** One of RATING_SOURCES' scores, or what Plex shows: the audience's, else the critics'. */
export function pickRating(item: MediaItem, source?: string): { image: string; value: number } | undefined {
  if (source) {
    const wanted = {
      imdb: /^imdb:/,
      "rt-critics": /^rottentomatoes:.*\.(ripe|rotten)$/,
      "rt-audience": /^rottentomatoes:.*\.(upright|spilled)$/,
      tmdb: /^themoviedb:/,
    }[source];
    return wanted && item.ratings?.find((r) => wanted.test(r.image));
  }
  if (item.audienceRating) return { image: item.audienceRatingImage ?? "", value: item.audienceRating };
  return item.rating ? { image: item.ratingImage ?? "", value: item.rating } : undefined;
}

function rating(item: MediaItem, source?: string): BadgeContent | undefined {
  const found = pickRating(item, source);
  if (!found) return undefined;
  const { image, value } = found;
  // Rotten Tomatoes counts in percent, which Plex divides by ten.
  const tomatoes = image.match(/^rottentomatoes:.*\.(ripe|rotten|upright|spilled)$/)?.[1];
  const [name, color, height] = tomatoes
    ? {
        ripe: ["rt-fresh", "#fa320a", 48] as const,
        rotten: ["rt-rotten", "#0ac855", 48] as const,
        upright: ["rt-upright", "#ff5c2b", 52] as const,
        spilled: ["rt-spilled", "#0ac855", 44] as const,
      }[tomatoes]!
    : image.startsWith("imdb:")
      ? (["imdb", "#f5c518", 40] as const)
      : image.startsWith("themoviedb:")
        ? (["tmdb", "#1fc4d8", 43] as const)
        : (["star", "#ffc12e", 48] as const);
  const text = tomatoes ? `${Math.round(value * 10)}%` : value.toFixed(1);
  const art = logo("rating", name)!;
  return {
    parts: [{ kind: "logo", logo: art, height }, digits(text, 46)],
    score: { text, share: Math.min(1, value / 10), color, logo: art, height },
  };
}

const EDITIONS: [RegExp, string][] = [
  [/imax.*enhanced/, "enhanced"], [/imax/, "imax"], [/criterion/, "criterion"], [/director/, "directors"],
  [/extended/, "extended"], [/theatrical/, "theatrical"], [/remaster/, "remastered"], [/uncut/, "uncut"],
  [/unrated/, "unrated"], [/final cut/, "final"], [/ultimate/, "ultimate"], [/special/, "special"],
  [/collector/, "collector"], [/anniversary/, "anniversary"], [/definitive/, "definitive"],
  [/diamond/, "diamond"], [/platinum/, "platinum"], [/producer/, "producers"], [/open matte/, "openmatte"],
  [/international/, "international"], [/alternat/, "alternate"], [/donner/, "richarddonner"],
  [/black.*chrome/, "blackchrome"], [/ulysses/, "ulysses"], [/coda/, "coda"],
];

function edition(item: MediaItem): BadgeContent | undefined {
  const name = item.edition?.trim();
  if (!name) return undefined;
  const known = EDITIONS.find(([pattern]) => pattern.test(name.toLowerCase()));
  return logoOr(known && logo("edition", known[1]), name, 9000);
}

/** Plex writes a US rating plain ("PG-13") and others with the country first ("gb/15"). */
function ageRating(item: MediaItem): BadgeContent | undefined {
  const value = item.contentRating?.trim();
  if (!value) return undefined;
  const [, country, name] = value.match(/^([a-z]{2})\/(.+)$/i) ?? [undefined, "us", value];
  const folder = { us: "us", gb: "uk", uk: "uk", au: "au_", nz: "nz_", de: "de" }[country!.toLowerCase()];
  const plain = name!.toLowerCase().replace(/^fsk\s*/, "").replace(/[+\s]/g, "");
  const short = /^(nr|notrated|unrated)$/.test(plain) ? "nr" : folder === "au_" ? plain.replace(/\d+$/, "") : plain;
  return logoOr(folder ? logo("age", folder + short) : undefined, name!, 9000, 56);
}

function network(item: MediaItem): BadgeContent | undefined {
  if (item.type !== "show" || !item.studio) return undefined;
  return logoOr(logo("network", slug(item.studio)), item.studio, 7000, 50);
}

export function runtimeText(item: MediaItem): string | undefined {
  const minutes = Math.round((item.duration ?? 0) / 60_000);
  if (!minutes) return undefined;
  const h = Math.floor(minutes / 60);
  return [h && `${h}h`, minutes % 60 && `${minutes % 60}m`].filter(Boolean).join(" ");
}

/** TMDb's service names, as our logos are called. */
function streamingLogo(name: string): Logo | undefined {
  const service = name
    .replace(/\b(amazon channel|apple tv channel|standard with ads|with ads|premium|basic)\b/gi, "")
    .replace(/^amazon prime video.*/i, "Prime Video")
    .trim();
  return logo("streaming", slug(service)) ?? logo("streaming", slug(service.replace(/^apple tv/i, "appletv")));
}

/** `tile` is the service's square logo, for one that isn't bundled. */
function streaming(service?: { name: string; tile: Buffer }): BadgeContent | undefined {
  if (!service) return undefined;
  const known = streamingLogo(service.name);
  if (known) return { parts: [sized(known, 7600)] };
  const uri = `data:image/png;base64,${service.tile.toString("base64")}`;
  return { parts: [{ kind: "logo", logo: { uri, ratio: 1 }, height: 60 }] };
}

const HDR_LOGOS = { dv: "dv", hdr10plus: "plus", hdr: "hdr", hlg: "hlg" };

/** What a badge shows for this title, or undefined when it doesn't apply. */
export function badgeContent(
  badge: Badge,
  item: MediaItem,
  label: string | undefined,
  service?: { name: string; tile: Buffer },
): BadgeContent | undefined {
  switch (badge.type) {
    case "resolution":
      return resolution(item);
    case "hdr":
      return item.hdr && { parts: [{ kind: "logo", logo: logo("hdr", HDR_LOGOS[item.hdr])!, height: 38 }] };
    case "audio":
      return audio(item);
    case "rating":
      return rating(item, badge.value);
    case "edition":
      return edition(item);
    case "ageRating":
      return ageRating(item);
    case "network":
      return network(item);
    case "streaming":
      return streaming(service) ?? (label ? { parts: [words(label)] } : undefined);
    case "new":
      return label ? { parts: [words(label, 38, DARK)], tone: "signal" } : undefined;
    case "runtime":
    case "text":
      return label ? { parts: [words(label)] } : undefined;
  }
}

/** Two contents on one plate, with a line between them. */
export function joinContent(a: BadgeContent, b: BadgeContent): BadgeContent {
  return { ...a, parts: [...a.parts, { kind: "divider" }, ...b.parts] };
}

// ---------- Drawing ----------

/** A badge at its natural size. `plate` is where a frosted copy of the poster shows through. */
export interface BadgeArt {
  width: number;
  height: number;
  plate: string;
  body: string;
}

interface Row {
  width: number;
  draw: (x: number, cy: number) => string;
}

async function row(parts: Part[], gap: number): Promise<Row> {
  let width = 0;
  const placed: { part: Part; x: number; w: number; left: number }[] = [];
  for (const part of parts) {
    let w = 2;
    let left = 0;
    if (part.kind === "logo") w = part.height * part.logo.ratio;
    if (part.kind === "text") {
      const m = await measureText(part.text, { ...FACE, spacing: part.spacing });
      w = m.width * part.size;
      left = m.left * part.size;
    }
    if (placed.length) width += part.gap ?? gap;
    placed.push({ part, x: width, w, left });
    width += w;
  }
  return {
    width,
    draw: (x0, cy) =>
      placed
        .map(({ part, x, w, left }) => {
          if (part.kind === "divider") {
            return `<rect x="${x0 + x}" y="${cy - 19}" width="2" height="38" rx="1" fill="#fff" fill-opacity=".28"/>`;
          }
          if (part.kind === "logo") {
            return `<image href="${part.logo.uri}" x="${x0 + x}" y="${cy - part.height / 2}" width="${w}" height="${part.height}"/>`;
          }
          const font = fontAttributes({ ...FACE, spacing: part.spacing }, part.size);
          return `<text x="${x0 + x - left}" y="${cy + (part.size * CAP_HEIGHT) / 2}" ${font} fill="${part.fill}">${escapeXml(part.text)}</text>`;
        })
        .join(""),
  };
}

/** Gradients and the shadow, shared by every badge on a poster. */
export const BADGE_DEFS = `<defs>
<linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".5" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="edge" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".45" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity=".38"/></linearGradient>
<linearGradient id="onyx" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b2f37"/><stop offset=".5" stop-color="#15181d"/><stop offset="1" stop-color="#0a0b0e"/></linearGradient>
<linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe9a6"/><stop offset=".3" stop-color="#f1b73c"/><stop offset=".55" stop-color="#9a6416"/><stop offset=".78" stop-color="#ffd977"/><stop offset="1" stop-color="#b57a1d"/></linearGradient>
<linearGradient id="signal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffd23f"/><stop offset="1" stop-color="#ff7a2f"/></linearGradient>
<filter id="drop" x="-30%" y="-40%" width="160%" height="200%"><feGaussianBlur in="SourceAlpha" stdDeviation="9"/><feOffset dy="6"/><feComponentTransfer><feFuncA type="linear" slope=".5"/></feComponentTransfer></filter></defs>`;

/** A score as a ring that fills up to it. */
async function dial(score: Score): Promise<BadgeArt> {
  const size = 150;
  const c = size / 2;
  const r = c - 11;
  const around = 2 * Math.PI * r;
  const number = await row([digits(score.text, score.text.length > 3 ? 40 : 46)], 0);
  const mark: Part = { kind: "logo", logo: score.logo, height: score.height * 0.7 };
  const icon = await row([mark], 0);
  const circle = (attrs: string, radius = c) => `<circle cx="${c}" cy="${c}" r="${radius}" ${attrs}/>`;
  return {
    width: size,
    height: size,
    plate: circle('fill="#fff"'),
    body:
      circle('filter="url(#drop)"') +
      circle('fill="#0c0e13" fill-opacity=".8"') +
      circle('fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="9"', r) +
      circle(
        `fill="none" stroke="${score.color}" stroke-width="9" stroke-linecap="round" ` +
          `stroke-dasharray="${around * score.share} ${around}" transform="rotate(-90 ${c} ${c})"`,
        r,
      ) +
      number.draw(c - number.width / 2, c - 13) +
      icon.draw(c - icon.width / 2, c + 31),
  };
}

export async function badgeArt(style: DrawnStyle, content: BadgeContent): Promise<BadgeArt> {
  if (style === "gauge" && content.score) return dial(content.score);
  const height = style === "gauge" ? 78 : 84;
  const inner = await row(content.parts, 14);
  const width = Math.ceil(Math.max(inner.width + (style === "gauge" ? 64 : 52), height));
  const radius = { glass: 24, onyx: 13, gauge: height / 2, marquee: 0 }[style];
  const box = (inset: number, attrs: string) =>
    `<rect x="${inset}" y="${inset}" width="${width - inset * 2}" height="${height - inset * 2}" ` +
    `rx="${Math.max(0, radius - inset)}" ${attrs}/>`;
  const shadow = box(0, 'filter="url(#drop)"');
  let plate = "";
  let body: string;
  if (content.tone === "signal") {
    body = shadow + box(0, 'fill="url(#signal)"') + box(0, 'fill="url(#sheen)"');
  } else if (style === "onyx") {
    body =
      shadow +
      box(0, 'fill="url(#gold)"') +
      box(3, 'fill="url(#onyx)"') +
      `<rect x="12" y="4" width="${width - 24}" height="1.5" fill="#fff" fill-opacity=".25"/>`;
  } else {
    plate = box(0, 'fill="#fff"');
    body =
      style === "glass"
        ? // No shadow: it would show through the glass.
          box(0, 'fill="#0b0e14" fill-opacity=".6"') +
          box(0, 'fill="url(#sheen)"') +
          box(1, 'fill="none" stroke="url(#edge)" stroke-width="2"')
        : shadow +
          box(0, 'fill="#0c0e13" fill-opacity=".8"') +
          box(1.5, 'fill="none" stroke="#fff" stroke-opacity=".2" stroke-width="3"');
  }
  return { width, height, plate, body: body + inner.draw((width - inner.width) / 2, height / 2) };
}

/** One badge in the bar: the space it gets, and how to draw it there. */
export interface BarSlot {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Drawn from the slot's own top left corner. */
  body: string;
}

/** A badge without a plate. Given a `maxWidth`, its parts and words go under each other to fit. */
async function bare(content: BadgeContent, maxWidth?: number) {
  const pad = content.tone ? 14 : 0;
  // Everything a little smaller than on a plate.
  const parts = content.parts.map((p): Part => {
    if (p.kind === "logo") return { ...p, height: p.height * 0.84 };
    return p.kind === "text" ? { ...p, size: p.size * 0.88 } : p;
  });
  const lines = maxWidth
    ? parts.flatMap((p): Part[][] =>
        p.kind === "text" ? p.text.split(/\s+/).map((text) => [{ ...p, text }]) : [[p]],
      )
    : [parts];
  const rows = await Promise.all(
    lines.map(async (line) => {
      const content = await row(line, 11);
      const k = maxWidth ? Math.min(1, (maxWidth - pad * 2) / content.width) : 1;
      const tall = line.map((p) => (p.kind === "logo" ? p.height : p.kind === "text" ? p.size * CAP_HEIGHT : 0));
      return { content, k, width: content.width * k, height: Math.max(...tall) * k };
    }),
  );
  const width = Math.max(...rows.map((r) => r.width)) + pad * 2;
  const height = rows.reduce((sum, r) => sum + r.height + 11, -11) + pad * 2;
  let y = pad - height / 2;
  let body = content.tone
    ? `<rect x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" rx="10" fill="url(#signal)"/>`
    : "";
  for (const r of rows) {
    body += `<g transform="translate(${-r.width / 2} ${y + r.height / 2}) scale(${r.k})">${r.content.draw(0, 0)}</g>`;
    y += r.height + 11;
  }
  /** Drawn around its middle. */
  return { width, height, body };
}

/** Every badge in one bar along a side of the poster, in the order given. */
export async function marqueeArt(
  contents: BadgeContent[],
  side: BarSide,
  poster: { width: number; height: number },
): Promise<BadgeArt & { slots: BarSlot[]; empty: string }> {
  const upright = side === "left" || side === "right";
  const thick = upright ? 150 : 116;
  const long = upright ? poster.height : poster.width;
  /** A rectangle by how far it is from the bar's edge of the poster, and how thick. */
  const strip = (from: number, size: number, attrs: string) => {
    const at = side === "bottom" || side === "right" ? (upright ? poster.width : poster.height) - from - size : from;
    return upright
      ? `<rect x="${at}" width="${size}" height="${long}" ${attrs}/>`
      : `<rect y="${at}" width="${long}" height="${size}" ${attrs}/>`;
  };

  const badges = await Promise.all(contents.map((c) => bare(c, upright ? thick - 32 : undefined)));
  const sizes = badges.map((b) => (upright ? b.height : b.width));
  const total = sizes.reduce((sum, s) => sum + s, 0);
  const room = long - 34 * 2;
  const between = badges.length - 1;
  const k = Math.min(1, room / (total + 30 * between));
  // Spread out, but not so far that a few badges no longer look like one bar.
  const gap = between ? Math.min(upright ? 54 : 150, (room - total * k) / between) : 0;
  let start = (long - total * k - gap * between) / 2;
  const slots = badges.map(({ body }, i): BarSlot => {
    const around = between ? Math.min(gap / 2, 20) : 20;
    const size = sizes[i] * k + around * 2;
    const along = start - around;
    start += sizes[i] * k + gap;
    const across = side === "bottom" ? poster.height - thick : side === "right" ? poster.width - thick : 0;
    const [width, height] = upright ? [thick, size] : [size, thick];
    return {
      x: upright ? across : along,
      y: upright ? along : across,
      width,
      height,
      body: `<g transform="translate(${width / 2} ${height / 2}) scale(${k})">${body}</g>`,
    };
  });

  // The shade gets darker towards the bar. The line on its edge runs along it.
  const [x1, y1, x2, y2] = { bottom: [0, 0, 0, 1], top: [0, 1, 0, 0], left: [1, 0, 0, 0], right: [0, 0, 1, 0] }[side];
  const empty =
    `<defs><linearGradient id="shade" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></linearGradient>` +
    `<linearGradient id="line" x1="0" y1="0" x2="${upright ? 0 : 1}" y2="${upright ? 1 : 0}"><stop offset="0" stop-color="#ffd23f"/><stop offset="1" stop-color="#ff7a2f"/></linearGradient></defs>` +
    strip(thick, 90, 'fill="url(#shade)"') +
    strip(0, thick, 'fill="#08090c" fill-opacity=".74"') +
    strip(thick - 4, 4, 'fill="url(#line)"');
  const body = empty + slots.map((s) => `<g transform="translate(${s.x} ${s.y})">${s.body}</g>`).join("");
  return { ...poster, plate: strip(0, thick, 'fill="#fff"'), body, slots, empty };
}
