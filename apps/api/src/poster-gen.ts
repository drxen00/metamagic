import sharp, { type OverlayOptions } from "sharp";
import { POSTER_THEMES, type MediaItem, type PosterStyle, type PosterTheme } from "@metamagic/shared";
import { motif } from "./poster-art.js";
import { escapeXml, fontAttributes, measureText, type Face } from "./svg-text.js";

/**
 * Collection posters in MetaMagic's own styles: from one picture, from the
 * collection's posters, or drawn from scratch. Pure — no Plex, disk or network.
 */

const W = 1000;
const H = 1500;
const SIDE = 72;
/** Baseline of the last line, for a title at the bottom. */
const BOTTOM = 1404;

// ---------- Theme ----------

/** Words in a title or a genre name that settle the theme. First match wins. */
const THEME_WORDS: [PosterTheme, RegExp][] = [
  ["holiday", /christmas|xmas|holiday|santa/i],
  ["horror", /horror|halloween|slasher|zombie/i],
  ["best", /\b(best|top|oscars?|award|winners?|favou?rites?|greatest|must.see|essential)\b/i],
  ["scifi", /sci-?fi|science fiction|space\b/i],
  ["animation", /animat|anime|cartoon|pixar|dreamworks/i],
  ["western", /western/i],
  ["war", /\bwar\b/i],
  ["romance", /roman(ce|tic)|\blove\b/i],
  ["comedy", /comed(y|ies)|stand.?up|funny/i],
  ["documentary", /document|nature|history|biograph/i],
  ["fantasy", /fantasy|magic/i],
  ["mystery", /myster|detective/i],
  ["crime", /crime|heist|gangster|mafia|noir/i],
  ["thriller", /thriller|suspense/i],
  ["music", /music|concert/i],
  ["family", /family|kids|children/i],
  ["action", /action|martial|sport/i],
  ["adventure", /adventure/i],
  ["drama", /drama/i],
];
const themeOf = (text: string) => THEME_WORDS.find(([, words]) => words.test(text))?.[0];

/** What suits a collection: its title says so, or else most of its titles do. */
export function pickTheme(title: string, members: MediaItem[]): PosterTheme {
  const named = themeOf(title);
  if (named) return named;
  const votes = new Map<PosterTheme, number>();
  for (const genre of members.flatMap((m) => m.genres ?? [])) {
    const theme = themeOf(genre);
    // Nearly everything is also a drama, which says little.
    if (theme) votes.set(theme, (votes.get(theme) ?? 0) + (theme === "drama" ? 0.5 : 1));
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "cinema";
}

const LOUD: Face = { family: "Montserrat", weight: 900, spacing: -0.01 };
const WIDE: Face = { family: "Montserrat", weight: 500, spacing: 0.14 };
const ROUND: Face = { family: "Figtree", weight: 900, spacing: -0.02 };

function titleFace(theme: PosterTheme): Face {
  if (["comedy", "family", "animation", "holiday"].includes(theme)) return ROUND;
  return ["scifi", "drama", "mystery", "romance", "fantasy", "documentary"].includes(theme) ? WIDE : LOUD;
}

// ---------- Title ----------

/** Break words into lines no wider than `max`, at 1px type. */
function wrap(words: { text: string; width: number }[], max: number, space: number): string[] {
  const lines: { text: string; width: number }[] = [];
  for (const word of words) {
    const line = lines[lines.length - 1];
    if (line && line.width + space + word.width <= max) {
      line.text += ` ${word.text}`;
      line.width += space + word.width;
    } else {
      lines.push({ ...word });
    }
  }
  return lines.map((l) => l.text);
}

/** The title as large as it fits in three lines, with the small line under it. */
async function titleBlock(
  title: string,
  subtitle: string,
  theme: PosterTheme,
  accent: string,
  middle?: number,
): Promise<string> {
  const face = titleFace(theme);
  const shown = face === ROUND ? title : title.toUpperCase();
  const words = await Promise.all(
    shown.split(/\s+/).map(async (text) => ({ text, width: (await measureText(text, face)).width })),
  );
  const space = 0.28 + (face.spacing ?? 0) * 2;
  const usable = W - SIDE * 2;
  let size = face === WIDE ? 132 : 176;
  let lines: string[] = [];
  for (; size >= 40; size -= 4) {
    lines = wrap(words, usable / size, space);
    if (lines.length <= 3 && words.every((w) => w.width * size <= usable)) break;
  }
  lines = lines.slice(0, 4);
  const leading = size * 1.02;
  const small = subtitle ? 74 : 0;
  const last = middle === undefined ? BOTTOM - small : middle + ((lines.length - 1) * leading) / 2 + size * 0.36;
  const centre = W / 2 + ((face.spacing ?? 0) * size) / 2; // the last letter's spacing is drawn too
  let svg = lines
    .map(
      (line, i) =>
        `<text x="${centre}" y="${last - (lines.length - 1 - i) * leading}" text-anchor="middle" ` +
        `${fontAttributes(face, size)} fill="#fff">${escapeXml(line)}</text>`,
    )
    .join("");
  if (subtitle) {
    const quiet: Face = { family: "Montserrat", weight: 500, spacing: 0.34 };
    const text = subtitle.toUpperCase();
    const { width } = await measureText(text, quiet);
    const px = Math.min(30, (usable - 140) / width);
    const y = last + 66;
    const half = (width * px) / 2 + 26;
    const rule = (x: number) => `<rect x="${x}" y="${y - px * 0.4}" width="56" height="2.5" fill="${accent}"/>`;
    svg +=
      `<text x="${W / 2 + (px * 0.34) / 2}" y="${y}" text-anchor="middle" ${fontAttributes(quiet, px)} fill="${accent}">${escapeXml(text)}</text>` +
      rule(W / 2 - half - 56) +
      rule(W / 2 + half);
  }
  return `<g filter="url(#lift)">${svg}</g>`;
}

// ---------- Layers ----------

type Colors = readonly [string, string, string];

const svg = (inside: string, width = W, height = H) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<defs><filter id="lift" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur in="SourceAlpha" stdDeviation="10"/>` +
      `<feOffset dy="4"/><feComponentTransfer><feFuncA type="linear" slope=".55"/></feComponentTransfer>` +
      `<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>${inside}</svg>`,
  );

/** Darkens the bottom, so the title reads on anything. */
const shade = (color: string, from = 0.42, strength = 0.96) =>
  `<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="${from}" stop-color="${color}" stop-opacity="0"/>` +
  `<stop offset="${(from + 1) / 2}" stop-color="${color}" stop-opacity="${strength * 0.7}"/>` +
  `<stop offset="1" stop-color="${color}" stop-opacity="${strength}"/></linearGradient></defs>` +
  `<rect width="${W}" height="${H}" fill="url(#shade)"/>`;

/** Repeatable random numbers from 0 to 1. */
export function random(seed: number): () => number {
  let a = (seed + 1) * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Soft light in the theme's colors, placed differently for every seed. */
function glow([light, mid, dark]: Colors, rnd: () => number): string {
  const spot = (id: string, color: string, x: number, y: number, r: number, opacity: number) =>
    `<defs><radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y}" r="${r}">` +
    `<stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/>` +
    `</radialGradient></defs><rect width="${W}" height="${H}" fill="url(#${id})"/>`;
  const side = rnd() < 0.5 ? 0 : 1;
  return (
    `<defs><linearGradient id="base" x1="${side}" y1="0" x2="${1 - side}" y2="1"><stop offset="0" stop-color="${mid}"/>` +
    `<stop offset="1" stop-color="${dark}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#base)"/>` +
    spot("g1", light, W * (side ? 0.9 - rnd() * 0.25 : 0.1 + rnd() * 0.25), H * (0.05 + rnd() * 0.2), 950, 0.95) +
    spot("g2", mid, W * (side ? 0.1 : 0.9), H * (0.45 + rnd() * 0.2), 800, 0.9) +
    spot("g3", dark, W * rnd(), H * 0.98, 900, 0.9)
  );
}

/** A little film grain, which also hides the bands in a smooth gradient. */
async function grain(): Promise<OverlayOptions> {
  const noise = await sharp({
    create: { width: W, height: H, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 22 } },
  })
    .greyscale()
    .ensureAlpha(0.35)
    .png({ compressionLevel: 1 })
    .toBuffer();
  return { input: noise, blend: "soft-light" };
}

/** A poster cut to size with round corners, turned by `angle`. */
async function card(poster: Buffer, width: number, angle = 0, dim = 1): Promise<Buffer> {
  const height = Math.round(width * 1.5);
  const cut = svg(`<rect width="${width}" height="${height}" rx="${width * 0.045}" fill="#fff"/>`, width, height);
  const flat = await sharp(poster)
    .resize(width, height, { fit: "cover" })
    .modulate({ brightness: dim })
    .ensureAlpha()
    .composite([{ input: cut, blend: "dest-in" }])
    .png({ compressionLevel: 1 })
    .toBuffer();
  if (!angle) return flat;
  return sharp(flat).rotate(angle, { background: "#00000000" }).png({ compressionLevel: 1 }).toBuffer();
}

/** The collection's posters as a tilted wall. Few posters repeat, shifted per column. */
async function wall(posters: Buffer[], dark: string): Promise<Buffer> {
  const tile = 300;
  const gap = 22;
  const cols = 6;
  const rows = 6;
  const cards = await Promise.all(posters.map((p) => card(p, tile)));
  const step = tile * 1.5 + gap;
  const layers: OverlayOptions[] = [];
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      layers.push({
        input: cards[(r * cols + c + (cards.length < cols * 2 ? r * 2 : 0)) % cards.length],
        left: c * (tile + gap),
        top: Math.round((r + (c % 2 ? 0 : 0.5)) * step),
      });
    }
  }
  const flat = await sharp({
    create: { width: cols * (tile + gap), height: Math.ceil((rows + 0.5) * step), channels: 3, background: dark },
  })
    .composite(layers)
    .png({ compressionLevel: 1 })
    .toBuffer();
  const turned = await sharp(flat).rotate(-9, { background: dark }).png({ compressionLevel: 1 }).toBuffer();
  const size = await sharp(turned).metadata();
  return sharp(turned)
    .extract({ left: Math.round((size.width - W) / 2), top: Math.round((size.height - H) / 2), width: W, height: H })
    .toBuffer();
}

/** Up to three posters fanned out, the first in front. */
async function trio(posters: Buffer[]): Promise<OverlayOptions[]> {
  const layers: OverlayOptions[] = [];
  const add = async (poster: Buffer, width: number, x: number, y: number, angle: number, dim: number) => {
    const input = await card(poster, width, angle, dim);
    const { width: w, height: h } = await sharp(input).metadata();
    const left = Math.round(x - w / 2);
    const top = Math.round(y - h / 2);
    const shadow = await sharp(input)
      .linear([0, 0, 0, 0.55], [0, 0, 0, 0])
      .extend({ top: 40, bottom: 40, left: 40, right: 40, background: "#00000000" })
      .blur(16)
      .png({ compressionLevel: 1 })
      .toBuffer();
    // Anything over the poster's edge has to be cut off first.
    for (const [image, l, t] of [[shadow, left - 40, top - 20], [input, left, top]] as const) {
      const m = await sharp(image).metadata();
      const cutX = Math.max(0, -l);
      const cutY = Math.max(0, -t);
      layers.push({
        input: await sharp(image)
          .extract({
            left: cutX,
            top: cutY,
            width: Math.min(m.width - cutX, W - Math.max(0, l)),
            height: Math.min(m.height - cutY, H - Math.max(0, t)),
          })
          .toBuffer(),
        left: Math.max(0, l),
        top: Math.max(0, t),
      });
    }
  };
  const [front, left, right] = posters;
  if (left) await add(left, 410, 275, 570, -9, 0.75);
  if (right) await add(right, 410, 725, 570, 9, 0.75);
  await add(front, 500, 500, 545, 0, 1);
  return layers;
}

// ---------- Poster ----------

export interface PosterDesign {
  style: PosterStyle;
  theme: PosterTheme;
  title: string;
  subtitle: string;
  seed: number;
  /** For "backdrop" and "tinted". */
  picture?: Buffer;
  /** For "wall" and "trio", best first. */
  posters?: Buffer[];
}

export async function generatePoster(design: PosterDesign): Promise<Buffer> {
  const { style, theme, title, subtitle, seed, picture, posters = [] } = design;
  const colors = POSTER_THEMES.find((t) => t.id === theme)!.colors;
  const [light, mid, dark] = colors;
  const rnd = random(seed);
  const text = await titleBlock(title, subtitle, theme, light, style === "gradient" ? H / 2 : undefined);
  const photo = () => sharp(picture).resize(W, H, { fit: "cover", position: "attention" });

  let base: Buffer;
  let layers: OverlayOptions[];
  if (style === "backdrop") {
    base = await photo().modulate({ brightness: 0.94 }).toBuffer();
    layers = [{ input: svg(shade("#08080c") + text) }];
  } else if (style === "tinted") {
    // Light parts take the light color and dark parts the dark one.
    const wash =
      `<defs><linearGradient id="wash" x1="0" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="${light}"/>` +
      `<stop offset="1" stop-color="${mid}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#wash)"/>`;
    base = await photo().greyscale().normalise().linear(1.12, 4).toColourspace("srgb").toBuffer();
    layers = [
      { input: svg(wash), blend: "multiply" },
      { input: svg(`<rect width="${W}" height="${H}" fill="${dark}"/>`), blend: "lighten" },
      { input: svg(shade(dark, 0.4, 0.98) + text) },
    ];
  } else if (style === "wall") {
    base = await wall(posters, dark);
    layers = [
      { input: svg(`<rect width="${W}" height="${H}" fill="${mid}" fill-opacity=".16"/>${shade(dark, 0.34, 1)}${text}`) },
    ];
  } else {
    const drawn = style === "art" ? motif(theme, colors, rnd) : "";
    base = await sharp(svg(glow(colors, rnd) + drawn)).removeAlpha().png({ compressionLevel: 1 }).toBuffer();
    layers = [
      ...(style === "trio" ? await trio(posters) : []),
      await grain(),
      { input: svg((style === "gradient" ? "" : shade(dark, 0.5)) + text) },
    ];
  }
  return sharp(base).composite(layers).jpeg({ quality: 92 }).toBuffer();
}
