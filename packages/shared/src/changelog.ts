export interface ChangelogEntry {
  version: string;
  title: string;
  date: string;
  added?: string[];
  fixed?: string[];
}

/**
 * Newest first. Bump the top entry's `version` whenever you want the "What's
 * new" dialog to pop for everyone after they update. Keep entries short and
 * user-facing.
 */
export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "1.4.1",
    title: "Lighter title cards and backgrounds",
    date: "2027-01-01",
    added: [
      "Title cards and backgrounds from MediUX now use its JPG copies, which are usually much smaller. Backgrounds go up to 4K and title cards up to 1280 × 720. Posters stay at full quality, and artwork you already have doesn't change.",
    ],
  },
  {
    version: "1.4.0",
    title: "Your MediUX sets keep growing",
    date: "2027-01-01",
    added: [
      "MediUX auto-sync checks once a day whether the sets you use changed. New season posters and title cards in them are added by themselves.",
      "New switch in MediUX auto-sync: also swap artwork when its creator replaces it. It starts off, and posters you changed yourself stay.",
      "When MediUX asks for a long pause, the images that are left are added by themselves once it's over.",
    ],
    fixed: ["A poster that can't be downloaded from MediUX no longer makes MetaMagic skip the background too."],
  },
  {
    version: "1.3.2",
    title: "Checked from top to bottom",
    date: "2027-01-01",
    added: [
      "MediUX artwork that is already in place isn't downloaded again, so syncs are quicker and go easier on MediUX.",
    ],
    fixed: [
      "Trying many passwords at the same moment no longer gets around the sign-in limit.",
      "Requests from other websites are refused everywhere, and links to artwork can no longer reach other parts of your server.",
      "A file that isn't a picture is refused as artwork, instead of ending up as a broken poster.",
      "Uploads between 10 and 20 MB work. Bigger ones say why they don't.",
      "Activity only shows what happened on the server you're on. Older entries stay visible on both.",
      "Syncing MediUX no longer adds the same background to Jellyfin again and again.",
      "The MediUX token setting is gone. It was never used.",
    ],
  },
  {
    version: "1.3.1",
    title: "Scan and automations agree",
    date: "2026-12-27",
    added: [
      "The studio automation suggests studios from your library, like the actor one already did.",
      "Suggestions you already have a collection for say so, and offer to keep it up to date.",
    ],
    fixed: [
      "An actor or studio collection you create from the library scan now shows up in Automations as one you have.",
      "The scan can create an actor's collection when all their films belong to one series.",
      "Creating a collection from the scan with a name you already use no longer makes a second one in Plex.",
      "Names in other alphabets, like Cyrillic or Japanese, are no longer mistaken for each other. Films could end up in the wrong collection.",
      "New movies in existing collections no longer mistakes an actor's or studio's collection for a film series.",
      "Two automations running at the same moment wait for each other, so nothing is created twice.",
      "Adding all suggested actors stops at the 100 the automation can hold, instead of failing.",
      "When part of an automation fails, its run window says so.",
    ],
  },
  {
    version: "1.3.0",
    title: "Collections on Jellyfin",
    date: "2026-12-27",
    added: [
      "Collections work on Jellyfin: make them, fill them, put them in order, give them a poster and delete them. One collection can hold titles from all your libraries.",
      "Smart collections on Jellyfin. Jellyfin doesn't have those itself, so MetaMagic keeps them filled: every hour, and when something new arrives.",
      "Every automation works on Jellyfin too: film series, studios, actors, charts, holidays, lists and missing movies. Each server has its own, so nothing you set up for Plex runs on Jellyfin by itself.",
      "Discord messages have their server's color: gold for Plex and blue for Jellyfin. Tests are white.",
      "The orange on Plex's side is now Plex's own yellow gold, on the dashboard, in Settings and on buttons.",
      "What Jellyfin has no place for stays Plex only, like showing a collection as a row on Home.",
    ],
    fixed: ["The new collection window no longer opens with the error from last time."],
  },
  {
    version: "1.2.0",
    title: "On the silver screen",
    date: "2026-12-27",
    added: [
      "A new logo: a cinema's silver screen. The light under it takes the colors of the server you're on, gold for Plex, purple and blue for Jellyfin.",
      "Settings is sorted into groups, like Automations: media servers, artwork and lists, downloads, messages and sign-in. Each tile shows whether it's set up, and opens its own panel.",
    ],
    fixed: [
      "The Discord test message no longer has both servers' names at the top. That spot now only ever names the one server a message is about.",
    ],
  },
  {
    version: "1.1.1",
    title: "Badges that stay",
    date: "2026-12-27",
    added: [
      "On the dashboard, the word Artwork is filled with your newest posters, each fading into the next. It changes as titles arrive, and when you switch servers.",
      "On Jellyfin, badges can show the IMDb and Rotten Tomatoes audience scores. Jellyfin doesn't have those itself, so they come from MDBList, with a free key you add in Settings.",
      "Discord messages say whether they're about Plex or Jellyfin. With both connected, you can choose in Settings which of the two to hear from.",
      "A fresh install asks which server you have, Plex or Jellyfin, and opens that one's dashboard once it's connected.",
      "The theme menu shows a small preview of each theme, so the dark ones are easy to tell apart.",
    ],
    fixed: [
      "Pick a new poster for a title that has badges, and they now go on it right away. It no longer matters which you do first, on Plex or Jellyfin.",
    ],
  },
  {
    version: "1.1.0",
    title: "Plex and Jellyfin, side by side",
    date: "2026-12-27",
    added: [
      "Connect Plex and Jellyfin at the same time, and switch between them at the top of the page. Each has its own automations: what you switch on or pause for one never touches the other.",
      "MetaMagic takes on the colors of the server you're on: black and gold for Plex, purple and blue for Jellyfin.",
      "Open a title or change its poster, and the panel takes on the poster's colors.",
      "The themes are neutral now, so they go with both: Midnight, Graphite and Espresso replace Cobalt, Sage and Rose. Gotham and Daylight stay.",
    ],
  },
  {
    version: "1.0.0",
    title: "Hello, Jellyfin",
    date: "2026-12-27",
    added: [
      "Jellyfin, in beta. Pick it in Settings, under Media server, and connect with an API key. You can browse your library, edit details, change posters and backgrounds, apply Mediux sets and title cards, and put badges on your posters.",
      "Collections, and the automations that make them, are Plex only for now. MetaMagic works with one server at a time.",
      "For Plex this is 1.0, and it works just as it did.",
    ],
  },
  {
    version: "0.48.1",
    title: "Pick it up, put it down",
    date: "2026-12-27",
    added: [
      "Dragging a badge in the overlay list lifts it off the page, and the others slide out of its way.",
      "Marquee's preview moves with you: badges glide along the bar while you drag, in the list or on the poster.",
    ],
  },
  {
    version: "0.48.0",
    title: "Your order, your side",
    date: "2026-12-27",
    added: [
      "Marquee: put the bar at the bottom, the top or down either side of the poster.",
      "Marquee shows your badges in the order of your list. Drag them in the list or right on the preview poster. If you already use Marquee, check its order: badges used to sort themselves.",
      "An overlay takes one of each badge now, except custom text and one rating per score. What you've added leaves the list, and comes back when you remove it.",
      "Pause all moved from Settings to the Automations page.",
    ],
    fixed: [
      "Classic's sample picture shows the grey you start with, not blue.",
      "The Automations page opens faster: it no longer reads all your collections from Plex first.",
    ],
  },
  {
    version: "0.47.0",
    title: "Everything in its place",
    date: "2026-12-27",
    added: [
      "The Automations page is sorted into three groups: artwork, collections from your library, and charts, seasons and lists. Each automation is a tile that says what it does and what it's set to, with a switch right on it.",
      "Click an automation to open its settings, its full explanation and Run now.",
      "Search the Automations page, also by what's inside: a studio, an actor, a list or a holiday.",
      "Libraries whose overlay badges stay up to date now show on the Automations page too.",
    ],
    fixed: [
      "Closing a side panel puts the keyboard back where you were.",
    ],
  },
  {
    version: "0.46.0",
    title: "Showtime",
    date: "2026-12-27",
    added: [
      "Four new badge styles for overlays: Onyx & gold, Glass, Marquee and Gauge, with real logos for Dolby Vision, Atmos, DTS and more. Your saved presets keep the old look, now called Classic, until you pick another style.",
      "New badges: age rating, runtime, edition and network. Rating badges can show the IMDb, Rotten Tomatoes or TMDb score.",
      "A new collection poster generator: a wall of the collection's posters, a fan of three, one picture in two colors, a gradient, or artwork drawn for 20 themes like Action, Comedy, Horror and Best of.",
    ],
    fixed: [
      "The poster generator no longer stretches far across the screen for collections with many titles.",
    ],
  },
  {
    version: "0.45.1",
    title: "Big artwork fits",
    date: "2026-12-26",
    fixed: [
      "Artwork over 10 MB, like some 4K backgrounds, failed with \"Could not reach Plex\". MetaMagic now makes it small enough for Plex first.",
      "When only part of a title's artwork could be applied, the results no longer count it as nothing applied.",
    ],
  },
  {
    version: "0.45.0",
    title: "Pick and mix",
    date: "2026-12-26",
    added: [
      "Choose what to take from a Mediux set: the show poster, season posters, backgrounds, title cards, or any mix of them. Collections and movies can choose too.",
      "Mix sets on one title. Auto-Sync remembers which set each kind of artwork came from, so new seasons and episodes match.",
    ],
  },
  {
    version: "0.44.0",
    title: "Runs itself",
    date: "2026-12-26",
    added: [
      "Overlays keep themselves up to date. New titles get your badges within minutes, and a poster is redrawn when its badge changes. Turn it on when you apply an overlay.",
      "Collections that follow a list. Paste a link to a public MDBList list, no key needed, or a TMDb list. With a free MDBList key you can also search lists, and use the IMDb, Trakt and Letterboxd ones you added to your MDBList account.",
      "Smart collections: choose a genre, years, rating, quality or unwatched, and Plex keeps the collection filled.",
      "Settings uses the whole width on a big screen, and the dashboard counts every automation you have on.",
    ],
    fixed: [
      "Scanning a big library for the first time takes about half as long. Automatic runs and the dashboard are quicker too.",
      "When TMDb asks for a pause, MetaMagic waits and carries on instead of skipping films.",
      "Clearer error messages, with a way to try again on every page.",
      "Restore originals works even when a saved poster is missing, if Plex still has it.",
    ],
  },
  {
    version: "0.43.0",
    title: "Title cards, one by one",
    date: "2026-12-26",
    added: [
      "Every season has a Title cards view. It shows each episode's image as it looks in Plex now, says which set a card came from, and marks episodes that have none.",
      "Pick a title card for a single episode, for when a set leaves one out. The MediUX tab lists every card made for that episode. Auto-Sync keeps the ones you pick.",
      "Opening a MediUX set shows everything in it: posters, backgrounds and title cards.",
    ],
    fixed: ["The refresh button on the overlay preview switches to another title."],
  },
  {
    version: "0.42.1",
    title: "Lighter on MediUX",
    date: "2026-12-26",
    fixed: [
      "Scheduled Auto-Sync downloads only new artwork. It used to fetch every image again each hour, day or week. Sync all now still re-applies everything.",
      "When MediUX asks apps to slow down, artwork jobs wait and then carry on, instead of skipping images.",
      "MetaMagic now tells MediUX its name and version, as their guidelines ask.",
    ],
  },
  {
    version: "0.42.0",
    title: "MediUX, built in",
    date: "2026-12-26",
    added: [
      "Change poster has a MediUX tab: browse the sets published for a movie, show or collection, see who made them, and apply one without leaving MetaMagic. No YAML to copy.",
      "Collection sets bring the collection's own poster along. For shows, you can take a whole set or only its title cards.",
      "Adding a set to an untracked collection in Auto-Sync opens the same list.",
    ],
  },
  {
    version: "0.41.1",
    title: "MediUX's new address",
    date: "2026-12-26",
    fixed: [
      "MediUX moved to mediux.io, which broke the images in sets you had already pasted. They download again, in Auto-Sync too, with nothing to re-paste.",
      "Links to MediUX sets, titles and collections open the right page on the new site.",
    ],
  },
  {
    version: "0.41.0",
    title: "Home rows, charts and holidays",
    date: "2026-12-20",
    added: [
      "Put any collection on your Home screen, your friends' Home screens or the Recommended tab, straight from the collection's panel (needs Plex Pass).",
      "Choose a collection's order (release date, A–Z or custom) and whether the library shows the collection, its titles or both.",
      "New automation: collections of what you own from TMDb's trending, popular and top rated lists, kept in chart order and refreshed daily.",
      "New automation: Christmas, Halloween, Thanksgiving and Valentine's Day collections that appear on Home during their dates and leave afterwards.",
    ],
  },
  {
    version: "0.40.0",
    title: "Gotham everywhere",
    date: "2026-12-20",
    added: [
      "Every page now shares the dashboard's look: black background, a glow behind each page title, yellow-to-orange buttons and pill-shaped filters.",
      "Discord moved from its own tab into Settings, under Sonarr. Pick which notifications it gets from a dropdown.",
    ],
  },
  {
    version: "0.39.0",
    title: "Gotham",
    date: "2026-12-20",
    added: [
      "A darker look with three accents: signal yellow for actions, ember for what needs attention and steel for the rest.",
      "The sections moved from the sidebar to a bar of pills along the top. On phones and tablets they open from the menu button.",
      "The dashboard has a gauge showing how much of your library has posters set through MetaMagic, cards for new titles, your library, collections and automations, and a chart of titles added each week.",
    ],
  },
  {
    version: "0.38.1",
    title: "Motion",
    date: "2026-12-20",
    added: [
      "Buttons press in and spring back, and arrows and icons move when you hover them.",
      "The sidebar highlight slides to the page you pick, and page titles and content rise in as you move between pages.",
      "On the dashboard the posters deal out, the numbers count up and the library bars fill in.",
      "Changing the theme crossfades instead of snapping. If your device has Reduce Motion turned on, all of this stays still.",
    ],
  },
  {
    version: "0.38.0",
    title: "A new look",
    date: "2026-12-20",
    added: [
      "MetaMagic has been redesigned: calmer graphite surfaces, an amber accent and a new typeface.",
      "The dashboard shows what was added in the last 30 days, with the latest posters and a one-click jump to review them.",
      "Pick an accent in the theme menu (Amber, Cobalt, Sage or Rose), or switch to Daylight for a light version.",
    ],
    fixed: [
      "The novelty themes and the font picker have been retired. If you used one, MetaMagic switches to the new default.",
    ],
  },
  {
    version: "0.37.1",
    title: "Donation link UI update",
    date: "2026-12-16",
    added: ["The donation link has a fresh new look."],
  },
  {
    version: "0.37.0",
    title: "Scan for every kind of collection",
    date: "2026-12-15",
    added: [
      "“Scan my library” on the Collections page now also suggests actor & actress and studio collections, not just franchises — each in its own section with its own “Min films owned” filter. Actors and studios start collapsed so the list stays short.",
      "Create any suggestion as a collection right away, or hit Automate to add an actor or studio to its automation so the collection keeps itself up to date.",
      "The scan also refreshes the actor suggestions on the Automations page, so both places always agree.",
    ],
    fixed: [
      "Rescanning keeps your open sections and filters, and the previous results stay on screen until the new ones are ready.",
      "If some movies can't be looked up on TMDb, the scan now says so instead of quietly showing fewer results.",
    ],
  },
  {
    version: "0.36.1",
    title: "Security hardening",
    date: "2026-12-15",
    fixed: [
      "A wrong or expired Plex token, TMDb key, or Radarr/Sonarr API key no longer signs you out of MetaMagic — you now get a clear error where you entered it.",
      "Sign-in is now rate-limited against password guessing, and changing your password signs out every other browser.",
      "Other web pages can no longer trigger MetaMagic actions behind your back, or embed MetaMagic in a frame to trick clicks.",
      "Webhook and Radarr/Sonarr addresses must be real http(s) URLs, and a few malformed requests now get a helpful error instead of “Internal server error”.",
    ],
  },
  {
    version: "0.36.0",
    title: "“New” library filter",
    date: "2026-11-22",
    added: [
      "A new “New (30d)” quick filter next to Unwatched in the Library shows only titles added in the last 30 days — an easy way to find new arrivals that may still need a custom poster.",
    ],
  },
  {
    version: "0.35.1",
    title: "Security updates + smarter show sync",
    date: "2026-11-22",
    fixed: [
      "Updated Next.js, sharp, Fastify, Zod and a few transitive packages to clear every known security advisory — including a critical Next.js image-optimizer issue. MetaMagic never used that optimizer, and it’s now switched off entirely.",
      "MediUX auto-sync now notices new episodes, not just new seasons — a newly aired episode gets its title card automatically.",
      "Show auto-sync re-applies only the seasons that changed, instead of re-uploading every poster and title card in the show each time.",
    ],
  },
  {
    version: "0.35.0",
    title: "Posters in your language",
    date: "2026-11-21",
    added: [
      "Choose which languages the TMDb poster tab offers (Settings → Integrations → TMDb poster languages), most preferred first — e.g. “fr, en” — and whether to include textless posters. Your first language and textless posters are listed first, then each fallback. The default (English + textless) works exactly as before.",
    ],
  },
  {
    version: "0.34.0",
    title: "Separate episode-card sets",
    date: "2026-10-30",
    added: [
      "Shows can now track two MediUX sets: one for the show & season posters and one just for episode title cards. Open a show or season’s poster picker → MediUX YAML and you’ll see a box for each — great for when an uploader publishes them separately, or you like one set’s posters and another’s cards.",
      "The episode-cards box only ever uses the title cards from the set you paste, and it always wins for cards. Auto-sync re-applies both when new seasons arrive, so there’s no more juggling two YAMLs by hand.",
      "MediUX Auto-Sync now shows which set(s) each item is tracking (with links), and lets you drop a show’s posters or card set on its own.",
    ],
  },
  {
    version: "0.33.0",
    title: "Actor suggestions",
    date: "2026-10-24",
    added: [
      "Actor collections now suggest actors for you: scan your library and MetaMagic lists the actors who lead the most of your movies (e.g. “John Wayne — 3 lead roles: True Grit, Rio Bravo, The Searchers”) that you haven’t set up yet. Add them one at a time or all at once.",
      "Suggestions remember the last scan, flag actors who already have a collection (adding them keeps it synced), and let you set the minimum number of lead roles. Rescans are near-instant thanks to caching.",
    ],
  },
  {
    version: "0.32.0",
    title: "Actor collections",
    date: "2026-10-14",
    added: [
      "New automation: Actor collections. Search an actor (e.g. Ryan Gosling) and MetaMagic keeps a collection of the movies you own where they play a main character — cameos and bit parts are left out. Choose what counts (top-billed, top 3, top 5, or any role) and a minimum number of films.",
      "The actor search shows how many lead roles each person has in your library, so it’s obvious who’s worth a collection.",
      "New actor collections get the actor’s portrait as their poster, and new arrivals are added automatically.",
    ],
    fixed: [
      "Studio collections now work across multiple movie libraries (e.g. Movies + 4K Movies) — each library gets its own collection instead of the films being added to the wrong one.",
    ],
  },
  {
    version: "0.31.0",
    title: "Streaming logos are an overlay now",
    date: "2026-10-08",
    added: [
      "New “Streaming service” overlay badge: every title gets the real, full-color logo of the streaming service it’s on (Netflix, Disney+, Max, Prime Video, Hulu, Apple TV+…), detected automatically via TMDb — so one preset badges your whole library. Titles that aren’t on a subscription service are skipped.",
      "The live preview’s drag handle shows the actual logo, and the logo always fits its box; use the size slider to scale it.",
    ],
    fixed: [
      "Removed the streaming-logo dropdown from collections. Any collection that had a logo stamped on its poster gets its clean poster back automatically after this update.",
    ],
  },
  {
    version: "0.30.0",
    title: "Real streaming logos, on any collection",
    date: "2026-10-01",
    added: [
      "Stamp a real, full-color streaming-service logo (Netflix, Disney+, Max, Prime Video, Apple TV+, Hulu, and every other service TMDb knows) on any collection — generated, uploaded, or MediUX-synced. Open a collection and pick a service, or “Auto” to use the one most of its titles are on.",
      "Logos stick: MetaMagic re-stamps the logo automatically after a MediUX auto-sync replaces the poster, so an auto-synced collection keeps its badge.",
    ],
    fixed: [
      "Streaming logos are now the real, colored brand logos (from TMDb) instead of plain white icons.",
      "Collections no longer appear in the overlay live preview at all — they have no quality/resolution attributes, so overlays never applied to them.",
    ],
  },
  {
    version: "0.27.0",
    title: "Better generated posters",
    date: "2026-09-28",
    added: [
      "The poster generator now lets you choose the background: shuffle through member art, click a specific title to use, or prefer the collection’s own backdrop / a TMDb collection backdrop.",
      "New “Collage” style — a mosaic of member posters behind the gradient, the classic collection look.",
    ],
  },
  {
    version: "0.26.0",
    title: "Generate collection posters",
    date: "2026-09-27",
    added: [
      "New “Generate poster” button on any collection: MetaMagic builds a clean poster from the collection’s own artwork — a gradient with the title — that you can preview, tweak, and apply in one click.",
    ],
  },
  {
    version: "0.25.0",
    title: "Track any collection",
    date: "2026-09-25",
    added: [
      "MediUX Auto-Sync now lists collections that aren't tracked yet (ones created from a scan or rule, with no MediUX set applied) under a “not synced yet” section — paste a set to apply it and start syncing that collection.",
    ],
  },
  {
    version: "0.24.0",
    title: "Security updates",
    date: "2026-09-25",
    fixed: [
      "Updated dependencies to clear all known security advisories (Next.js, Fastify, sharp, and transitive packages).",
      "Hardened the internal image proxy against protocol-relative paths.",
    ],
  },
  {
    version: "0.23.0",
    title: "Overlay preview that always shows",
    date: "2026-09-25",
    fixed: [
      "The overlay live preview now always shows the badge you're adding — even on a title that doesn't have that attribute (like a resolution badge on a TV show) — using a sample value so you can position it. On apply, each badge still only lands on items that actually have that attribute.",
    ],
  },
  {
    version: "0.22.0",
    title: "Calmer notifications",
    date: "2026-09-25",
    added: [
      "The coffee/support button now uses your chosen accent color so it fits the theme.",
    ],
    fixed: [
      "MediUX auto-sync no longer re-reports every tracked show and collection when you add unrelated content — it now only touches (and only tells you about) the show or collection that actually changed.",
      "Auto-sync sweeps send a single, batched Discord message summarizing what changed, instead of one ping per tracked item.",
    ],
  },
  {
    version: "0.21.0",
    title: "Polish + a coffee",
    date: "2026-09-25",
    added: [
      "You can now support MetaMagic with a “Buy me a coffee” link — in the sidebar and on the Settings page. It’s always optional and always appreciated.",
    ],
    fixed: [
      "Fixed the app icon so it fills the frame properly in the Unraid docker tab and app store, instead of looking inset.",
    ],
  },
  {
    version: "0.20.0",
    title: "Know what you’re adding",
    date: "2026-09-14",
    added: [
      "The studio picker now shows each studio’s logo, country, how many of its films you already own, and its total on TMDb — and sorts by what you own most of, so it’s obvious which “A24” is the right one.",
      "“Collections you could create” now defaults to needing at least 2 owned films, so the scan leads with real franchises instead of one-offs.",
    ],
  },
  {
    version: "0.19.0",
    title: "Fill the gaps",
    date: "2026-09-14",
    added: [
      "Open any show to see which aired seasons you’re missing (vs TMDb) and request the whole series in Sonarr in one click.",
      "New opt-in automation: automatically request missing collection movies from Radarr as new parts get added — off by default, with a mandatory heads-up before it can be enabled.",
    ],
  },
  {
    version: "0.18.0",
    title: "Instant automations",
    date: "2026-09-14",
    added: [
      "Automations now react within ~a minute of new content landing in Plex, instead of waiting for a daily sweep.",
      "A “Run now” button on every preset automation (franchise, auto-add, studio) to trigger it on demand with a live transcript.",
    ],
  },
  {
    version: "0.17.0",
    title: "Studio collections",
    date: "2026-09-14",
    added: [
      "New automation: auto-create and maintain collections by studio (DreamWorks, A24, Pixar…). Search a studio, set a minimum, and MetaMagic keeps the collection stocked with what you own.",
    ],
  },
  {
    version: "0.16.0",
    title: "Discord + Radarr/Sonarr",
    date: "2026-09-13",
    added: [
      "New Discord section with granular, per-category notifications.",
      "Radarr & Sonarr integration: request missing collection movies for download, with a mandatory heads-up before any search.",
      "A “downloading” badge on missing movies that are in the Radarr queue.",
    ],
    fixed: [
      "MediUX Auto-Sync cards show a poster preview and color-coded collection/show tags.",
      "The tracked list can be collapsed and sorted (title / first tracked / recently synced).",
    ],
  },
  {
    version: "0.15.0",
    title: "Automations, reimagined",
    date: "2026-09-13",
    added: [
      "The Rules page is now Automations — a home for set-and-forget collection automation.",
      "Auto-create franchise collections: MetaMagic makes the collection once you own enough of a franchise.",
      "Auto-add new movies to the collections you already have (with a per-collection exclude list).",
      "A “What’s new” note (this one!) after each update.",
    ],
    fixed: [
      "Overlay drag is now smooth and shows the real badge where it’ll land.",
      "Custom rules are tucked under “Advanced” so the automatic options come first.",
    ],
  },
  {
    version: "0.14.0",
    title: "Activity that shows everything",
    date: "2026-09-13",
    added: [
      "Activity now logs every change — poster/art updates (with the source link), uploads, MediUX & ThePosterDB applies, metadata edits, and collection changes.",
      "MediUX Auto-Sync: choose “On detection” or a schedule, with a live status line and “Sync all now”.",
    ],
    fixed: [
      "Collection discovery can suggest a collection from a single owned film now.",
      "Poster changes made in MetaMagic show up everywhere, including overlay previews.",
    ],
  },
  {
    version: "0.13.0",
    title: "MediUX Auto-Sync",
    date: "2026-09-13",
    added: [
      "Apply a MediUX set to a collection or show and MetaMagic remembers it, keeping new movies and seasons styled automatically.",
      "Poster overlays you can drag into place in a live preview.",
    ],
  },
];

export const CURRENT_VERSION = CHANGELOG[0].version;
