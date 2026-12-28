/**
 * Runs the Jellyfin client, and badges on top of it, against a small fake server.
 *
 *   pnpm --filter @metamagic/api check:jellyfin
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { startFakeJellyfin, id, KEY, MOVIES, SHOWS } from "./fake-jellyfin.js";

process.env.CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "metamagic-check-"));
const { encrypt } = await import("../src/crypto.js");

// 1.0 had one connection. It has to survive the update to two.
const old = new Database(path.join(process.env.CONFIG_DIR, "metamagic.db"));
old.exec(`CREATE TABLE plex_connection (id INTEGER PRIMARY KEY CHECK (id = 1), url TEXT NOT NULL, token_enc TEXT NOT NULL,
    server_name TEXT, machine_identifier TEXT, server_version TEXT, updated_at INTEGER NOT NULL, kind TEXT NOT NULL DEFAULT 'plex');
  INSERT INTO plex_connection VALUES (1, 'http://old', '${encrypt("old token")}', 'Old', 'm', '1', 1, 'jellyfin');
  CREATE TABLE app_settings (key TEXT PRIMARY KEY, value_enc TEXT NOT NULL);
  INSERT INTO app_settings VALUES ('mediux_autosync', '${encrypt("true")}')`);
old.close();

const { JellyfinClient } = await import("../src/jellyfin.js");
const { PlexClient } = await import("../src/plex.js");
const db = await import("../src/db.js");
const overlays = await import("../src/overlays.js");
const { eachServer, plexClient } = await import("../src/client-store.js");
const { mediuxAutoSyncEnabled } = await import("../src/mediux-sync.js");

const kept = db.getConnection();
assert.deepEqual([kept?.kind, kept?.url, kept?.token], ["jellyfin", "http://old", "old token"]);
// Each server has its own switches, and 1.0's belonged to the server it had
assert.deepEqual((["jellyfin", "plex"] as const).map((k) => db.onServer(k, mediuxAutoSyncEnabled)), [true, false]);
db.deleteConnection("jellyfin");
assert.equal(db.getConnection(), null);

const fake = await startFakeJellyfin(0);
const client = new JellyfinClient(fake.url, KEY);
const film = id("movie-0");

// Connecting
assert.deepEqual(await client.identity(), { kind: "jellyfin", name: "Fake", machineIdentifier: id("server"), version: "12.4.0" });
await assert.rejects(new JellyfinClient(fake.url, "wrong").identity(), /rejected the API key/);
await assert.rejects(new JellyfinClient("http://127.0.0.1:9", KEY).identity(), /Could not reach Jellyfin/);

// Libraries and filters
const sections = await client.sections();
assert.deepEqual(sections.map((s) => [s.id, s.type]), [[MOVIES, "movie"], [SHOWS, "show"]]);
const all = await client.allItems(MOVIES);
assert.equal(new Set(all.map((i) => i.ratingKey)).size, 620);
const page = (q: object) => client.sectionItems(MOVIES, { offset: 0, limit: 50, ...q });
assert.equal((await page({ search: "movie 01" })).totalSize, 10);
const choices = await client.filterChoices(sections[0], "genre");
assert.equal(choices.length, 2, "no genres that only episodes have");
const [drama] = choices;
assert.equal((await page({ genre: drama.id })).totalSize, 310);
assert.equal((await page({ unwatched: true })).totalSize, 620 - 207);
assert.equal((await page({ addedWithinDays: 30 })).totalSize, 30);
assert.equal((await page({ addedWithinDays: 600, offset: 550 })).items.length, 50, "reads on past one page");
const newest = await page({ addedWithinDays: 30, sort: "year:desc" });
assert.equal(newest.items[0].year, 1989);
assert.ok((await client.contentMarker(sections[0])).startsWith("620:"));

// What a title looks like
const movie = await client.item(film);
assert.deepEqual(
  [movie.type, movie.videoResolution, movie.hdr, movie.audioCodec, movie.audioFormat, movie.audioChannels, movie.duration, movie.tmdbId, movie.viewCount],
  ["movie", "4k", "dv", "truehd", "atmos", 8, 7_200_000, "1000", 2],
);
assert.deepEqual([movie.audienceRating, movie.rating, movie.ratingImage], [5, 4, "rottentomatoes://image.rating.rotten"]);
const second = await client.item(id("movie-1"));
assert.deepEqual([second.videoResolution, second.hdr, second.audioCodec, second.audioProfile], ["1080", undefined, "dca", "ma"]);
assert.equal((await client.items(all.slice(0, 350).map((i) => i.ratingKey))).length, 350);
const [season] = await client.children(id("show-0"));
assert.deepEqual([season.type, season.index, season.leafCount, season.parentRatingKey], ["season", 1, 2, id("show-0")]);
const [episode] = await client.children(season.ratingKey);
assert.deepEqual([episode.type, episode.parentRatingKey], ["episode", season.ratingKey]);

// An edit changes what was asked and nothing else
const before = JSON.parse(JSON.stringify(fake.items.get(film)));
assert.equal(await client.editItem(movie, { title: "New", addLabels: ["Keep"], removeGenres: ["drama"] }), true);
assert.deepEqual(fake.items.get(film), { ...before, Name: "New", Tags: ["Keep"], Genres: [], LockedFields: ["Name", "Tags", "Genres"] });
assert.equal(await client.editItem(movie, { title: "New", addLabels: ["keep"] }), false);

// Pictures
const color = (background: string, width = 1920, height = 1080) =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
for (const c of ["red", "blue"]) await client.uploadArtwork(film, "art", await color(c), "image/png");
assert.ok(fake.pictures.get(`${film}/Backdrop`)![0].body.equals(await color("blue")), "the newest background comes first");
const [current, remote] = await client.listArtwork(film, "poster");
assert.ok(current.selected && remote.key.startsWith("https://"));
await client.setArtwork(film, "poster", current.key);
await assert.rejects(client.setArtwork(film, "poster", "1-1x1"), { status: 404 });
assert.ok(client.imageUrl(movie.thumb!, 300, 450).startsWith(`${fake.url}/Items/${film}/Images/Primary?tag=`));
for (const bad of ["/Users", `/Items/${film}/Images/../../../Users`, `/Items/${film}/Images/Primary/../../Download`, "/Items/1/Images/Primary"]) {
  assert.throws(() => client.imageUrl(bad, 300, 450), { status: 400 }, bad);
}

// Badges go on once, survive a file that only got a new date, and come off again
const poster = () => fake.pictures.get(`${film}/Primary`)![0];
const original = poster().body;
const preset = db.createOverlayPreset({
  name: "Check",
  style: "onyx",
  bar: "bottom",
  badges: [{ type: "resolution", position: "top-left", scale: 1, color: "#111827" }, { type: "hdr", position: "top-right", scale: 1, color: "#111827" }],
});
const run = () => overlays.applyOverlays(client, preset, MOVIES, [film]);
assert.equal((await run()).applied, 1);
const badged = poster().body;
assert.ok(!badged.equals(original));
assert.equal((await run()).current, 1);
poster().at++;
assert.ok((await client.item(film)).thumb !== movie.thumb);
await run();
assert.ok(poster().body.equals(badged), "no badges on top of badges");
assert.deepEqual(await overlays.restoreAll(client, [film]), { restored: 1, failed: 0 });
assert.ok(poster().body.equals(original), "restore puts the very same file back");

// A new poster keeps the title's badges, whatever came first
const plain = async (background: string) => sharp({ create: { width: 1000, height: 1500, channels: 3, background } }).jpeg().toBuffer();
/** The poster's lower half has no badges, so its color says which picture is underneath. */
const shows = async (background: string) => {
  const { data } = await sharp(poster().body).extract({ left: 500, top: 1200, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  const { data: wanted } = await sharp(await plain(background)).extract({ left: 500, top: 1200, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  return [...data].every((v, i) => Math.abs(v - wanted[i]) < 12);
};
const pick = async (background: string) => {
  const picture = await plain(background);
  await overlays.replacePoster(client, film, () => client.uploadArtwork(film, "poster", picture, "image/jpeg"));
  return poster().body.equals(picture);
};
assert.equal(await pick("teal"), true, "a title without badges just gets the poster");
await run();
assert.deepEqual([await pick("maroon"), await shows("maroon")], [false, true]);
const kept2 = poster().body;
await overlays.replacePoster(client, film, async () => client.setArtwork(film, "poster", (await client.selectedPoster(film))!));
assert.ok(poster().body.equals(kept2), "picking the poster in use again doesn't stack badges");
// Two picks in a row: the last one wins, with badges
const [navy, olive] = [await plain("navy"), await plain("olive")];
const set = (picture: Buffer) => overlays.replacePoster(client, film, () => client.uploadArtwork(film, "poster", picture, "image/jpeg"));
await Promise.all([set(navy), set(olive)]);
assert.deepEqual([await shows("olive"), poster().body.equals(olive)], [true, false]);
// Titles drawn before 1.1.1 didn't note their preset
db.saveOverlayState(film, { ...db.getOverlayState(film)!, presetId: undefined });
assert.deepEqual([await pick("teal"), await shows("teal"), db.getOverlayState(film)!.presetId], [false, true, preset.id]);
// The upload of the badges fails: the poster is still set, and the hourly look finishes the job
const upload = client.uploadArtwork.bind(client);
let uploads = 0;
client.uploadArtwork = (...a) => (++uploads === 2 ? Promise.reject(new Error("down")) : upload(...a));
assert.equal(await pick("maroon"), true);
client.uploadArtwork = upload;
db.saveConnection({ kind: "jellyfin", url: fake.url, token: KEY, serverName: "Fake", machineIdentifier: "x", serverVersion: "12" });
assert.deepEqual(db.listMissingBadges(), [film]);
await overlays.runAutoOverlays(client, console as never, { now: true });
assert.deepEqual([db.listMissingBadges(), poster().body.equals(await plain("maroon")), await shows("maroon")], [[], false, true]);
// Restored: from now on a new poster stays plain
await overlays.restoreAll(client, [film]);
assert.ok(poster().body.equals(await plain("maroon")));
assert.equal(await pick("teal"), true);

// The scores Jellyfin doesn't have come from MDBList, once per title and only with a key
const realFetch = globalThis.fetch;
const sent: { url: string; body: any }[] = [];
let limit = false;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  if (!/mdblist|discord/.test(url)) return realFetch(input, init);
  const body = JSON.parse(init.body);
  sent.push({ url, body });
  if (limit) return new Response("{}", { status: 429 });
  if (url.includes("discord")) return new Response(null, { status: 204 });
  return Response.json(
    body.ids.filter((n: number) => n !== 1001).map((n: number) => ({ id: n, ids: { tmdb: n }, ratings: [{ source: "imdb", value: 7.9 }, { source: "tomatoes", value: 12 }, { source: "popcorn", value: n === 1000 ? 91 : 40 }] })),
  );
}) as typeof fetch;
const scored = db.createOverlayPreset({ name: "Scores", style: "onyx", bar: "bottom", badges: [{ type: "rating", value: "rt-audience", position: "top-left", scale: 1, color: "#111827" }] });
const scoresOf = async () => {
  const items = await client.items([film, id("movie-1"), id("movie-2")]);
  await overlays.addMissingScores(client, scored, items);
  return items.sort((a, b) => Number(a.tmdbId) - Number(b.tmdbId)).map((i) => overlays.badgeLabel(scored.badges[0], i));
};
assert.deepEqual([await scoresOf(), sent.length], [[undefined, undefined, undefined], 0]);
const audience = () => overlays.applyOverlays(client, scored, MOVIES, [film, id("movie-1")]);
assert.equal((await audience()).skipped, 2);
db.setAppSetting("mdblist_api_key", "a key");
limit = true;
await assert.rejects(audience(), /limit for today/);
limit = false;
sent.length = 0;
assert.deepEqual(await scoresOf(), ["★ 9.1", undefined, "★ 4.0"]);
assert.deepEqual(await scoresOf(), ["★ 9.1", undefined, "★ 4.0"]);
assert.deepEqual([sent.length, sent[0].body.ids.length, sent[0].url.split("?")[0]], [1, 3, "https://api.mdblist.com/tmdb/movie/"]);
assert.deepEqual([(await audience()).applied, (await audience()).current], [1, 2], "a key added later brings the badge");
await overlays.restoreAll(client, [film]);

// Discord messages say which server they're about, and one of the two can be switched off
const { notifyActivityEvent, sendTestNotification } = await import("../src/notify.js");
db.saveConnection({ kind: "plex", url: fake.url, token: KEY, serverName: "Fake", machineIdentifier: "x", serverVersion: "12" });
db.setAppSetting("discord_webhook_url", "https://discord.com/api/webhooks/check");
const news = async () => {
  sent.length = 0;
  for (const kind of ["plex", "jellyfin"] as const) {
    await db.onServer(kind, () => notifyActivityEvent({ id: 0, ts: Date.now(), kind: "download-request", title: "x", status: "ok" }));
  }
  await sendTestNotification("https://discord.com/api/webhooks/check");
  return sent.map(({ body: { embeds: [e] } }) => e.author?.name ?? e.description.match(/News from (.+?) will/)[1]);
};
assert.deepEqual(await news(), ["Plex", "Jellyfin", "Plex and Jellyfin"]);
db.setAppSetting("discord_servers", JSON.stringify({ plex: false }));
assert.deepEqual(await news(), ["Jellyfin", "Jellyfin"]);
db.setAppSetting("discord_webhook_url", "");
db.deleteConnection("plex");
db.deleteConnection("jellyfin");
globalThis.fetch = realFetch;

// Backups of the other server's posters must outlive a switch
fs.writeFileSync(path.join(process.env.CONFIG_DIR, "originals", "123.bin"), original);
db.recordOriginalArtwork("123", "123.bin", "image/jpeg", "key");
db.saveOverlayState("123", { hash: "h", thumb: "/library/metadata/123/thumb/1", poster: "p" });
assert.deepEqual(await overlays.restoreAll(client, ["123"]), { restored: 0, failed: 1 });
assert.ok(db.getOriginalArtwork("123"), "kept: a Plex poster isn't gone, only elsewhere");
await assert.rejects(new PlexClient(fake.url, "t").item(film), { status: 400 });

const connected = { url: fake.url, token: KEY, serverName: "Fake", machineIdentifier: "x", serverVersion: "12" };
overlays.setAutoOverlay("1", preset.id);
overlays.setAutoOverlay(MOVIES, preset.id);
db.saveConnection({ kind: "jellyfin", ...connected });
db.saveConnection({ kind: "plex", ...connected, url: "http://127.0.0.1:9" });
assert.deepEqual([db.connectedServers(), db.currentServer()], [["plex", "jellyfin"], "plex"]);

// Both at once: each only sees its own, also after something else ran in between
const pause = () => new Promise((r) => setTimeout(r, 5));
await Promise.all(
  ([["jellyfin", MOVIES, 0], ["plex", "1", 1]] as const).map(([kind, section, originals]) =>
    db.onServer(kind, async () => {
      for (let i = 0; i < 3; i++, await pause()) {
        assert.equal(plexClient()?.kind, kind);
        assert.deepEqual(overlays.autoOverlays().map((a) => a.sectionId), [section]);
        assert.equal(db.countOriginalArtwork(), originals);
      }
    }),
  ),
);
// Background work gets to both, even when the first one fails
const visited: string[] = [];
const errors: unknown[] = [];
await eachServer({ error: (e: unknown) => errors.push(e) } as never, async (c) => {
  visited.push(c.kind);
  await c.sections();
});
assert.deepEqual([visited, errors.length], [["plex", "jellyfin"], 1]);
// A removed preset is dropped for both, and a disconnected server never turns into the other one
overlays.overlayPresetChanged(preset.id, true);
for (const kind of ["plex", "jellyfin"] as const) assert.equal(db.onServer(kind, overlays.autoOverlays).length, 0);
db.deleteConnection("jellyfin");
assert.equal(db.onServer("jellyfin", plexClient), null);
assert.equal(plexClient()?.kind, "plex");

// Collections can be read, not changed
assert.equal((await client.collections()).length, 1);
await assert.rejects(client.deleteCollection(), /can't change collections on Jellyfin yet/);

assert.ok(!fake.requests.some((r) => r.startsWith("DELETE")), "a DELETE would remove files");
assert.ok(!fake.requests.some((r) => /good|wrong/i.test(r)), "the key never goes into an address");
fake.close();
console.log(`Jellyfin client OK (${fake.requests.length} requests)`);
process.exit(0);
