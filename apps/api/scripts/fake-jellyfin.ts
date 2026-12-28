/**
 * The parts of Jellyfin 12's API that MetaMagic uses, for check-jellyfin.ts.
 * Where the real one is dangerous this one is too: an edit empties whatever it
 * isn't sent, images only arrive whole as base64, a second collection with the
 * same folder replaces the first, and deleting a folder deletes what's in it.
 */
import http from "node:http";
import crypto from "node:crypto";
import sharp from "sharp";

export const KEY = "good key";
export const id = (name: string) => crypto.createHash("md5").update(name).digest("hex");
export const MOVIES = id("lib-movies");
export const SHOWS = id("lib-shows");
const ADMIN = id("admin");
const DAY = 86_400_000;

type Item = Record<string, any>;
interface Picture {
  body: Buffer;
  type: string;
  at: number;
}

export async function startFakeJellyfin(
  port: number,
  movieCount = 620,
  poster?: (n: number) => Promise<Buffer>,
) {
  const items = new Map<string, Item>();
  const pictures = new Map<string, Picture[]>(); // "<id>/Primary"
  const requests: string[] = [];
  const failing = { links: false };
  const libraries = [
    { ItemId: MOVIES, Name: "Movies", CollectionType: "movies" },
    { ItemId: id("lib-music"), Name: "Music", CollectionType: "music" },
    { ItemId: SHOWS, Name: "TV", CollectionType: "tvshows" },
  ];
  const paint = (n: number, w = 1000, h = 1500) =>
    sharp({ create: { width: w, height: h, channels: 3, background: { r: (n * 37) % 255, g: (n * 91) % 255, b: 120 } } })
      .jpeg()
      .toBuffer();

  const add = async (n: number, item: Item, picture = true) => {
    items.set(item.Id, { Genres: [], Tags: [], LockedFields: [], LockData: false, ...item });
    if (!picture) return;
    const body = poster ? await poster(n) : await paint(n);
    pictures.set(`${item.Id}/Primary`, [{ body, type: "image/jpeg", at: 1 }]);
  };
  const genres = ["Drama", "Comedy"].map((Name) => ({ Id: id(`genre-${Name}`), Name }));
  for (let n = 0; n < movieCount; n++) {
    const uhd = n % 2 === 0;
    await add(n, {
      Id: id(`movie-${n}`),
      parent: MOVIES,
      Type: "Movie",
      Name: `Movie ${String(n).padStart(3, "0")}`,
      SortName: `movie ${String(n).padStart(3, "0")}`,
      ProductionYear: 1960 + (n % 60),
      Overview: `About film ${n}.`,
      Taglines: ["One of a kind"],
      CriticRating: 40 + (n % 60),
      CommunityRating: 5 + (n % 50) / 10,
      OfficialRating: "PG-13",
      RunTimeTicks: 72_000_000_000,
      DateCreated: new Date(Date.now() - (n + 0.5) * DAY).toISOString(),
      Genres: [genres[n % 2].Name],
      Studios: [{ Name: "Studio One", Id: id("studio") }],
      ProviderIds: { Tmdb: String(1000 + n), Imdb: `tt${n}` },
      PremiereDate: `${1960 + (n % 60)}-05-01T00:00:00Z`,
      ProductionLocations: n % 10 === 0 ? ["France", "Italy"] : ["Italy"],
      People: [
        { Name: "Somebody", Id: id("somebody"), Role: "Lead", Type: "Actor" },
        { Name: `Director ${n % 5}`, Id: id(`director-${n % 5}`), Type: "Director" },
        // Only acts in this one, which mustn't count as directing it.
        ...(n === 1 ? [{ Name: "Director 0", Id: id("director-0"), Type: "Actor" }] : []),
      ],
      UserData: { Played: n % 3 === 0, PlayCount: n % 3 === 0 ? 2 : 0 },
      MediaSources: [
        {
          Size: 5_000_000_000 + n,
          DefaultAudioStreamIndex: 2,
          MediaStreams: [
            { Type: "Video", Index: 0, Width: uhd ? 3840 : 1920, Height: uhd ? 1600 : 800, VideoRangeType: uhd ? "DOVIWithHDR10" : "SDR" },
            { Type: "Audio", Index: 1, Codec: "ac3", Channels: 6, AudioSpatialFormat: "None" },
            { Type: "Audio", Index: 2, Codec: uhd ? "truehd" : "dts", Profile: uhd ? undefined : "DTS-HD MA", Channels: 8, AudioSpatialFormat: uhd ? "DolbyAtmos" : "None" },
          ],
        },
      ],
    });
  }
  const show = id("show-0");
  await add(3, { Id: show, parent: SHOWS, Type: "Series", Name: "Show 0", SortName: "show 0", RecursiveItemCount: 4, ProviderIds: { Tmdb: "1399", Tvdb: "121361" }, DateCreated: new Date().toISOString() });
  for (const s of [1, 2]) {
    const season = id(`season-${s}`);
    await add(s, { Id: season, parent: show, Type: "Season", Name: `Season ${s}`, IndexNumber: s, SeriesId: show, ChildCount: 2 });
    for (const e of [1, 2]) {
      await add(e, { Id: id(`episode-${s}-${e}`), parent: season, Type: "Episode", Name: `Episode ${e}`, MediaSources: [{ MediaStreams: [{ Type: "Video", Width: 3840, Height: 2160, VideoRangeType: "HDR10" }] }], IndexNumber: e, SeriesId: show, SeasonId: season, DateCreated: new Date().toISOString() });
    }
  }
  const DATA = "/config/data/collections";
  const newSet = (name: string, links: string[], Path = `${DATA}/${name.replace(/[<>:"|?*\\/]/g, " ")} [boxset]`) => {
    const Id = id(`set-${Path.toLowerCase()}`);
    items.set(Id, { Genres: [], Tags: [], LockedFields: [], Id, parent: "sets", Type: "BoxSet", Name: name, SortName: name.toLowerCase(), Path, links });
    return Id;
  };
  const set0 = newSet("Movie Collection", [id("movie-0"), id("movie-1")]);
  await add(5, items.get(set0)!);

  // Like Jellyfin's, the tag follows the file's date as well.
  const tagOf = (p: Picture) => crypto.createHash("md5").update(p.body).update(String(p.at)).digest("hex");
  const dto = (i: Item, full: boolean, fields = "") => {
    const { parent: _parent, links, People, LockedFields, LockData, ...rest } = i;
    if (links) rest.ChildCount = links.length;
    // Only there when asked for.
    if (!full) for (const f of ["Path", "MediaSources", "ProductionLocations"]) if (!fields.includes(f)) delete rest[f];
    const primary = pictures.get(`${i.Id}/Primary`)?.[0];
    return {
      ...rest,
      ...(full ? { People, LockedFields, LockData } : {}),
      ImageTags: primary ? { Primary: tagOf(primary) } : {},
      BackdropImageTags: (pictures.get(`${i.Id}/Backdrop`) ?? []).map(tagOf),
    };
  };
  const under = (i: Item, parent: string): boolean =>
    i.parent === parent || (items.has(i.parent) && under(items.get(i.parent)!, parent));

  function query(q: URLSearchParams) {
    const get = (k: string) => q.get(k) ?? undefined;
    const ids = get("ids")?.split(",");
    const set = items.get(get("parentId") ?? "")?.links && items.get(get("parentId")!);
    let found = [...items.values()].filter(
      (i) =>
        (!ids || ids.includes(i.Id)) &&
        (!set || set.links.includes(i.Id)) &&
        (!get("personIds") || (i.People ?? []).some((p: Item) => get("personIds")!.split(",").includes(p.Id) && (!get("personTypes") || p.Type === get("personTypes")))) &&
        (!get("parentId") || !!set || (get("recursive") === "true" ? under(i, get("parentId")!) : i.parent === get("parentId"))) &&
        (!get("includeItemTypes") || i.Type === get("includeItemTypes")) &&
        (!get("searchTerm") || i.Name.toLowerCase().includes(get("searchTerm")!.toLowerCase())) &&
        (!get("years") || i.ProductionYear === Number(get("years"))) &&
        (get("isPlayed") !== "false" || !i.UserData?.Played) &&
        (!get("genreIds") || i.Genres.some((g: string) => get("genreIds")!.split(",").includes(id(`genre-${g}`)))),
    );
    const by = set && !q.has("sortBy") ? (set.DisplayOrder ?? "PremiereDate") : (get("sortBy") ?? "SortName").split(",")[0];
    if (by === "Default") found.sort((a, b) => set!.links.indexOf(a.Id) - set!.links.indexOf(b.Id));
    const flip = get("sortOrder") === "Descending" ? -1 : 1;
    found = found.sort((a, b) => ((a[by] ?? "") > (b[by] ?? "") ? 1 : (a[by] ?? "") < (b[by] ?? "") ? -1 : 0) * flip);
    const start = Number(get("startIndex") ?? 0);
    const limit = q.has("limit") ? Number(get("limit")) : Infinity;
    return { Items: found.slice(start, start + limit).map((i) => dto(i, false, get("fields"))), TotalRecordCount: found.length };
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString();
    requests.push(`${req.method} ${req.url}`);
    const send = (status: number, data?: unknown, type = "application/json") => {
      res.writeHead(status, { "Content-Type": type });
      res.end(data === undefined ? undefined : Buffer.isBuffer(data) ? data : JSON.stringify(data));
    };
    const image = url.pathname.match(/^\/Items\/([0-9a-f]{32})\/Images\/(Primary|Backdrop)(?:\/(\d+))?$/);
    if (image && req.method === "GET") {
      const p = pictures.get(`${image[1]}/${image[2]}`)?.[Number(image[3] ?? 0)];
      if (!p) return send(404);
      const w = Number(url.searchParams.get("fillWidth"));
      return send(200, w ? await sharp(p.body).resize(w, Number(url.searchParams.get("fillHeight"))).jpeg().toBuffer() : p.body, p.type);
    }
    if (url.pathname === "/") return send(200, Buffer.from("<html></html>"), "text/html");
    if (!req.headers.authorization?.includes(`Token="${encodeURIComponent(KEY)}"`)) return send(401);

    const [, root, key, part, type, index, last] = url.pathname.split("/");
    const item = items.get(key);
    const kinds = ["Primary", "Backdrop"];
    if (req.method === "GET") {
      if (url.pathname === "/System/Info") return send(200, { ServerName: "Fake", Id: id("server"), Version: "12.4.0", ProgramDataPath: "/config" });
      if (url.pathname === "/Users") return send(200, [{ Id: id("kid"), Policy: { IsAdministrator: false } }, { Id: ADMIN, Policy: { IsAdministrator: true } }]);
      if (url.pathname === "/Library/VirtualFolders")
        return send(200, libraries);
      if (url.pathname === "/Genres") {
        const episodes = url.searchParams.has("includeItemTypes") ? [] : [{ Id: id("genre-Game"), Name: "Game" }];
        return send(200, { Items: [...genres, ...episodes] });
      }
      if (url.pathname === "/Persons") {
        const type = url.searchParams.get("personTypes");
        const people = [...items.values()].flatMap((i) => i.People ?? []).filter((p: Item) => p.Type === type);
        return send(200, { Items: [...new Map(people.map((p: Item) => [p.Id, { Id: p.Id, Name: p.Name }])).values()] });
      }
      if (url.pathname === "/Items/Filters")
        return send(200, { OfficialRatings: [...new Set([...items.values()].flatMap((i) => i.OfficialRating ?? []))] });
      if (part === "Collections" && item)
        return send(200, { Items: [...items.values()].filter((i) => i.links?.includes(key)).map((i) => dto(i, false)) });
      if (url.pathname === "/Items") return req.url!.length > 8000 ? send(414) : send(200, query(url.searchParams));
      if (root === "Shows" && item) {
        const parent = part === "Episodes" ? url.searchParams.get("seasonId") : key;
        return send(200, { Items: [...items.values()].filter((i) => i.parent === parent).map((i) => dto(i, false)) });
      }
      if (root === "Items" && item && !part) return send(200, dto(item, true));
      if (root === "Items" && item && part === "RemoteImages")
        return send(200, { Images: [{ ProviderName: "TheMovieDb", Url: "https://image.example/full.jpg", ThumbnailUrl: "https://image.example/small.jpg" }] });
      if (root === "Items" && item && part === "Images") {
        const list = kinds.flatMap((k) =>
          (pictures.get(`${key}/${k}`) ?? []).map(async (p, n) => {
            const { width, height } = await sharp(p.body).metadata();
            return { ImageType: k, ImageIndex: k === "Backdrop" ? n : undefined, ImageTag: tagOf(p), Size: p.body.length, Width: width, Height: height };
          }),
        );
        return send(200, await Promise.all(list));
      }
    }
    const ids = url.searchParams.get("ids")?.split(",") ?? [];
    if (root === "Collections" && ids.some((i) => !items.has(i))) return send(500);
    if (req.method === "POST" && url.pathname === "/Collections") return send(200, { Id: newSet(url.searchParams.get("name")!, ids) });
    if (root === "Collections" && item?.links && part === "Items") {
      if (failing.links) return send(500);
      if (req.method === "POST") item.links.push(...ids.filter((i) => !item.links.includes(i)));
      if (req.method === "DELETE") item.links = item.links.filter((i: string) => !ids.includes(i));
      return send(204);
    }
    if (req.method === "DELETE" && root === "Items" && item && !part) {
      for (const i of [...items.values()]) if (i.Id === key || under(i, key)) items.delete(i.Id);
      return send(204);
    }
    if (req.method === "POST" && root === "Items" && item) {
      if (!part) {
        const { ImageTags: _i, BackdropImageTags: _b, ...sent } = JSON.parse(body);
        items.set(key, { Genres: item.Genres, Tags: item.Tags, LockedFields: item.LockedFields, ...sent, Id: key, parent: item.parent, ...(item.links && { links: item.links }), People: sent.People ?? item.People });
        return send(204);
      }
      const slot = `${key}/${type}`;
      const list = pictures.get(slot) ?? [];
      if (part === "Images" && last === "Index") {
        const to = Number(url.searchParams.get("newIndex"));
        [list[Number(index)], list[to]] = [list[to], list[Number(index)]];
        return send(204);
      }
      if (part === "Images" && kinds.includes(type)) {
        const mime = req.headers["content-type"] ?? "";
        const picture = { body: Buffer.from(body, "base64"), type: mime, at: Date.now() };
        if (!mime.startsWith("image/") || picture.body.toString("base64") !== body) return send(400);
        pictures.set(slot, type === "Backdrop" ? [...list, picture] : [picture]);
        return send(204);
      }
    }
    return send(404);
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  const { port: actual } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${actual}`,
    items,
    pictures,
    requests,
    failing,
    libraries,
    newSet,
    close: () => (server.closeAllConnections(), server.close()),
  };
}
