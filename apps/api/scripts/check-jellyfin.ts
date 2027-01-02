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
// and its own Activity
db.onServer("plex", () => db.recordActivityEvent({ kind: "overlay-apply", title: "on Plex", status: "ok" }));
assert.deepEqual((["jellyfin", "plex"] as const).map((k) => db.onServer(k, () => db.listActivityEvents().length)), [0, 1]);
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

const realFetch = globalThis.fetch;

// A MediUX image that is already in place isn't downloaded again
const { applyMediux } = await import("../src/mediux.js");
const downloads: string[] = [];
const art: Record<string, Buffer> = { a: await plain("gold"), b: await color("green"), c: await plain("purple") };
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input);
  if (!/mediux|elsewhere/.test(url)) return realFetch(input, init);
  if (url.endsWith("/config")) return Response.json({ data: {} }); // no JPG copies
  downloads.push(url.replace(/.*\/(\w).*/, "$1"));
  return new Response(new Uint8Array(art[downloads.at(-1)!]), { headers: { "content-type": "image/jpeg" } });
}) as typeof fetch;
const image = (n: string, host = "img.mediux.io") => `https://${host}/assets/original/${n}aaaaaaa-0000-4000-8000-000000000000.jpg`;
const applied = async (posterUrl: string, name = "movie-1000") => {
  downloads.length = 0;
  const [match] = await applyMediux(client, `# https://mediux.io/sets/1\n${name}:\n  url_poster: ${posterUrl}\n  url_background: ${image("b")}\n`);
  assert.deepEqual([match.applied, match.error], [true, undefined]);
  return downloads.join("");
};
assert.deepEqual([await applied(image("a")), await applied(image("a"))], ["ab", ""]);
assert.equal(fake.pictures.get(`${film}/Backdrop`)!.length, 3, "a background isn't added twice");
assert.equal(await applied(image("a").replace("img.mediux.io/assets/original", "api.mediux.pro/assets")), "", "an old link to the same image");
await run();
assert.deepEqual([await applied(image("a")), await shows("gold"), poster().body.equals(art.a)], ["", true, false], "nor when it has badges");
assert.deepEqual([await applied(image("c")), await shows("purple"), await applied(image("c"))], ["c", true, ""], "another image is");
await client.uploadArtwork(film, "poster", await plain("gray"), "image/jpeg");
assert.deepEqual([await applied(image("c")), await shows("purple")], ["c", true], "and one that was replaced on the server");
assert.deepEqual([await applied(image("a", "elsewhere.example")), await applied(image("a", "elsewhere.example"))], ["a", "a"], "other sites can change what is behind a link");
await overlays.restoreAll(client, [film]);
globalThis.fetch = realFetch;

// The scores Jellyfin doesn't have come from MDBList, once per title and only with a key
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

// Discord messages say which server they're about, in its color, and one of the two can be switched off
const { notifyActivityEvent, sendTestNotification } = await import("../src/notify.js");
db.saveConnection({ kind: "plex", url: fake.url, token: KEY, serverName: "Fake", machineIdentifier: "x", serverVersion: "12" });
db.setAppSetting("discord_webhook_url", "https://discord.com/api/webhooks/check");
const news = async () => {
  sent.length = 0;
  for (const kind of ["plex", "jellyfin"] as const) {
    await db.onServer(kind, () => notifyActivityEvent({ id: 0, ts: Date.now(), kind: "download-request", title: "x", status: "ok" }));
  }
  await sendTestNotification("https://discord.com/api/webhooks/check");
  return sent.map(({ body: { embeds: [e] } }) => [e.author?.name ?? e.description.match(/News from (.+?) will/)[1], e.color.toString(16)].join());
};
assert.deepEqual(await news(), ["Plex,e5a00d", "Jellyfin,a4dc", "Plex and Jellyfin,ffffff"]);
db.setAppSetting("discord_servers", JSON.stringify({ plex: false }));
assert.deepEqual(await news(), ["Jellyfin,a4dc", "Jellyfin,ffffff"]);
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

// Collections: made, filled, ordered and deleted
const movieIds = (...numbers: number[]) => numbers.map((n) => id(`movie-${n}`));
const inside = async (key: string) => (await client.collectionChildren(key)).map((c) => c.ratingKey);
const made = await client.createCollection(MOVIES, "movie", "Mine: all", movieIds(5, 3, 4));
assert.deepEqual((await client.collections()).map((c) => [c.title, c.childCount, c.smart]), [["Mine: all", 3, undefined], ["Movie Collection", 2, undefined]]);
assert.deepEqual(await inside(made.ratingKey), movieIds(3, 4, 5), "by release date, like Jellyfin does");
await assert.rejects(client.createCollection(MOVIES, "movie", "mine? ALL", movieIds(1)), { status: 409 }, "the same folder");
await client.editItem(await client.item(made.ratingKey), { title: "Renamed" });
await assert.rejects(client.createCollection(MOVIES, "movie", "Mine: all", movieIds(1)), /Renamed” was called that before/);
await client.addToCollection(made.ratingKey, movieIds(9, 8));
await client.removeFromCollection(made.ratingKey, id("movie-4"));
await client.setCollectionOrder(made.ratingKey, movieIds(9, 1, 5));
assert.deepEqual(await inside(made.ratingKey), movieIds(9, 5, 3, 8), "the ones asked for first, the rest behind");
assert.deepEqual((await client.collectionDisplay(made.ratingKey)).sort, "custom");
const asked = fake.requests.length;
await client.setCollectionOrder(made.ratingKey, movieIds(9, 5));
assert.ok(!fake.requests.slice(asked).some((r) => /^(POST|DELETE)/.test(r)), "already in order: nothing moves");
await client.setCollectionDisplay(made.ratingKey, { sort: "alpha" });
assert.deepEqual(await inside(made.ratingKey), movieIds(3, 5, 8, 9));
await assert.rejects(client.setCollectionDisplay(made.ratingKey, { home: true }), { status: 400 });
assert.deepEqual((await client.withCollections([await client.item(id("movie-9"))]))[0].collections?.map((c) => c.tag), ["Renamed"]);
assert.deepEqual((await client.withCollections(await client.items(movieIds(0, 2, 9)))).map((i) => i.collections?.length), [1, undefined, 1]);
const big = await client.createCollection(MOVIES, "movie", "Big", all.slice(0, 250).map((i) => i.ratingKey));
assert.equal((await inside(big.ratingKey)).length, 250);

// Reordering that breaks off halfway loses nothing
await client.setCollectionDisplay(made.ratingKey, { sort: "custom" });
const post = (client as any).link.bind(client);
(client as any).link = () => Promise.reject(new Error("down"));
await assert.rejects(client.setCollectionOrder(made.ratingKey, movieIds(8, 3)));
assert.equal(fake.items.get(made.ratingKey)!.links.length < 4, true, "it did break off");
fake.failing.links = true;
(client as any).link = post;
await assert.rejects(client.setCollectionOrder(made.ratingKey, movieIds(8, 3)), { status: 409 });
fake.failing.links = false;
await client.collections();
assert.deepEqual([...(await inside(made.ratingKey))].sort(), movieIds(3, 5, 8, 9).sort());
assert.equal(db.listMoves().length, 0);

// Smart ones, which MetaMagic fills itself
const { smartQuery } = await import("../src/smart-query.js");
const { refillSmartCollections } = await import("../src/smart.js");
const [moviesLib, showsLib] = sections;
const finds = async (section: typeof moviesLib, filter: object) =>
  (await client.filteredItems(section.id, smartQuery(section.type, { sort: "title", ...filter }), 1000)).total;
const pickId = async (field: "director" | "actor" | "country", name: string) =>
  (await client.filterChoices(moviesLib, field)).find((c) => c.title === name)!.id;
const [dramaId, comedyId] = choices.map((c) => c.id);
const counts = {
  all: await finds(moviesLib, {}),
  bothGenres: await finds(moviesLib, { genre: [dramaId, comedyId] }),
  allGenres: await finds(moviesLib, { genre: [dramaId, comedyId], allGenres: true }),
  country: await finds(moviesLib, { country: [await pickId("country", "France")] }),
  director: await finds(moviesLib, { director: [await pickId("director", "Director 0")] }),
  directorAndGenre: await finds(moviesLib, { director: [await pickId("director", "Director 0")], genre: [dramaId] }),
  actor: await finds(moviesLib, { actor: [await pickId("actor", "Somebody")] }),
  rated: await finds(moviesLib, { contentRating: ["PG-13"] }),
  otherRating: await finds(moviesLib, { contentRating: ["R"] }),
  uhd: await finds(moviesLib, { resolution: ["4k"] }),
  hdr: await finds(moviesLib, { hdr: true }),
  years: await finds(moviesLib, { yearFrom: 1960, yearTo: 1961 }),
  score: await finds(moviesLib, { minRating: 9.9 }),
  recent: await finds(moviesLib, { addedDays: 30 }),
  unwatched: await finds(moviesLib, { unwatched: true }),
  limited: await finds(moviesLib, { limit: 7 }),
  shows4k: await finds(showsLib, { resolution: ["4k"], hdr: true }),
  shows720: await finds(showsLib, { resolution: ["720"] }),
};
// The first film lost its genre further up.
assert.deepEqual(counts, {
  all: 620, bothGenres: 619, allGenres: 0, country: 62, director: 124, directorAndGenre: 61, actor: 620, rated: 620, otherRating: 0,
  uhd: 310, hdr: 310, years: 22, score: 12, recent: 30, unwatched: 413, limited: 7, shows4k: 1, shows720: 0,
});
const top = await client.createSmartCollection(moviesLib, "Newest", smartQuery("movie", { sort: "added", limit: 5 }));
assert.deepEqual(await inside(top.ratingKey), movieIds(0, 1, 2, 3, 4));
assert.deepEqual((await client.collections()).filter((c) => c.smart).map((c) => [c.title, c.sectionId]), [["Newest", MOVIES]]);
await assert.rejects(client.addToCollection(top.ratingKey, movieIds(9)), /smart collection/);
await assert.rejects(client.smartQueryOf(made.ratingKey), { status: 400 });
// A film arrives, somebody adds another by hand: the next look puts both right
fake.items.set(id("new"), { ...fake.items.get(film)!, Id: id("new"), Name: "New", DateCreated: new Date().toISOString() });
fake.items.get(top.ratingKey)!.links.push(id("movie-50"));
await refillSmartCollections(client, console as never, true);
assert.deepEqual(await inside(top.ratingKey), [id("new"), ...movieIds(0, 1, 2, 3)]);
fake.items.delete(id("new"));
const mix = smartQuery("movie", { sort: "random", limit: 5 });
assert.deepEqual((await client.filteredItems(MOVIES, mix, 5)).items, (await client.filteredItems(MOVIES, mix, 5)).items, "the same mix all day");

// Deleting: only what Jellyfin made itself, and never a film
const filmsBefore = [...fake.items.values()].filter((i) => i.Type === "Movie").length;
const folder = fake.newSet("On disk", [], "/media/movies/On disk [boxset]");
fake.items.set(id("inside"), { ...fake.items.get(film)!, Id: id("inside"), parent: folder });
await assert.rejects(client.deleteCollection(folder), /could delete the titles in it/);
await assert.rejects(client.deleteCollection(film), { status: 400 });
for (const key of [made.ratingKey, top.ratingKey, big.ratingKey]) await client.deleteCollection(key);
assert.deepEqual([(await client.collections()).map((c) => c.title), db.listSmartQueries().size], [["Movie Collection", "On disk"], 0]);
assert.equal([...fake.items.values()].filter((i) => i.Type === "Movie").length, filmsBefore + 1);
fake.items.delete(folder);
fake.items.delete(id("inside"));

// Each server has its own automations and rules
const automations = await import("../src/automations.js");
db.onServer("jellyfin", () => automations.setChartAutomation({ enabled: true, charts: [], showOnHome: true }));
assert.deepEqual((["plex", "jellyfin"] as const).map((k) => db.onServer(k, automations.presetAutomationsAnyEnabled)), [false, true]);
const rule = (sectionId: string) =>
  db.createRule({ name: sectionId, enabled: true, requireApproval: false, sectionId, source: { kind: "tmdb-keyword", keywordId: 1, keywordName: "x" }, collectionTitle: "X", addMatching: true, removeStrays: false, keepOrder: false, schedule: "daily" });
for (const section of ["1", MOVIES]) {
  const { id: ruleId } = rule(section);
  db.recordRun({ ruleId, ruleName: section, startedAt: 1, status: "applied", trigger: "manual", addedCount: 0, removedCount: 0, log: [] });
}
for (const [kind, section] of [["plex", "1"], ["jellyfin", MOVIES]] as const) {
  assert.deepEqual(db.onServer(kind, () => [db.listRules().map((r) => r.sectionId), db.listRuns().map((r) => r.ruleName)]), [[section], [section]]);
}

// The automations themselves, with TMDb's answers made up. A second library holds another copy of film 1.
const kids = id("lib-kids");
fake.libraries.push({ ItemId: kids, Name: "Kids", CollectionType: "movies" });
fake.items.set(id("copy"), { ...fake.items.get(id("movie-1"))!, Id: id("copy"), parent: kids });
const page1 = (...ids: number[]) => ({ total_pages: 1, results: ids.map((i) => ({ id: i, title: `T${i}`, release_date: "2000-01-01" })) });
let trending = page1(1005, 1001, 9, 1003);
const tmdb: Record<string, () => unknown> = {
  "/trending/movie/week": () => trending,
  "/search/keyword": () => ({ results: [{ id: 5, name: "christmas" }] }),
  "/discover/movie": () => page1(1001, 1010),
  "/collection/77": () => ({ id: 77, name: "Saga Collection", parts: page1(1001, 1002, 1011, 1700).results }),
  "/person/8/movie_credits": () => ({ cast: [1020, 1021].map((i) => ({ id: i, title: "x", order: 0 })) }),
};
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.host !== "api.themoviedb.org") return realFetch(input, init);
  const at = url.pathname.slice(2);
  const film = Number(at.match(/^\/movie\/(\d+)$/)?.[1]);
  if (film) {
    return Response.json({
      id: film,
      belongs_to_collection: [1001, 1002, 1011].includes(film) ? { id: 77, name: "Saga Collection" } : null,
      production_companies: [1020, 1021].includes(film) ? [{ id: 41, name: "Studio X" }] : [],
    });
  }
  const cast = Number(at.match(/^\/movie\/(\d+)\/credits$/)?.[1]);
  if (cast) return Response.json({ cast: [1001, 1002].includes(cast) ? [{ id: 9, name: "Анна", order: 0 }] : [] });
  return tmdb[at] ? Response.json(tmdb[at]()) : new Response("{}", { status: 404 });
};
db.setAppSetting("tmdb_api_key", "made up");
const quiet = { info() {}, error: (e: unknown) => assert.fail(JSON.stringify(e, Object.getOwnPropertyNames((e as { err: object }).err))) } as never;
const called = async (title: string) => (await client.collections()).filter((c) => c.title === title);
const holds = async (title: string) => inside((await called(title))[0].ratingKey);
await db.onServer("jellyfin", async () => {
  automations.setChartAutomation({ enabled: true, charts: ["trending-movie"], showOnHome: true });
  await automations.runChartAutomation(client, quiet);
  assert.deepEqual(await holds("Trending movies"), [id("movie-5"), id("movie-1"), id("copy"), id("movie-3")], "one for both libraries, in chart order");
  trending = page1(1003, 1005, 1006);
  await automations.runChartAutomation(client, quiet);
  assert.deepEqual(await holds("Trending movies"), movieIds(3, 5, 6));
  assert.equal((await called("Trending movies")).length, 1);

  automations.setSeasonalAutomation({ enabled: true, seasons: ["christmas"] });
  for (let runs = 0; runs < 2; runs++) await automations.runSeasonalAutomation(client, quiet);
  assert.deepEqual((await holds("Christmas")).sort(), [id("movie-1"), id("copy"), id("movie-10")].sort());

  automations.setActorAutomation({ enabled: true, actors: [{ personId: 8, name: "Lead", minMovies: 2, maxBilling: 3 }] });
  await automations.runActorAutomation(client, quiet);
  assert.deepEqual((await holds("Lead")).sort(), movieIds(20, 21).sort());

  automations.setFranchiseAutoCreate({ enabled: true, minMovies: 2 });
  for (let runs = 0; runs < 2; runs++) await automations.runFranchiseAutoCreate(client, quiet);
  assert.equal((await called("Saga Collection")).length, 1);
  const saga = (await called("Saga Collection"))[0].ratingKey;
  await client.removeFromCollection(saga, id("movie-11"));
  automations.setAutoAddExisting({ enabled: true, excludeRatingKeys: [] });
  await automations.runAutoAddExisting(client, quiet);
  assert.ok((await inside(saga)).includes(id("movie-11")), "the film that arrived later joins");

  // The scan finds an actor and a studio, and what you create shows up without another scan
  const { scanLibrary } = await import("../src/discover.js");
  const { getSuggestions } = await import("../src/actor-suggest.js");
  const have = async () => {
    const { actors, studios } = await getSuggestions(client);
    return [...actors, ...studios!].map((s) => [s.name, s.existingCollection]);
  };
  await client.createCollection(MOVIES, "movie", "Комедии", movieIds(40));
  await scanLibrary(client);
  assert.deepEqual(await have(), [["Анна", undefined], ["Studio X", undefined]], "another Cyrillic name isn't hers");
  const anna = await client.createCollection(MOVIES, "movie", "Анна", movieIds(1, 2));
  await client.createCollection(MOVIES, "movie", "Studio X", movieIds(20, 21));
  assert.deepEqual(await have(), [["Анна", "Анна"], ["Studio X", "Studio X"]]);
  // Her films are all one series, but her collection isn't that series
  await automations.runAutoAddExisting(client, quiet);
  assert.deepEqual(await inside(anna.ratingKey), movieIds(1, 2));
  // Radarr is asked once for the film of the series that's missing
  const arr = await import("../src/arr.js");
  arr.setArrConfig("radarr", { url: "http://radarr.test", apiKey: "made up", rootFolder: "/films", qualityProfileId: 1 });
  arr.setArrAutoRequest({ acknowledged: true, enabled: true });
  const asked: string[] = [];
  const answers = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (!url.startsWith("http://radarr.test")) return answers(input, init);
    asked.push(`${init?.method ?? "GET"} ${url.replace(/.*v3/, "")}`);
    return Response.json(init?.method ? {} : [{ title: "T1700" }]);
  };
  for (let runs = 0; runs < 2; runs++) {
    db.setAppSetting(db.serverKey("arr_auto_request_last"), "0");
    await automations.runAutoRequest(client, quiet);
  }
  globalThis.fetch = answers;
  assert.deepEqual(asked, ["GET /movie/lookup?term=tmdb:1700", "POST /movie"]);

  // A rule only takes out titles from its own library
  const { runRule } = await import("../src/rules.js");
  const both = await client.createCollection(MOVIES, "movie", "Followed", [id("copy"), id("movie-30")]);
  const { id: ruleId } = db.createRule({ ...db.listRules()[0], collectionTitle: "Followed", removeStrays: true, source: { kind: "tmdb-collection", tmdbCollectionId: 77, tmdbCollectionName: "Saga" } });
  const run = await runRule(client, db.listRules().find((r) => r.id === ruleId)!, "manual");
  assert.equal(run.status, "applied");
  assert.deepEqual((await inside(both.ratingKey)).sort(), [id("copy"), ...movieIds(1, 2, 11)].sort());
});
globalThis.fetch = realFetch;

const deleted = fake.requests.filter((r) => r.startsWith("DELETE /Items/"));
assert.equal(deleted.length, 3, "only the three collections");
assert.ok(!fake.requests.some((r) => /good|wrong/i.test(r)), "the key never goes into an address");
fake.close();
console.log(`Jellyfin client OK (${fake.requests.length} requests)`);
process.exit(0);
