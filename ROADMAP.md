# MetaMagic Roadmap

A running backlog of features we've considered or want to build. Nothing here is
committed to a timeline — it's the "what could come next" list. Roughly ordered
by value-to-effort within each section.

Up to date with version 1.4.0. What shipped in each version is in the
[changelog](packages/shared/src/changelog.ts).

## Where MetaMagic already stands out vs. Kometa

These are done and are our differentiators — keep them sharp:

- Full GUI, **no YAML** (Kometa is config-file only)
- Live **overlay preview** you drag badges around on, in five badge styles
- **Overlays that look after themselves**: new titles get their badges within minutes,
  and a new poster keeps the ones its title had
- Per-item granular editing, and select several titles to add them to a collection
- **Mediux built in**: browse sets, take only the parts you want, mix sets on one
  title, pick title cards per episode, and auto-sync when your library or the set changes
- Sub-minute **change watcher** (automations feel instant)
- Built-in **Radarr/Sonarr** request UI with collection/season completeness detection
- **Plex and Jellyfin side by side** (Jellyfin in beta), each with its own automations
- Encrypted Plex token and Jellyfin key, backend-proxied images

## Previously considered (from earlier sessions)

- [ ] **Plex websocket watcher** — sub-second reaction via Plex's websocket instead
      of the 60s fingerprint poll. Tabled; the change-watcher already covers the
      "feels instant" goal, so this is a nice-to-have.
- [ ] **Character-based auto-collections** — build collections around a character
      (e.g. every Batman film). One at a time already works for movies, by following
      a TMDb keyword on the Automations page. Ready-made ones are parked for now.
- [x] **Smart collections** — by genre, years, rating, quality or unwatched, kept
      filled by Plex.
- [x] **Mediux set picker** — browse and apply sets from the poster picker, through
      Mediux's public API.
- [x] **Parts of a set** — show poster, season posters, backgrounds, title cards, or any mix.
- [x] **Sets that keep growing** — a daily look at Mediux adds what the sets you use gained.
      Swapping artwork its creator replaced is up to you.
- [x] **Title cards per episode** — see which episodes have none, and pick one by one.
- [x] **Automations page you can find things in** — grouped, searchable, with switches.
- [x] **Colors that follow the server** — black and gold on Plex, purple and blue on Jellyfin,
      with neutral themes that suit both.
- [x] **First-time setup that asks which server you have**
- [x] **Discord messages that name their server**, in its color, with a choice of Plex, Jellyfin or both
- [x] **A logo for every server** — a silver screen, whose light takes the server's colors.
- [x] **Settings in groups** — a tile per service that shows whether it's set up, and opens its own panel.
- [x] **Panels in the poster's colors** when you open a title or change its poster.

## Feature parity gaps vs. Kometa (tabled for future expansion)

### A. More collection builders / sources (biggest gap)
Today we have franchises, studios, actors, holidays, charts, lists, TMDb keywords and
smart collections. Still to add:

- [x] **Chart collections** — TMDb trending, popular and top rated.
- [x] **Lists** — MDBList and TMDb by link; IMDb, Letterboxd and Trakt through an
      MDBList account.
- [ ] **Streaming-service collections** — Netflix, Disney+, Max, Prime, Apple TV+, etc.
- [ ] **"Based on…"** — based on a book / true story / comic / video game, ready-made.
- [ ] **Shared-universe collections** — MCU, DCEU, Wizarding World, MonsterVerse…,
      ready-made. Following a keyword or a list covers some of these by hand.
- [ ] **Request what a list is missing** through Radarr or Sonarr, with a limit.
- [ ] Other list sources as demand appears: Tautulli "most-watched", anime lists
      (AniList / MAL / Simkl) if we want anime coverage.

### B. Pre-made "category" collection sets
One-click category collections, same engine as studio collections:

- [x] **Actor** — lead-role actor collections (TMDb billing order), with portrait posters
      and library-scan suggestions (actors who lead the most of your films)
- [x] One at a time, as a smart collection: **genre**, **years**, **director**, **actor**,
      **country**, **resolution**, **HDR**, **age rating**
- [ ] One click for the whole set: every genre, every decade, every director…
- [ ] **Writer** and **audio/subtitle language**
- [x] **Seasonal** (holidays) collections
- [ ] Your own holidays, and dates that move (Easter; Thanksgiving uses all of November)

### C. Award collections
- [ ] Oscars, BAFTA, Cannes, Emmy, Golden Globes, SAG, Sundance, Venice, Razzies…
      (self-contained and high wow-factor; following an MDBList list works today)

### C2. Branded artwork — poster generator + logo overlays
Make built-in collections/overlays look as good as Kometa's. Asset strategy:

- **Posters**: a generator that composites a source image (TMDb/MediUX/member
  art) + gradient + title text into a clean collection poster. Gives MetaMagic
  its own look and needs no third-party asset packs.
- **Badge logos**: from Kometa's main repository, which is MIT licensed (credited
  in `apps/api/assets`). Its Default-Images and Community-Configs repositories have
  no license, so nothing comes from those.
- **Logos** (streaming services Kometa has no logo for): the real, full-color service logos come from **TMDb's
  watch-provider data** (JustWatch-sourced) — every service, kept current by
  TMDb, used nominatively to label the service.
- **Asset-agnostic**: the overlay/poster engine takes any logo/poster the user
  points at, so the *tool* isn't the thing redistributing trademarks.

- [x] Poster generator (backdrop/member art + gradient + title) — v1
- [x] Poster source controls — shuffle, pick a member, prefer collection/TMDb backdrop
- [x] Six poster styles (backdrop, tinted, poster wall, trio, artwork, gradient) in
      20 themes, picked from the title or the members' genres
- [x] Streaming-service **overlay badge** — each title auto-gets the real colored
      logo of the service it's on (TMDb watch-providers), mass-applied by preset.
      (Logos on collection posters were tried and dropped — streaming only matters
      for collections as a *builder*, e.g. "Netflix Originals"; see A.)
- [ ] Watch-provider region setting in the UI (defaults to US)
- [x] Network logo badges for shows
- [ ] Studio logo badges for movies

### D. Auto-badge overlay layer
Kometa has a wider catalog of badges. Ours are placed by dragging and shown live.

- [x] Overlays keep themselves up to date for new and changed titles
- [x] Resolution / 4K, HDR / Dolby Vision, audio codec
- [x] Four drawn styles besides the plain one (onyx & gold, glass, marquee, gauge)
- [x] Marquee on any side of the poster, with badges in your own order
- [x] Drag badges into another order, in the list or on the preview
- [x] IMDb, Rotten Tomatoes and TMDb scores (on Jellyfin, IMDb and the Rotten Tomatoes
      audience come from MDBList)
- [x] Badges go back on when you change a title's poster
- [ ] Metacritic, Letterboxd and Trakt scores (needs MDBList)
- [x] Streaming service (real logo, auto-detected per title)
- [x] Network, runtime, age rating, edition
- [ ] Airing status (airing, returning, ended)
- [ ] Languages, number of versions, video format
- [ ] Award ribbons, "mediastinger" (post-credits scene)
- [ ] Badges on seasons, episodes, backgrounds and collections
- [ ] Conditions ("only if 4K and HDR") and score colors from red to green

### E. Mass library operations
Today you can select titles to add to a collection. Their details are edited one by one.

- [ ] Edit the details of several selected titles at once (genres, labels, age rating).
- [ ] A "Library Operations" panel: bulk update posters/backgrounds, ratings,
      genres, content-ratings, titles across a whole library from
      TMDb/IMDb/OMDb/MDBList (Kometa's `mass_metadata_update`).

### F. Playlists
- [ ] Ordered, cross-library playlists (e.g. MCU chronological watch order).

### G. Smaller gaps
- [ ] Multi-source **ratings** ingestion (OMDb / MDBList API keys).
- [ ] **Music library** support (artist/album/track metadata).
- [x] Collection **sort / mode / pin-to-home** controls.
- [ ] Local **asset-folder** support (pull artwork from a mounted folder).
- [ ] More **notification targets** — Notifiarr, ntfy, Gotify, Telegram, generic webhooks
      (currently Discord-only).

### H. Ideas from other tools
What people ask for around Aura, Agregarr, Posterizarr and others, that Kometa's list
above doesn't cover:

- [ ] **Radarr and Sonarr webhooks** — react the moment something is imported.
- [ ] **Favorite Mediux creators** — rank them, and new titles get their set by themselves.
- [ ] **Backup and restore** of settings and artwork.
- [ ] **More than one Radarr or Sonarr**, for example a separate 4K one.
- [ ] **Home row manager** — order rows across libraries, show them on certain dates.
- [ ] **Artwork health page** — what still has default art, and what changed in Plex.
- [ ] **Clean up old images** Plex keeps after every poster change (needs its folder).
- [ ] **Generated title cards** for episodes nobody has made art for.
- [ ] **Hide spoilers** — blurred episode stills until watched.
- [ ] **"Leaving soon"** badge and row, together with Maintainerr.
- [ ] **ARM image** — for a Raspberry Pi and other ARM machines (only x86 today).

## Suggested next targets (best value-to-effort)

1. Webhooks from Radarr and Sonarr (H): small, and new titles get handled right away.
2. More badges (D): airing status, awards, and Metacritic, Letterboxd and Trakt scores.
3. Favorite Mediux creators (H).
4. Backup and restore (H).
5. More notification targets (G).
6. Collections per streaming service (A), with the country setting (C2).

**The big one:** Jellyfin and Emby. It's the most requested feature across every tool in
this space, and the biggest job.

- [x] **Jellyfin, in beta** — browsing, details, posters, Mediux sets, title cards and badges.
- [x] **Plex and Jellyfin connected together**, with a switch at the top of the page and
      separate automations for each.
- [x] **Collections on Jellyfin**, and the automations that make them. Jellyfin has no smart
      collections, so MetaMagic keeps those filled itself.
- [ ] Pick whose watched state counts on Jellyfin (the first administrator's today).
- [ ] **Emby**, after that, with green Discord messages.
- Not possible on Jellyfin: collections as rows on Home, hiding a collection or its titles in
  the library, and going back to earlier posters.
