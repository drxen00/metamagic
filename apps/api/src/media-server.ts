import type { PlexClient } from "./plex.js";

/**
 * What the app may ask of a media server. Everything outside plex.ts and
 * client-store.ts uses this, so another server only has to answer the same calls.
 */
export type MediaServer = { [K in keyof PlexClient]: PlexClient[K] };

/** A poster or background the server offers for an item. */
export interface Artwork {
  /** Hand this to setArtwork to pick it. */
  key: string;
  /** A path on the server or a full address. */
  preview: string;
  provider?: string;
  selected?: boolean;
}
