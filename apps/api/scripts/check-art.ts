/**
 * Draws every badge style and every collection poster, and checks that the fonts
 * from assets/fonts are really used: without them text still draws, only ugly.
 *
 *   pnpm --filter @metamagic/api check:art
 *   pnpm --filter @metamagic/api check:art ../web/public/overlay-styles
 *
 * With a folder it also writes the sample pictures of the style picker there.
 */
import assert from "node:assert/strict";
import path from "node:path";
import sharp from "sharp";
import { POSTER_STYLES, POSTER_THEMES, barSideSchema, overlayStyleSchema, type Badge, type MediaItem } from "@metamagic/shared";
import { badgeLayout, compositePoster } from "../src/overlays.js";
import { generatePoster, pickTheme } from "../src/poster-gen.js";
import { measureText, type Face } from "../src/svg-text.js";

const WIDTHS: [Face, number][] = [
  [{ family: "Inter", weight: 800 }, 7.08],
  [{ family: "Montserrat", weight: 900 }, 7.69],
  [{ family: "Montserrat", weight: 500 }, 7.2],
  [{ family: "Figtree", weight: 900 }, 6.78],
];
for (const [face, width] of WIDTHS) {
  const found = (await measureText("MetaMagic 4K", face)).width;
  assert.ok(Math.abs(found - width) < 0.04, `${face.family} ${face.weight} isn't installed (${found}, not ${width})`);
}

const isPoster = async (image: Buffer, what: string) => {
  const { width, height, format } = await sharp(image).metadata();
  assert.deepEqual([width, height, format], [1000, 1500, "jpeg"], what);
};

// ---------- Collection posters ----------

const scene = await generatePoster({ style: "art", theme: "western", title: "Sample", subtitle: "", seed: 0 });
for (const { id: theme } of POSTER_THEMES) {
  await isPoster(await generatePoster({ style: "art", theme, title: theme, subtitle: "Collection", seed: 1 }), theme);
}
for (const { id: style } of POSTER_STYLES) {
  for (const count of [1, 2, 15]) {
    const posters = Array.from({ length: count }, () => scene);
    const title = count === 1 ? "A" : "Tom & Jerry <the> Supercalifragilisticexpialidocious Collection of Everything";
    await isPoster(
      await generatePoster({ style, theme: "best", title, subtitle: "", seed: count, picture: scene, posters }),
      `${style} from ${count}`,
    );
  }
}

const members = (...genres: string[][]) => genres.map((g) => ({ genres: g }) as MediaItem);
assert.equal(pickTheme("Halloween Night", []), "horror");
assert.equal(pickTheme("Best Comedies", members(["Comedy"])), "best");
assert.equal(pickTheme("Tom Hanks", members(["Drama", "War"], ["Drama", "War"], ["Comedy"])), "war");
assert.equal(pickTheme("Untitled", []), "cinema");

// ---------- Badges ----------

const item: MediaItem = {
  ratingKey: "1",
  title: "Sample",
  type: "movie",
  videoResolution: "4k",
  hdr: "dv",
  audioCodec: "truehd",
  audioFormat: "atmos",
  mediaId: 1,
  ratings: [
    { image: "imdb://image.rating", value: 8.4 },
    { image: "rottentomatoes://image.rating.ripe", value: 9.2 },
  ],
};
const badge = (type: Badge["type"], x: number, y: number, value?: string): Badge => ({
  type,
  position: "top-left",
  scale: 1,
  color: "#111827",
  x,
  y,
  value,
});
// Without the title, and with the sun behind the badges.
const backdrop = await sharp(scene)
  .extract({ left: 160, top: 260, width: 600, height: 900 })
  .resize(1000, 1500)
  .png()
  .toBuffer();
const samples = process.argv[2];

for (const style of overlayStyleSchema.options) {
  const dials = style === "gauge";
  const badges =
    style === "classic"
      ? [badge("resolution", 0.06, 0.06), badge("rating", 0.24, 0.06, "imdb"), badge("hdr", 0.06, 0.14)]
      : [
          badge("resolution", 0.06, 0.06),
          badge("hdr", 0.06, 0.06),
          badge("audio", 0.06, 0.14),
          badge("rating", 0.4, dials ? 0.075 : 0.06, "imdb"),
          badge("rating", dials ? 0.57 : 0.4, dials ? 0.075 : 0.14, "rt-critics"),
        ];
  const preset = { id: 0, name: style, style, bar: "bottom" as const, badges };
  const drawn = await compositePoster(backdrop, preset, item);
  await isPoster(drawn, style);
  const boxes = await badgeLayout(preset, item);
  // HDR shares a plate with the resolution, except in these two.
  assert.equal(boxes.length, { marquee: 5, classic: 3 }[style as string] ?? 4, style);
  if (style === "marquee") {
    // The editor lays the badges over an empty bar. That has to look like the real thing.
    const layered = await sharp(await compositePoster(backdrop, preset, item, true))
      .composite(
        boxes.map((b) => ({
          input: Buffer.from(b.imageUrl.split(",")[1], "base64"),
          left: Math.round(b.x * 1000),
          top: Math.round(b.y * 1500),
        })),
      )
      .toBuffer();
    const bar = { left: 0, top: 1384, width: 1000, height: 116 };
    const off = await sharp(await sharp(layered).composite([{ input: drawn, blend: "difference" }]).toBuffer())
      .extract(bar)
      .stats();
    const mean = Math.max(...off.channels.slice(0, 3).map((c) => c.mean));
    assert.ok(mean < 2, `the marquee preview differs from the poster by ${mean}`);
  }
  if (samples) {
    const area =
      style === "marquee"
        ? { left: 0, top: 1500 - 563, width: 1000, height: 563 }
        : { left: 0, top: 0, width: 750, height: 422 };
    await sharp(drawn).extract(area).resize(480, 270).webp({ quality: 86 }).toFile(path.join(samples, `${style}.webp`));
  }
}

// The marquee keeps the order of the list on every side, and everything stays on the poster.
for (const bar of barSideSchema.options) {
  const along = bar === "top" || bar === "bottom" ? "x" : "y";
  const types: Badge["type"][] = ["new", "rating", "resolution", "hdr", "text", "audio", "runtime", "ageRating"];
  const badges = types.map((type) => badge(type, 0, 0, type === "text" ? "Remux & more" : undefined));
  const preset = { id: 0, name: bar, style: "marquee" as const, bar, badges };
  await isPoster(await compositePoster(backdrop, preset, item, true), bar);
  const boxes = await badgeLayout(preset, item, true);
  assert.deepEqual(boxes.map((b) => b.index), types.map((_, i) => i), bar);
  for (const [i, box] of boxes.entries()) {
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= 1.001 && box.y + box.h <= 1.001, `${bar} ${types[i]}`);
    assert.ok(!i || box[along] > boxes[i - 1][along], `${bar} order`);
  }
}

console.log("Badges, posters and fonts are fine.");
