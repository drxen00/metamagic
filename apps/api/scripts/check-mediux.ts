/**
 * What happens when MediUX asks for a long pause, and when a followed set
 * changes, against a small fake Jellyfin and a made-up MediUX.
 *
 *   pnpm --filter @metamagic/api check:mediux
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { startFakeJellyfin, id, KEY, MOVIES } from "./fake-jellyfin.js";

process.env.CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "metamagic-check-"));
const db = await import("../src/db.js");
const { JellyfinClient } = await import("../src/jellyfin.js");
const { applyMediux, retryMediuxImages } = await import("../src/mediux.js");
const { rememberMediuxSet } = await import("../src/mediux-sync.js");
const { checkMediuxFeed } = await import("../src/mediux-feed.js");

const fake = await startFakeJellyfin(0, 5);
const client = new JellyfinClient(fake.url, KEY);
const quiet = { info() {}, warn() {}, error() {} } as never;

// The clock can be moved, and every MediUX image is a plain one in its own color
const realNow = Date.now;
let skipped = 0;
Date.now = () => realNow() + skipped;
const HOUR = 3_600_000;
const today = () => new Date(Date.now()).toISOString().slice(0, 10);

const uuid = (n: string) => `${n.padEnd(8, "a")}-0000-4000-8000-000000000000`;
const img = (n: string) => ({ id: uuid(n), extension: "jpg" });
const link = (n: string) => `https://img.mediux.io/assets/original/${uuid(n)}.jpg`;
const sets: Record<string, any> = {};
const feed: Record<string, { id: number; updatedAt: string }[]> = {};
const asked: string[] = [];
let allowed = Infinity;
let copies = true;
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  if (url.startsWith(fake.url)) return realFetch(input, init);
  assert.match(url, /^https:\/\/(api|img)\.mediux\.io\//);
  if (allowed-- <= 0) return new Response("{}", { status: 429, headers: { "retry-after": "3600" } });
  if (url.endsWith("/config")) return Response.json({ data: { images: { areas: { assets: { jpg: copies } } } } });
  const [, size, image] = url.match(/(original|jpg)\/(\w+?)a*-/) ?? [];
  if (image) {
    asked.push(size === "jpg" ? `jpg:${image}` : image);
    if (size === "jpg" && image === "d") return new Response("", { status: 404 }); // like SVG artwork
    const [r, g, b] = [...image, "x", "x"].map((c) => (c.charCodeAt(0) * 7) % 255);
    const body = await sharp({ create: { width: 20, height: 30, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
    return new Response(new Uint8Array(body), { headers: { "content-type": "image/jpeg" } });
  }
  const at = new URL(url).pathname;
  asked.push(at.replace(/\d{4}-.*/, "day"));
  const day = at.match(/media-sets\/(.*)/)?.[1];
  if (day) return Response.json({ data: feed[day] ?? [], meta: { truncated: false } });
  return sets[at] ? Response.json({ data: sets[at] }) : new Response("{}", { status: 404 });
}) as typeof fetch;
const requests = async (run: () => Promise<unknown>) => {
  asked.length = 0;
  await run();
  return asked.join(" ");
};

await db.onServer("jellyfin", async () => {
  const show = (await client.allItems(id("lib-shows")))[0].ratingKey;
  const [s1, s2] = (await client.children(show)).map((s) => s.ratingKey);
  const source = (key: string, kind: "poster" | "art" = "poster") => db.getArtworkSources(key)[kind]?.image?.replace(/a*-.*/, "");

  // A long pause: what is left comes once it's over, and only that
  const yaml = `# https://mediux.io/sets/1\nshow-1399:\n  url_poster: ${link("1")}\n  url_background: ${link("2")}\n  seasons:\n    1:\n      url_poster: ${link("3")}\n`;
  allowed = 1;
  const [match] = await applyMediux(client, yaml);
  assert.match(match.error!, /by itself once it’s over/);
  assert.deepEqual([source(show), source(show, "art"), source(s1)], ["1", undefined, undefined]);
  assert.equal(db.listMediuxRetries().length, 2);
  allowed = Infinity;
  assert.equal(await requests(() => retryMediuxImages(client)), "", "not while the pause lasts");
  skipped += HOUR + 1000;
  assert.match(await requests(async () => assert.equal(await retryMediuxImages(client), 2)), /^(jpg:2 3|3 jpg:2)$/);
  assert.deepEqual([source(show, "art"), source(s1), db.listMediuxRetries().length], ["2", "3", 0]);
  // Something else picked in the meantime wins, and a title that's gone is dropped
  const waiting = { kind: "poster" as const, url: link("4"), sectionId: null, itemType: "movie", label: "x", originUrl: null };
  db.addMediuxRetry({ ...waiting, ratingKey: id("movie-1") });
  db.addMediuxRetry({ ...waiting, ratingKey: id("gone") });
  db.recordArtworkSource(id("movie-1"), "poster", "upload", "Uploaded file");
  assert.equal(await retryMediuxImages(client), 0);
  assert.equal(db.listMediuxRetries().length, 0);

  // A followed set gains a season poster, and title cards nobody asked for
  const titled = (n: number, title: string, poster: string, more = {}) => ({ id: n, title, poster: img(poster), ...more });
  const set = (n: number, more: object) => ({ id: n, title: "Set", creator: { username: "someone" }, language: "en", downloadCount: 1, updatedAt: new Date(Date.now()).toISOString(), ...more });
  const showSet = (poster: string, one: string, two: string) =>
    set(1, {
      show: titled(1399, "Show 0", poster, {
        backdrop: img("2"),
        seasons: [
          { seasonNumber: 1, poster: img(one), episodes: [{ episodeNumber: 1, titlecard: img("9") }] },
          { seasonNumber: 2, poster: img(two) },
        ],
      }),
    });
  const check = () => requests(() => checkMediuxFeed(client, quiet));
  const changed = (...ids: number[]) => ((feed[today()] ??= []).push(...ids.map((n) => ({ id: n, updatedAt: new Date(Date.now()).toISOString() }))));
  await rememberMediuxSet(client, show, "show", yaml);
  sets["/show-set/1"] = showSet("1", "3", "5");
  assert.equal(await check(), "", "off means off");
  db.setAppSetting(db.serverKey("mediux_autosync"), "true");
  assert.match(await check(), /^(\/feeds\/media-sets\/day )+\/show-set\/1 5$/);
  assert.deepEqual([source(s2), db.listActivityEvents()[0].title], ["5", "Show 0"]);
  assert.equal(await check(), "", "once a day");
  skipped += 25 * HOUR;
  assert.match(await check(), /^(\/feeds\/media-sets\/day ?)+$/, "and only the feed when nothing changed");

  // Replaced artwork waits for the switch, and never overrules a poster you changed yourself
  skipped += 25 * HOUR;
  sets["/show-set/1"] = showSet("6", "7", "8");
  changed(1);
  assert.match(await check(), /day \/show-set\/1$/);
  assert.deepEqual([source(show), source(s1), source(s2)], ["1", "3", "5"]);
  const own = await sharp({ create: { width: 20, height: 30, channels: 3, background: "red" } }).jpeg().toBuffer();
  await client.uploadArtwork(s1, "poster", own, "image/jpeg"); // on the server itself
  db.recordArtworkSource(s2, "poster", "upload", "Uploaded file"); // in MetaMagic
  db.setAppSetting(db.serverKey("mediux_replace"), "true");
  assert.equal(await check(), "6", "right away, not tomorrow");
  assert.deepEqual([source(show), source(s1), db.getArtworkSources(s2).poster?.source], ["6", "3", "upload"]);

  // A file picked in Plex itself, where the set had nothing until now
  const bare = id("movie-3");
  const key = client.selectedPoster;
  const late = `1003:\n  url_poster: ${link("e")}\n`;
  client.selectedPoster = async () => "upload://posters/mine";
  await applyMediux(client, late, undefined, "all", { update: true });
  assert.equal(source(bare), undefined);
  client.selectedPoster = key;
  await applyMediux(client, late, undefined, "all", { update: true });
  assert.equal(source(bare), "e");

  // Title cards come as JPG copies, or as the original where there is no copy
  const cards = (...n: string[]) => `show-1399:\n  seasons:\n    1:\n      episodes:\n${n.map((c, i) => `        ${i + 1}:\n          url_poster: ${link(c)}\n`).join("")}`;
  assert.equal(await requests(() => applyMediux(client, cards("c", "d"))), "jpg:c jpg:d d");
  assert.equal(await requests(() => applyMediux(client, cards("c", "d"))), "", "in place");
  copies = false; // MediUX says when it has none
  skipped += HOUR;
  assert.equal(await requests(() => applyMediux(client, cards("f"))), "f");

  // A deleted set changes nothing, and a pause only puts the check off
  const remembered = db.getMediuxWatch(show)!.yaml;
  skipped += 25 * HOUR;
  delete sets["/show-set/1"];
  changed(1);
  allowed = 1;
  await assert.rejects(checkMediuxFeed(client, quiet), /fewer requests/);
  allowed = Infinity;
  skipped += HOUR + 1000;
  assert.match(await check(), /day \/show-set\/1$/);
  assert.deepEqual([source(show), db.getMediuxWatch(show)!.yaml], ["6", remembered]);

  // A collection pasted with bare ids, from a set for another title and from its own
  const saga = (await client.createCollection(MOVIES, "movie", "My saga", [id("movie-0"), id("movie-1")])).ratingKey;
  const pasted = (n: number) => `# https://mediux.pro/sets/${n}\ncollections:\n  My saga:\n    url_poster: ${link("1")}\n1000:\n  url_poster: ${link("2")}\n`;
  const films = { movies: [titled(1000, "Movie 000", "2"), titled(1002, "Movie 002", "b"), titled(5555, "Not owned", "c")] };
  sets["/collection-set/2"] = set(2, { collection: titled(78, "Another", "d", films) });
  sets["/collection-set/3"] = set(3, { collection: titled(77, "Saga Collection", "1", films) });
  for (const n of [2, 3]) {
    db.upsertMediuxWatch({ ratingKey: saga, type: "collection", title: "My saga", tmdbId: "77", yaml: pasted(n), setUrl: "x" });
    skipped += 25 * HOUR;
    assert.match(await check(), n === 2 ? /\/collection-set\/2$/ : /\/collection-set\/3 b$/);
  }
  assert.deepEqual([source(id("movie-2")), db.getArtworkSources(saga).poster], ["b", undefined]);
  assert.match(db.getMediuxWatch(saga)!.yaml, /^# https:\/\/mediux.io\/sets\/3\n[^]*movie-5555:/, "remembered for when it arrives");
});

fake.close();
console.log("MediUX pauses and set changes OK");
process.exit(0);
