<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/header.webp" alt="MetaMagic on a cinema's silver screen, its light falling on the seats in gold, green, blue and purple" width="900" />
</p>

<p align="center">
  <strong>A library manager for Plex and Jellyfin (beta) that you run from your browser.</strong><br/>
  Collections, artwork, overlays and automations, without config files.
</p>

<p align="center">
  <a href="https://github.com/drxen00/metamagic/pkgs/container/metamagic"><img alt="Version" src="https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2Fdrxen00%2Fmetamagic%2Fmain%2Fpackages%2Fshared%2Fsrc%2Fchangelog.ts&search=version%3A%20%22(%5B%5E%22%5D%2B)%22&replace=%241&label=version&color=aeb5bf" /></a>
  <a href="https://github.com/drxen00/metamagic/actions/workflows/docker.yml"><img alt="Docker build" src="https://img.shields.io/github/actions/workflow/status/drxen00/metamagic/docker.yml?branch=main&label=docker&logo=docker&logoColor=white" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/drxen00/metamagic?color=aeb5bf" /></a>
  <a href="https://buymeacoffee.com/drxen00"><img alt="Buy me a beer" src="https://img.shields.io/badge/buy_me_a_beer-FFDD00?logo=buymeacoffee&logoColor=black" /></a>
</p>

<p align="center">
  <a href="#install">Install</a> · <a href="#first-run-setup">First-run setup</a> · <a href="#what-it-does">What it does</a> · <a href="ROADMAP.md">Roadmap</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/dashboard.webp" alt="Dashboard on Plex, in black and gold, with new arrivals, artwork progress and a year of library growth" width="900" />
</p>

If you've used [Kometa](https://kometa.wiki), the idea will be familiar: keep a library organised and good-looking, automatically. MetaMagic does it from a web page. You can fix one poster by hand, style a whole franchise in a click, or switch on an automation and leave it alone.

It's free, open source and self-hosted, and runs as a single Docker container.

> **Jellyfin (beta):** everything below works on Jellyfin too, apart from what Jellyfin has no place for: showing a collection as a row on Home, and choosing how it sits in the library. Holiday collections stay visible all year there. Smart collections are filled by MetaMagic itself, every hour and when something new arrives.

## What it does

### Plex and Jellyfin, side by side

Connect one or both, and switch between them at the top of the page. Each server has its own automations, so what you switch on or pause for one never touches the other. The colors tell you where you are: black and gold for Plex, purple and blue for Jellyfin. Even the light under the logo changes.

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/switch.gif" alt="Switching MetaMagic from Plex to Jellyfin and back: the colors change from black and gold to purple and blue, and the dashboard shows the other library" width="900" />
</p>

### Artwork from Mediux

Open a movie, show or collection, choose **Change poster**, and browse its [Mediux](https://mediux.io) sets with previews and the creator's name. Click one to apply it. You don't need a Mediux account, and there's no YAML to copy.

- A collection set brings the collection's own poster as well as the movies'.
- Take everything in a set, or only the parts you want: the show poster, season posters, backgrounds or title cards. You can mix parts from different sets.
- See which episodes still have no title card, and pick one for a single episode.
- **Auto-Sync** remembers the set you picked for a show or collection, and styles new movies, seasons and episodes from it as they arrive.

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/mediux.webp" alt="Choosing a Mediux poster for Dune, with previews and creator names, in a panel tinted by the poster" width="900" />
</p>

You can also pick artwork from TMDb in the languages you prefer, use images from ThePosterDB, paste an image link or upload your own.

### Collections

**Scan my library** suggests collections from what you already own: franchises, actors and studios. Create them in a click, see which films you're missing, and choose where each collection appears in Plex, or its order in Jellyfin. **Generate poster** designs a matching poster in six styles, from the collection's own artwork or drawn for one of 20 themes, like Horror or Best of.

You can also build your own:

- **From a list.** Paste a link to an MDBList or TMDb list, and the collection follows it. Lists from IMDb, Trakt and Letterboxd work through a free MDBList account.
- **Smart.** Choose a genre, years, rating, quality or unwatched, and it keeps itself filled.
- **By hand.** Pick the titles yourself.

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/collections.webp" alt="Collections page with the scanner and a grid of posters made by the poster generator" width="900" />
</p>

### Automations

Each one is a tile with a switch, sorted into groups you can search. Click it for its settings and a **Run now** button when you don't want to wait. **Pause all** stops automatic runs on that server until you resume.

- **Mediux Auto-Sync** and **badges on new titles**, so new arrivals match the rest of your library. When a set you use gains artwork, that's added within about a day.
- **Franchise, studio and actor collections**, created and kept up to date for you.
- **New movies in existing collections**, which puts new arrivals where they belong.
- **List collections**, checked on the schedule you choose. They can ask before changing anything.
- **Trending, popular and top rated**, limited to what you own and kept in chart order.
- **Seasonal collections** for Christmas, Halloween, Thanksgiving and Valentine's Day, shown on Plex's Home only during their dates (Home rows need Plex Pass).

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/automations.webp" alt="Automations page with tiles in three groups: artwork, your library, and charts, seasons and lists" width="900" />
</p>

### Overlays

Add badges for resolution, HDR, audio, IMDb, Rotten Tomatoes and TMDb scores, age rating, runtime, edition, network, streaming service, new arrivals or your own text. There are five styles: **Onyx & gold**, **Glass**, **Marquee**, **Gauge** and **Classic**. Drag badges into place on a live preview, or line them up in one bar on any side of the poster, then apply the design to a whole library and let MetaMagic keep it up to date as titles arrive or change. Change a poster in MetaMagic later, and its badges go on the new one right away. Every original poster is saved first, so you can restore them all.

Jellyfin doesn't have IMDb or Rotten Tomatoes audience scores itself. Add a free [MDBList](https://mdblist.com) key, and MetaMagic gets them there.

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/overlays.webp" alt="Overlay editor with five badge styles and a live preview of resolution, Dolby Vision and IMDb badges on a Dune poster" width="900" />
</p>

### Library

Search, sort and filter large libraries as a poster grid. Open a title to edit its details, labels, genres and artwork, or select several and add them to a collection together. Pick a look in the theme menu: Gotham, Midnight, Graphite and Espresso are dark, Daylight is light.

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/library.webp" alt="Library page showing a grid of collections and movies with badges, search and filters" width="900" />
</p>

### Activity, requests and notifications

- **Activity** lists what MetaMagic changed, when, and what triggered it.
- **Radarr and Sonarr** can fetch missing collection movies and show seasons. You confirm each request, or opt in to automatic requests for new franchise films.
- **Discord** notifications, with a switch for each kind of event. Each message says whether it's about Plex or Jellyfin and has that server's color, and you can choose to hear from one or both.

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/activity.webp" alt="Activity page listing recent artwork changes" width="900" />
</p>

## Install

MetaMagic ships as a single Docker image: `ghcr.io/drxen00/metamagic:latest`. It serves the web UI on port **3800** and keeps everything it needs in **`/config`**. The image is built for `amd64`.

### Unraid (Community Applications)

1. In Unraid, open the **Apps** tab and search for **MetaMagic**.
2. Click **Install**, set the **Config** path (e.g. `/mnt/user/appdata/metamagic`) and the **WebUI Port** (default `3800`), and apply.
3. Open the WebUI and follow [First-run setup](#first-run-setup).

### Docker

```bash
docker run -d \
  --name metamagic \
  -p 3800:3800 \
  -v /path/to/appdata/metamagic:/config \
  -e PUID=99 \
  -e PGID=100 \
  --restart unless-stopped \
  ghcr.io/drxen00/metamagic:latest
```

Then open `http://<host>:3800`.

### Docker Compose

```yaml
services:
  metamagic:
    image: ghcr.io/drxen00/metamagic:latest
    container_name: metamagic
    ports:
      - "3800:3800"
    volumes:
      - ./metamagic-config:/config
    environment:
      - PUID=99
      - PGID=100
    restart: unless-stopped
```

```bash
docker compose up -d
```

### Configuration reference

| Setting | Default | Notes |
| --- | --- | --- |
| Port `3800` | `3800` | The web UI. Map it to any host port you like (`-p 8080:3800`). |
| Volume `/config` | — | **Required.** Holds the database, encryption key, and saved original posters. Back this up. |
| `PUID` / `PGID` | `99` / `100` | User/group that owns files in `/config` (Unraid defaults). |

Everything else (internal API port, config dir) is preset inside the image and doesn't need changing.

## First-run setup

1. **Create your admin account.** The first time you open the UI it asks you to set a username and password. This is the only account; there's no public sign-up.
2. **Connect your media server.** MetaMagic asks which one you have, Plex or Jellyfin. Fill in its address and key, then choose **Save & connect**. To use both, add the other one later in **Settings**, under **Media servers**.
   - **Plex:** your server URL (e.g. `http://192.168.1.10:32400`) and an [X-Plex-Token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/).
   - **Jellyfin (beta):** your server URL (e.g. `http://192.168.1.10:8096`) and an API key, made in Jellyfin under **Dashboard → API Keys**.
3. **Add a TMDb API key** (**Settings → TMDb**). It powers artwork, collection matching (including Mediux sets for collections) and the library scan. A free key from [themoviedb.org](https://www.themoviedb.org/settings/api) is all you need.
4. *(Optional)* **Add an MDBList key** (**Settings → MDBList**) to search lists, to use the IMDb, Trakt or Letterboxd lists you added to your MDBList account, and for IMDb and Rotten Tomatoes audience scores on Jellyfin badges. It's free, and links to public MDBList lists work without it.
5. *(Optional)* **Radarr / Sonarr** (under **Settings → Downloads**) to request missing movies and seasons.
6. *(Optional)* **Discord** (**Settings → Discord**) for notifications. Paste a webhook and pick the events you want.

<p align="center">
  <img src="https://raw.githubusercontent.com/drxen00/metamagic/main/.github/screenshots/settings.webp" alt="Settings page with tiles in groups for media servers, artwork and lists, and downloads, each showing whether it is set up" width="900" />
</p>

## How it works

MetaMagic is a small pnpm monorepo:

- **`apps/web`** — Next.js (App Router, Tailwind) web UI on port `3800`.
- **`apps/api`** — Fastify API on `3801` (internal), which talks to Plex and Jellyfin, TMDb, MDBList, Mediux, ThePosterDB, Radarr and Sonarr, and stores its data in SQLite under `/config`.
- **`packages/shared`** — shared Zod schemas and types.

A scheduler runs the periodic automations, and a small watcher checks your libraries about once a minute so new arrivals are picked up quickly.

Your Plex token or Jellyfin key is encrypted at rest (AES-256-GCM) and never reaches the browser; posters are loaded through the API.

## Updating

Pull the new image and recreate the container:

```bash
docker compose pull && docker compose up -d
# or, plain Docker:
docker pull ghcr.io/drxen00/metamagic:latest && docker rm -f metamagic && <your docker run command>
```

On Unraid, hit **Force update** on the container. Your `/config` volume carries all settings across updates.

## Development

```bash
pnpm install
pnpm dev
# web: http://localhost:3800  ·  api: http://localhost:3801
```

The dev server stores its database under `config/` at the repo root.

## Roadmap

Planned features, and what Kometa still does that MetaMagic doesn't, are in [ROADMAP.md](ROADMAP.md).

## Support

Questions and feature ideas go in [Discussions](https://github.com/drxen00/metamagic/discussions). Found a bug? [Open an issue](https://github.com/drxen00/metamagic/issues).

MetaMagic is free and built by one person, with help from AI coding tools. If it's made your library nicer to live with, you can support development:

<a href="https://buymeacoffee.com/drxen00" target="_blank"><img src="https://img.shields.io/badge/Buy_me_a_Beer-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy me a Beer" /></a>

## Credits

The visual design system (color tokens and theme presets) is ported from [arr-dashboard](https://github.com/Kha-kis/arr-dashboard) by the arr-dashboard contributors, used under the MIT License. Artwork and set data come from [TMDb](https://www.themoviedb.org), [Mediux](https://mediux.io) and its creators, and [ThePosterDB](https://theposterdb.com). Badge logos come from [Kometa](https://github.com/Kometa-Team/Kometa), used under the MIT License. Badge and poster type is set in Inter, Montserrat and Figtree, under the SIL Open Font License. All brand logos are trademarks of their owners.

## License

[MIT](LICENSE)
