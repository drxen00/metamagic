import type { FastifyInstance } from "fastify";
import {
  applyArtworkSchema,
  collectionDisplaySchema,
  editCollectionSchema,
  editItemSchema,
  integrationsSchema,
  linkCollectionSchema,
  mediuxImportSchema,
  POSTER_STYLES,
  posterGenerateSchema,
  tpdbSetSchema,
} from "@metamagic/shared";
import type {
  ArtworkLinks,
  ArtworkOption,
  ArtworkProvenance,
  CollectionCompleteness,
  EpisodeCard,
  IntegrationsStatus,
  MediaItem,
  MediuxMatch,
  MissingCollectionItem,
  MediuxImportInput,
  MediuxSetPage,
  PosterGenerateInput,
  PosterSources,
  PosterTheme,
  TpdbSetResult,
} from "@metamagic/shared";
import { requirePlex } from "./client-store.js";
import { EDIT_TYPE_IDS, PlexError, type PlexClient } from "./plex.js";
import {
  deleteCollectionLink,
  getAppSetting,
  getArtworkSources,
  recordArtworkSource,
  setAppSetting,
  setCollectionLink,
} from "./db.js";
import {
  getTmdbCollectionParts,
  searchTmdbCollections,
  tmdbArtwork,
  tmdbCollectionBackdropUrl,
  posterLanguagePrefs,
  tmdbConfigured,
  tmdbEpisodeArtwork,
  tmdbKey,
  tmdbSeasonArtwork,
  validateTmdbKey,
} from "./tmdb.js";
import { cleanCollectionTitle, resolveTmdbCollection } from "./collection-match.js";
import { copyIn, getLibraryIndexCached } from "./mediux.js";
import { mdblistConfigured, validateMdblistKey } from "./lists.js";
import { applyMediux, filterSet, parseMediuxYaml, previewMediux } from "./mediux.js";
import { listEpisodeCards, listMediuxSets } from "./mediux-api.js";
import { fetchRemoteImage } from "./remote-image.js";
import { startJob, getJob } from "./jobs.js";
import { applyTpdbSetToCollection } from "./tpdb.js";
import { forgetOriginalPoster } from "./overlays.js";
import { generatePoster, pickTheme, random } from "./poster-gen.js";
import { partForSlot, rememberMediuxSet, resolveWatchTarget } from "./mediux-sync.js";
import { recordActivity } from "./activity.js";

function editTypeId(itemType: string): number {
  const id = EDIT_TYPE_IDS[itemType];
  if (!id) throw new PlexError(`Editing is not supported for type "${itemType}"`, 400);
  return id;
}

const MEDIUX_PAGES = { movie: "movies", show: "shows", collection: "collections" } as const;

/** The TMDb id MediUX files an item under. A collection goes by its TMDb franchise. */
async function mediuxTmdbId(client: PlexClient, item: MediaItem): Promise<string | undefined> {
  if (item.type !== "collection") return item.tmdbId;
  if (!getAppSetting("tmdb_api_key")) return undefined;
  // Same accurate resolver as "missing from collection": a user pin wins, else
  // infer from the collection's own movies, else fall back to title search.
  const children = await client.collectionChildren(item.ratingKey).catch(() => []);
  const resolved = await resolveTmdbCollection(item.ratingKey, item.title, children).catch(() => undefined);
  return resolved && String(resolved.id);
}

/** How TMDb and MediUX file a title card: the show's TMDb id, then season and episode. */
async function episodeNumbers(client: PlexClient, item: MediaItem) {
  const season = item.parentRatingKey ? await client.item(item.parentRatingKey) : undefined;
  const show = season?.parentRatingKey ? await client.item(season.parentRatingKey) : undefined;
  if (item.type !== "episode" || item.index === undefined || season?.index === undefined || !show) {
    throw new PlexError("Could not resolve this episode's show and season.", 404);
  }
  if (!show.tmdbId) throw new PlexError("The show has no TMDb id in Plex.", 404);
  return { showTmdbId: show.tmdbId, season: season.index, episode: item.index };
}

/** Classify a user-supplied "where's it from" page link into a provenance entry. */
function classifySourcePage(pageUrl: string): { source: string; label: string; url?: string } {
  const mediuxSet = pageUrl.match(/^https?:\/\/(?:www\.)?mediux\.(?:pro|io)\/sets\/(\d+)/i);
  if (mediuxSet) {
    return {
      source: "mediux",
      label: `MediUX set ${mediuxSet[1]}`,
      url: `https://mediux.io/sets/${mediuxSet[1]}`,
    };
  }
  if (/^https?:\/\/(?:www\.)?mediux\.(?:pro|io)\//i.test(pageUrl)) {
    return { source: "mediux", label: "MediUX", url: pageUrl.replace(/mediux\.pro/i, "mediux.io") };
  }
  if (/^https?:\/\/(?:www\.)?theposterdb\.com\//i.test(pageUrl)) {
    return { source: "tpdb", label: "ThePosterDB", url: pageUrl };
  }
  try {
    return { source: "url", label: new URL(pageUrl).hostname, url: pageUrl };
  } catch {
    return { source: "url", label: "External URL" };
  }
}

/** Classify an applied artwork URL into a provenance entry. */
function classifyArtworkUrl(
  rawUrl: string,
  item: MediaItem,
): { source: string; label: string; url?: string } {
  const tpdbPage = rawUrl.match(/^https?:\/\/(?:www\.)?theposterdb\.com\/poster\/(\d+)/i);
  if (tpdbPage) {
    return { source: "tpdb", label: "ThePosterDB", url: `https://theposterdb.com/poster/${tpdbPage[1]}` };
  }
  const tpdbAsset = rawUrl.match(/^https?:\/\/(?:www\.)?theposterdb\.com\/api\/assets\/(\d+)/i);
  if (tpdbAsset) {
    return { source: "tpdb", label: "ThePosterDB", url: `https://theposterdb.com/poster/${tpdbAsset[1]}` };
  }
  if (/^https?:\/\/image\.tmdb\.org\//i.test(rawUrl)) {
    const url = item.tmdbId && (item.type === "movie" || item.type === "show")
      ? `https://www.themoviedb.org/${item.type === "show" ? "tv" : "movie"}/${item.tmdbId}/images/posters`
      : undefined;
    return { source: "tmdb", label: "TMDb", url };
  }
  if (/^https?:\/\/(?:api\.mediux\.pro|img\.mediux\.io)\//i.test(rawUrl)) {
    // Keep the pasted asset link — no set page is derivable from it, but a
    // link back to the exact image is still useful provenance.
    return { source: "mediux", label: "MediUX", url: rawUrl };
  }
  try {
    return { source: "url", label: new URL(rawUrl).hostname, url: rawUrl };
  } catch {
    return { source: "url", label: "External URL" };
  }
}

export function registerEditingRoutes(app: FastifyInstance): void {
  // ---------- Metadata editing ----------

  app.put<{ Params: { ratingKey: string } }>("/api/items/:ratingKey/edit", async (req) => {
    const input = editItemSchema.parse(req.body);
    const client = requirePlex();
    const item = await client.item(req.params.ratingKey);
    if (!item.librarySectionId) {
      throw new PlexError("Could not determine the item's library section.", 500);
    }
    const typeId = editTypeId(item.type);

    const params: Record<string, string | number> = {
      ...client.buildFieldParams({
        title: input.title,
        titleSort: input.titleSort,
        summary: input.summary,
      }),
      ...(input.addLabels?.length || input.removeLabels?.length
        ? client.buildTagParams("label", item.labels ?? [], input.addLabels, input.removeLabels)
        : {}),
      ...(input.addGenres?.length || input.removeGenres?.length
        ? client.buildTagParams("genre", item.genres ?? [], input.addGenres, input.removeGenres)
        : {}),
    };
    if (Object.keys(params).length === 0) return { ok: true };

    await client.editMetadata(item.librarySectionId, typeId, req.params.ratingKey, params);
    recordActivity({
      kind: "metadata-edit",
      title: item.title,
      detail: "edited details",
      status: "ok",
      trigger: "manual",
    });
    return { ok: true };
  });

  // Home / Recommended rows, sort order and library display for one collection.
  app.get<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey/display", async (req) =>
    requirePlex().collectionDisplay(req.params.ratingKey),
  );

  app.put<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey/display", async (req) => {
    const patch = collectionDisplaySchema.parse(req.body);
    const client = requirePlex();
    await client.setCollectionDisplay(req.params.ratingKey, patch);
    return client.collectionDisplay(req.params.ratingKey);
  });

  app.put<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey/edit", async (req) => {
    const input = editCollectionSchema.parse(req.body);
    const client = requirePlex();
    const item = await client.item(req.params.ratingKey);
    if (!item.librarySectionId) {
      throw new PlexError("Could not determine the collection's library section.", 500);
    }
    const params = client.buildFieldParams({ title: input.title, summary: input.summary });
    if (Object.keys(params).length === 0) return { ok: true };
    await client.editMetadata(
      item.librarySectionId,
      EDIT_TYPE_IDS.collection,
      req.params.ratingKey,
      params,
    );
    recordActivity({
      kind: "collection-updated",
      title: item.title,
      detail: "edited collection details",
      status: "ok",
      trigger: "manual",
    });
    return { ok: true };
  });

  // ---------- Artwork ----------

  app.get<{ Params: { ratingKey: string }; Querystring: { kind?: string; source?: string } }>(
    "/api/items/:ratingKey/artwork",
    async (req): Promise<ArtworkOption[]> => {
      const kind = req.query.kind === "art" ? "art" : "poster";
      const source = req.query.source ?? "plex";
      const client = requirePlex();

      if (source === "plex") {
        const options = await client.listArtwork(req.params.ratingKey, kind);
        return options.map((o) => {
          const preview = o.thumb ?? o.key;
          return {
            applyUrl: o.ratingKey ?? o.key,
            // Agent artwork often carries remote (e.g. image.tmdb.org) URLs the
            // browser can load directly; only Plex-relative paths need the proxy.
            previewUrl: /^https?:\/\//i.test(preview)
              ? preview
              : `/api/image?path=${encodeURIComponent(preview)}&w=300&h=450`,
            provider: o.provider ?? "plex",
            selected: o.selected,
          };
        });
      }

      if (source === "tmdb") {
        tmdbKey(); // says so when there is none
        const item = await client.item(req.params.ratingKey);
        if (item.type === "episode") {
          const { showTmdbId, season, episode } = await episodeNumbers(client, item);
          return tmdbEpisodeArtwork(showTmdbId, season, episode);
        }
        if (item.type === "season") {
          if (!item.parentRatingKey || item.index === undefined) {
            throw new PlexError("Could not resolve this season's show.", 404);
          }
          const show = await client.item(item.parentRatingKey);
          if (!show.tmdbId) {
            throw new PlexError("The parent show has no TMDb id in Plex.", 404);
          }
          return tmdbSeasonArtwork(show.tmdbId, item.index, kind);
        }
        if (item.type === "collection") {
          const children = await client.collectionChildren(item.ratingKey);
          const match = await resolveTmdbCollection(item.ratingKey, item.title, children);
          if (!match) {
            throw new PlexError(
              "MetaMagic couldn’t match this collection to one on TMDb. You can pick it yourself in the collection’s panel, under “Missing from this collection”.",
              404,
            );
          }
          return tmdbArtwork(String(match.id), "collection", kind);
        }
        if (!item.tmdbId) {
          throw new PlexError("This item has no TMDb id in Plex (is it matched to an agent?).", 404);
        }
        return tmdbArtwork(item.tmdbId, item.type === "show" ? "tv" : "movie", kind);
      }

      // Single title cards. Whole sets are listed by /mediux-sets.
      if (source === "mediux") {
        const { showTmdbId, season, episode } = await episodeNumbers(client, await client.item(req.params.ratingKey));
        return listEpisodeCards(showTmdbId, season, episode);
      }

      throw new PlexError(`Unknown artwork source "${source}"`, 400);
    },
  );

  // Children of a show (seasons) or season (episodes)
  app.get<{ Params: { ratingKey: string } }>("/api/items/:ratingKey/children", async (req) =>
    requirePlex().children(req.params.ratingKey),
  );

  // A season's episodes, and which of them have a title card
  app.get<{ Params: { ratingKey: string } }>(
    "/api/items/:ratingKey/title-cards",
    async (req): Promise<EpisodeCard[]> => {
      const client = requirePlex();
      const episodes = await client.children(req.params.ratingKey);
      const full = await client.items(episodes.map((e) => e.ratingKey));
      // Plex locks a poster once someone picks one, so this also sees cards set
      // before MetaMagic recorded sources, or by another tool.
      const locked = new Set(full.filter((e) => e.thumbLocked).map((e) => e.ratingKey));
      return episodes.map((e) => {
        const hasCard = locked.has(e.ratingKey);
        return { ...e, hasCard, source: hasCard ? getArtworkSources(e.ratingKey).poster : undefined };
      });
    },
  );

  // Where the current artwork came from (recorded on every apply)
  app.get<{ Params: { ratingKey: string } }>(
    "/api/items/:ratingKey/provenance",
    async (req): Promise<ArtworkProvenance> => getArtworkSources(req.params.ratingKey),
  );

  // External artwork pages for this item (link-outs in the poster picker)
  app.get<{ Params: { ratingKey: string } }>(
    "/api/items/:ratingKey/links",
    async (req): Promise<ArtworkLinks> => {
      const client = requirePlex();
      const item = await client.item(req.params.ratingKey);
      // TPDb search is text-only (no id lookup), but its posters are named
      // "Title (Year)" — searching that exact form surfaces the right title.
      const cleaned =
        item.type === "collection"
          ? cleanCollectionTitle(item.title)
          : item.year
            ? `${item.title} (${item.year})`
            : item.title;
      const links: ArtworkLinks = {
        tpdbUrl: `https://theposterdb.com/search?term=${encodeURIComponent(cleaned)}`,
      };
      const page = MEDIUX_PAGES[item.type as keyof typeof MEDIUX_PAGES];
      const tmdbId = page && (await mediuxTmdbId(client, item));
      if (tmdbId) links.mediuxUrl = `https://mediux.io/${page}/${tmdbId}`;
      return links;
    },
  );

  app.post<{ Params: { ratingKey: string } }>("/api/items/:ratingKey/artwork", async (req) => {
    const input = applyArtworkSchema.parse(req.body);
    const client = requirePlex();
    const item = await client.item(req.params.ratingKey);
    let origin: { source: string; label: string; url?: string };
    if (/^https?:\/\//i.test(input.url)) {
      // Download server-side and push the bytes to Plex — more reliable than
      // having Plex fetch the URL (hotlink protection, HTML pages, redirects).
      const image = await fetchRemoteImage(input.url);
      await client.uploadArtwork(req.params.ratingKey, input.kind, image.buffer, image.contentType);
      origin = input.sourceUrl
        ? classifySourcePage(input.sourceUrl)
        : classifyArtworkUrl(input.url, item);
      recordArtworkSource(req.params.ratingKey, input.kind, origin.source, origin.label, origin.url);
    } else {
      await client.setArtwork(req.params.ratingKey, input.kind, input.url);
      recordArtworkSource(req.params.ratingKey, input.kind, "plex", "Plex artwork");
      origin = { source: "plex", label: "Plex artwork" };
    }
    recordActivity({
      kind: input.kind === "poster" ? "poster-set" : "art-set",
      title: item.title,
      detail: `${input.kind} · ${origin.label}`,
      status: "ok",
      trigger: "manual",
      url: origin.url ?? (/^https?:\/\//i.test(input.url) ? input.url : undefined),
    });
    // The item now shows a new poster — invalidate any stale overlay backup so
    // previews and re-applied overlays build on the poster the user just chose.
    if (input.kind === "poster") forgetOriginalPoster(req.params.ratingKey);
    if (item.librarySectionId) {
      await client.lockArtwork(
        item.librarySectionId,
        editTypeId(item.type),
        req.params.ratingKey,
        input.kind,
      );
    }
    return { ok: true };
  });

  app.post<{ Params: { ratingKey: string }; Querystring: { kind?: string } }>(
    "/api/items/:ratingKey/artwork/upload",
    async (req) => {
      const kind = req.query.kind === "art" ? "art" : "poster";
      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        throw new PlexError("No image data received.", 400);
      }
      const client = requirePlex();
      const item = await client.item(req.params.ratingKey);
      await client.uploadArtwork(
        req.params.ratingKey,
        kind,
        body,
        req.headers["content-type"] ?? "image/jpeg",
      );
      recordArtworkSource(req.params.ratingKey, kind, "upload", "Uploaded file");
      recordActivity({
        kind: kind === "poster" ? "poster-set" : "art-set",
        title: item.title,
        detail: `${kind} · uploaded file`,
        status: "ok",
        trigger: "manual",
      });
      if (kind === "poster") forgetOriginalPoster(req.params.ratingKey);
      if (item.librarySectionId) {
        await client.lockArtwork(
          item.librarySectionId,
          editTypeId(item.type),
          req.params.ratingKey,
          kind,
        );
      }
      return { ok: true };
    },
  );

  // ---------- Integrations settings ----------

  const integrationsStatus = (): IntegrationsStatus => {
    const prefs = posterLanguagePrefs();
    return {
      tmdbConfigured: !!getAppSetting("tmdb_api_key"),
      mdblistConfigured: mdblistConfigured(),
      mediuxTokenConfigured: !!getAppSetting("mediux_token"),
      posterLanguages: prefs.languages,
      posterIncludeTextless: prefs.includeTextless,
    };
  };

  app.get("/api/settings/integrations", async (): Promise<IntegrationsStatus> => integrationsStatus());

  app.put("/api/settings/integrations", async (req, reply) => {
    const input = integrationsSchema.parse(req.body);
    if (input.tmdbApiKey !== undefined && input.tmdbApiKey !== "") {
      const valid = await validateTmdbKey(input.tmdbApiKey);
      if (!valid) return reply.status(400).send({ error: "TMDb rejected that API key." });
    }
    if (input.mdblistApiKey && !(await validateMdblistKey(input.mdblistApiKey))) {
      return reply.status(400).send({ error: "MDBList rejected that API key." });
    }
    if (input.tmdbApiKey !== undefined) setAppSetting("tmdb_api_key", input.tmdbApiKey);
    if (input.mdblistApiKey !== undefined) setAppSetting("mdblist_api_key", input.mdblistApiKey);
    if (input.mediuxToken !== undefined) setAppSetting("mediux_token", input.mediuxToken);
    if (input.posterLanguages !== undefined) {
      setAppSetting("tmdb_poster_languages", [...new Set(input.posterLanguages)].join(","));
    }
    if (input.posterIncludeTextless !== undefined) {
      setAppSetting("tmdb_poster_textless", input.posterIncludeTextless ? "true" : "false");
    }
    return integrationsStatus();
  });

  // ---------- MediUX set import ----------

  // The sets MediUX has for a movie, show (a season uses its show) or collection.
  app.get<{ Params: { ratingKey: string }; Querystring: { offset?: string } }>(
    "/api/items/:ratingKey/mediux-sets",
    async (req): Promise<MediuxSetPage> => {
      const client = requirePlex();
      let item = await client.item(req.params.ratingKey);
      if (item.type === "season" && item.parentRatingKey) item = await client.item(item.parentRatingKey);
      const { type, title } = item;
      if (type !== "movie" && type !== "show" && type !== "collection") {
        throw new PlexError("MediUX sets are for movies, shows and collections.", 400);
      }
      const tmdbId = await mediuxTmdbId(client, item);
      if (!tmdbId) {
        throw new PlexError(
          type === "collection"
            ? "MetaMagic couldn't match this collection to a franchise on TMDb, so it can't look up MediUX sets for it."
            : "This item has no TMDb id in Plex, so MetaMagic can't look up MediUX sets for it.",
          404,
        );
      }
      return listMediuxSets({ type, tmdbId, title }, Math.max(0, Math.trunc(Number(req.query.offset)) || 0));
    },
  );

  /**
   * The part of a set to preview/apply from a picker: an episode-cards box only
   * touches title cards; a show's posters box skips its own cards when a
   * separate episode-card set is already tracked (so the two don't fight).
   */
  async function mediuxPartFor(client: PlexClient, input: MediuxImportInput) {
    const slot = input.slot ?? "main";
    if (slot === "episodes" && input.scopeType !== "show" && input.scopeType !== "season") {
      throw new PlexError("Episode-card sets can only be added from a show or season.", 400);
    }
    const target = input.scopeRatingKey
      ? await resolveWatchTarget(client, input.scopeRatingKey, input.scopeType)
      : undefined;
    const part =
      slot === "main" && input.parts
        ? input.parts
        : partForSlot(slot, target?.type === "show" ? target.ratingKey : undefined);
    return { slot, part };
  }

  app.post("/api/mediux/preview", async (req) => {
    const input = mediuxImportSchema.parse(req.body);
    const client = requirePlex();
    const { part } = await mediuxPartFor(client, input);
    return previewMediux(client, input.yaml, part);
  });

  // Long-running: starts a background job; poll /api/jobs/:id for progress.
  app.post("/api/mediux/apply", async (req) => {
    const input = mediuxImportSchema.parse(req.body);
    const client = requirePlex();
    const { slot, part } = await mediuxPartFor(client, input);
    // Fail fast (400) on a set pasted into the wrong box, before starting a job.
    filterSet(parseMediuxYaml(input.yaml), part);
    const job = startJob<MediuxMatch>("mediux", async (report) => {
      if (part === "posters") report.log("• skipping this set's episode cards — a separate card set is tracked");
      const results = await applyMediux(client, input.yaml, report, part, { replacePicked: true });
      const applied = results.filter((r) => r.applied);
      // Name what it was for: the scoped collection/show if applied from a
      // picker, otherwise the item(s) the set actually matched.
      const scopeItem = input.scopeRatingKey
        ? await client.item(input.scopeRatingKey).catch(() => undefined)
        : undefined;
      const appliedTitles = applied.map((r) => r.title).filter((t): t is string => !!t);
      const what = slot === "episodes" ? "MediUX episode cards" : "MediUX set";
      const title = scopeItem
        ? `${what} → ${scopeItem.title}`
        : appliedTitles.length === 1
          ? `${what} → ${appliedTitles[0]}`
          : `${what} — ${applied.length} of ${results.length} applied`;
      const detail = scopeItem
        ? `${applied.length} of ${results.length} applied`
        : appliedTitles.length > 1
          ? appliedTitles.slice(0, 4).join(", ") +
            (appliedTitles.length > 4 ? ` +${appliedTitles.length - 4} more` : "")
          : `${applied.length} of ${results.length} applied`;
      recordActivity({ kind: "mediux-apply", title, detail, status: "ok", trigger: "manual" });
      // Applied from a collection/show picker → remember it for auto-sync.
      if (input.scopeRatingKey) {
        report.log("• remembering this MediUX set for auto-sync");
        await rememberMediuxSet(client, input.scopeRatingKey, input.scopeType, input.yaml, slot, input.parts).catch(
          (err) => report.log(`✗ couldn't remember set — ${err instanceof Error ? err.message : "failed"}`),
        );
      }
    });
    return { jobId: job.id };
  });

  // ---------- Collection completeness (via TMDb) ----------

  app.get<{ Params: { ratingKey: string } }>(
    "/api/collections/:ratingKey/missing",
    async (req): Promise<CollectionCompleteness> => {
      const client = requirePlex();
      const collection = await client.item(req.params.ratingKey);
      const children = await client.collectionChildren(req.params.ratingKey);

      const resolved = await resolveTmdbCollection(req.params.ratingKey, collection.title, children);
      if (!resolved) {
        return { missing: [], inLibraryNotInCollection: [], matchSource: "none" };
      }
      const tmdbCollection = await getTmdbCollectionParts(resolved.id);
      if (!tmdbCollection) {
        return { missing: [], inLibraryNotInCollection: [], matchSource: "none" };
      }

      const inCollection = new Set(children.map((c) => c.tmdbId).filter(Boolean));
      const libraryIndex = await getLibraryIndexCached(client);

      const today = new Date().toISOString().slice(0, 10);
      const missing: MissingCollectionItem[] = tmdbCollection.parts
        .filter((p) => !inCollection.has(p.tmdbId))
        .map((p) => ({
          tmdbId: p.tmdbId,
          title: p.title,
          year: p.year,
          posterUrl: p.posterUrl,
          // A collection can only hold its own library's films.
          ratingKey: copyIn(libraryIndex, collection.librarySectionId, "movie", p.tmdbId)?.ratingKey,
          unreleased: !p.releaseDate || p.releaseDate > today,
        }));

      return {
        tmdbCollectionId: tmdbCollection.id,
        tmdbCollectionName: tmdbCollection.name,
        tmdbCollectionUrl: `https://www.themoviedb.org/collection/${tmdbCollection.id}`,
        matchSource: resolved.source,
        missing,
        inLibraryNotInCollection: missing.filter((m) => m.ratingKey),
      };
    },
  );

  // Search TMDb collections, for manually binding a Plex collection
  app.get<{ Querystring: { q?: string } }>("/api/tmdb/collections", async (req) => {
    const q = req.query.q?.trim();
    if (!q) return [];
    return searchTmdbCollections(q);
  });

  // Pin / unpin the TMDb collection a Plex collection is measured against
  app.put<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey/link", async (req) => {
    const input = linkCollectionSchema.parse(req.body);
    setCollectionLink(req.params.ratingKey, input.tmdbCollectionId, input.tmdbCollectionName);
    return { ok: true };
  });

  app.delete<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey/link", async (req) => {
    deleteCollectionLink(req.params.ratingKey);
    return { ok: true };
  });

  // ---------- Generated collection posters ----------

  async function fetchImg(client: PlexClient, pathOrUrl: string, w: number, h: number): Promise<Buffer> {
    const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : client.imageUrl(pathOrUrl, w, h);
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new PlexError("Couldn't fetch a source image.", 502);
    return Buffer.from(await res.arrayBuffer());
  }

  async function tmdbCollectionBackdrop(
    ratingKey: string,
    coll: MediaItem,
    children: MediaItem[],
  ): Promise<string | undefined> {
    if (!tmdbConfigured()) return undefined;
    const resolved = await resolveTmdbCollection(ratingKey, coll.title, children).catch(() => undefined);
    if (!resolved) return undefined;
    return tmdbCollectionBackdropUrl(resolved.id).catch(() => undefined);
  }

  /** Resolve the source (background) image for the "backdrop" and "tinted" styles. */
  async function resolveSource(
    client: PlexClient,
    ratingKey: string,
    coll: MediaItem,
    children: MediaItem[],
    source: string | undefined,
  ): Promise<Buffer> {
    const members = children.filter((c) => c.type !== "collection");
    // An explicit member ratingKey → that member's backdrop, else its poster.
    if (source && !["auto", "collection", "tmdb"].includes(source)) {
      const full = await client.item(source).catch(() => undefined);
      const path = full?.art ?? full?.thumb;
      if (path) return fetchImg(client, path, 2400, 1350);
    }
    if (source === "collection" && (coll.art || coll.thumb)) {
      return fetchImg(client, (coll.art ?? coll.thumb)!, 2400, 1350);
    }
    if (source === "tmdb") {
      const url = await tmdbCollectionBackdrop(ratingKey, coll, children);
      if (url) return fetchImg(client, url, 2400, 1350);
    }
    // Auto: prefer the collection's own backdrop, then TMDb, then a member's.
    if (coll.art) return fetchImg(client, coll.art, 2400, 1350);
    const tmdb = await tmdbCollectionBackdrop(ratingKey, coll, children);
    if (tmdb) return fetchImg(client, tmdb, 2400, 1350);
    if (members[0]) {
      const full = await client.item(members[0].ratingKey).catch(() => undefined);
      const path = full?.art ?? full?.thumb ?? members[0].thumb;
      if (path) return fetchImg(client, path, 2400, 1350);
    }
    if (coll.thumb) return fetchImg(client, coll.thumb, 2400, 1350);
    throw new PlexError("This collection has no artwork to build a poster from.", 400);
  }

  async function buildPoster(
    client: PlexClient,
    ratingKey: string,
    input: PosterGenerateInput,
  ): Promise<{ buffer: Buffer; title: string; theme: PosterTheme; sectionId?: string }> {
    const coll = await client.item(ratingKey);
    const sectionId = coll.librarySectionId;
    const children = await client.collectionChildren(ratingKey).catch(() => [] as MediaItem[]);
    const title = input.title || coll.title;
    const theme = input.theme ?? pickTheme(title, children);
    const { style, seed } = input;
    const buffer = await generatePoster({
      style,
      theme,
      title,
      subtitle: input.subtitle ?? "",
      seed,
      picture:
        style === "backdrop" || style === "tinted"
          ? await resolveSource(client, ratingKey, coll, children, input.source)
          : undefined,
      posters:
        style === "wall" || style === "trio"
          ? await memberPosters(client, children, style === "trio" ? 3 : 15, seed)
          : undefined,
    });
    return { buffer, title, theme, sectionId };
  }

  /** Posters of a collection's titles: the best rated ones first, or with a seed a random pick. */
  async function memberPosters(
    client: PlexClient,
    children: MediaItem[],
    want: number,
    seed: number,
  ): Promise<Buffer[]> {
    const rnd = random(seed);
    const score = (m: MediaItem) => (seed ? rnd() : (m.audienceRating ?? m.rating ?? 0));
    const members = children
      .filter((c) => c.type !== "collection" && c.thumb)
      .map((m) => ({ thumb: m.thumb!, score: score(m) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, want);
    const posters = await Promise.all(
      members.map((m) => fetchImg(client, m.thumb, 500, 750).catch(() => undefined)),
    );
    const found = posters.filter((b): b is Buffer => !!b);
    if (!found.length) throw new PlexError("Nothing in this collection has a poster to use.", 400);
    return found;
  }

  /** The source images the generator can build from — for the pick/shuffle UI. */
  app.get<{ Params: { ratingKey: string } }>(
    "/api/collections/:ratingKey/poster/sources",
    async (req): Promise<PosterSources> => {
      const client = requirePlex();
      const coll = await client.item(req.params.ratingKey);
      const children = await client.collectionChildren(req.params.ratingKey).catch(() => [] as MediaItem[]);
      const members = children
        .filter((c) => c.type !== "collection")
        .slice(0, 60)
        .map((c) => ({ ratingKey: c.ratingKey, title: c.title, thumb: c.thumb }));
      const tmdb = await tmdbCollectionBackdrop(req.params.ratingKey, coll, children);
      return { members, collectionArt: !!coll.art, tmdbBackdrop: !!tmdb };
    },
  );

  /** Preview a generated poster — streams the JPEG, uploads nothing. */
  app.post<{ Params: { ratingKey: string } }>(
    "/api/collections/:ratingKey/poster/generate",
    async (req, reply) => {
      const input = posterGenerateSchema.parse(req.body ?? {});
      const client = requirePlex();
      const { buffer, theme } = await buildPoster(client, req.params.ratingKey, input);
      reply.header("Content-Type", "image/jpeg");
      reply.header("X-Poster-Theme", theme);
      reply.header("Cache-Control", "no-store");
      return reply.send(buffer);
    },
  );

  /** Generate and apply the poster to the collection in Plex. */
  app.post<{ Params: { ratingKey: string } }>(
    "/api/collections/:ratingKey/poster/apply",
    async (req) => {
      const input = posterGenerateSchema.parse(req.body ?? {});
      const client = requirePlex();
      const { buffer, title, sectionId } = await buildPoster(client, req.params.ratingKey, input);
      await client.uploadArtwork(req.params.ratingKey, "poster", buffer, "image/jpeg");
      if (sectionId) {
        await client.lockArtwork(sectionId, EDIT_TYPE_IDS.collection, req.params.ratingKey, "poster");
      }
      recordArtworkSource(req.params.ratingKey, "poster", "metamagic", "Generated poster");
      forgetOriginalPoster(req.params.ratingKey);
      recordActivity({
        kind: "poster-set",
        title,
        detail: `poster · generated (${POSTER_STYLES.find((s) => s.id === input.style)!.label.toLowerCase()})`,
        status: "ok",
        trigger: "manual",
      });
      return { ok: true };
    },
  );

  // ---------- ThePosterDB set import (collections) ----------

  app.post<{ Params: { ratingKey: string } }>(
    "/api/collections/:ratingKey/tpdb-set",
    async (req) => {
      const input = tpdbSetSchema.parse(req.body);
      const client = requirePlex();
      const job = startJob<TpdbSetResult>("tpdb-set", async (report) => {
        const results = await applyTpdbSetToCollection(
          client,
          req.params.ratingKey,
          input.url,
          report,
        );
        const applied = results.filter((r) => r.status === "applied").length;
        const item = await client.item(req.params.ratingKey).catch(() => undefined);
        recordActivity({
          kind: "tpdb-set",
          title: item?.title ?? "Collection",
          detail: `${applied} of ${results.length} posters`,
          status: "ok",
          trigger: "manual",
          url: input.url,
        });
      });
      return { jobId: job.id };
    },
  );

  // ---------- Job polling ----------

  app.get<{ Params: { id: string } }>("/api/jobs/:id", async (req, reply) => {
    const job = getJob(req.params.id);
    if (!job) return reply.status(404).send({ error: "Job not found (it may have expired)." });
    return job;
  });
}
