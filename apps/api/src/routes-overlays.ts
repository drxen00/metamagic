import type { FastifyInstance } from "fastify";
import {
  applyOverlaySchema,
  overlayPresetInputSchema,
  type BadgeBox,
  type OverlayPreset,
  type OverlayStatus,
} from "@metamagic/shared";
import { requirePlex } from "./client-store.js";
import {
  countOriginalArtwork,
  createOverlayPreset,
  deleteOverlayPreset,
  getOverlayPreset,
  listOriginalArtwork,
  listOverlayPresets,
  updateOverlayPreset,
} from "./db.js";
import {
  applyOverlays,
  autoOverlays,
  badgeLayout,
  compositePoster,
  loadOriginalPoster,
  overlayPresetChanged,
  overlayRunSummary,
  restoreAll,
  setAutoOverlay,
} from "./overlays.js";
import { startJob } from "./jobs.js";
import { count } from "./count.js";
import { recordActivity } from "./activity.js";

export function registerOverlayRoutes(app: FastifyInstance): void {
  // ---------- Presets ----------

  app.get("/api/overlays/presets", async (): Promise<OverlayPreset[]> => listOverlayPresets());

  app.post("/api/overlays/presets", async (req): Promise<OverlayPreset> => {
    const input = overlayPresetInputSchema.parse(req.body);
    return createOverlayPreset(input);
  });

  app.put<{ Params: { id: string } }>("/api/overlays/presets/:id", async (req, reply) => {
    const input = overlayPresetInputSchema.parse(req.body);
    const preset = updateOverlayPreset(Number(req.params.id), input);
    if (!preset) return reply.status(404).send({ error: "Preset not found" });
    overlayPresetChanged(preset.id);
    return preset;
  });

  app.delete<{ Params: { id: string } }>("/api/overlays/presets/:id", async (req) => {
    const id = Number(req.params.id);
    overlayPresetChanged(id, true);
    deleteOverlayPreset(id);
    return { ok: true };
  });

  // ---------- Live preview ----------

  /**
   * Renders a preset onto a real item's original poster and streams the JPEG
   * back. Nothing is uploaded to Plex.
   */
  app.post<{ Querystring: { ratingKey?: string } }>(
    "/api/overlays/preview",
    async (req, reply) => {
      const body = req.body as { name?: string; badges?: unknown };
      const input = overlayPresetInputSchema.parse({
        name: body?.name ?? "Preview",
        badges: body?.badges,
      });
      const ratingKey = req.query.ratingKey;
      if (!ratingKey) return reply.status(400).send({ error: "ratingKey is required" });

      const client = requirePlex();
      const item = await client.item(ratingKey);
      const { buffer } = await loadOriginalPoster(client, item, false);
      const composed = await compositePoster(buffer, { id: 0, ...input }, item, true);

      reply.header("Content-Type", "image/jpeg");
      reply.header("Cache-Control", "no-store");
      return reply.send(composed);
    },
  );

  /**
   * Where each badge lands on the preview item, as poster fractions — the
   * draggable overlay uses this to draw a real, correctly-sized handle (showing
   * the actual label, e.g. "4K") over each badge instead of a generic chip.
   */
  app.post<{ Querystring: { ratingKey?: string } }>(
    "/api/overlays/preview-layout",
    async (req, reply): Promise<{ boxes: BadgeBox[] }> => {
      const body = req.body as { name?: string; badges?: unknown };
      const input = overlayPresetInputSchema.parse({ name: body?.name ?? "Preview", badges: body?.badges });
      const ratingKey = req.query.ratingKey;
      if (!ratingKey) return reply.status(400).send({ error: "ratingKey is required" }) as never;
      const client = requirePlex();
      const item = await client.item(ratingKey);
      return { boxes: await badgeLayout({ id: 0, ...input }, item, true) };
    },
  );

  /** An item to preview against: a section's newest, or with `not`, a random other one. */
  app.get<{ Querystring: { sectionId?: string; not?: string } }>("/api/overlays/sample", async (req, reply) => {
    const client = requirePlex();
    const sectionId = req.query.sectionId ?? (await client.sections())[0]?.id;
    if (!sectionId) return reply.status(404).send({ error: "No libraries found" });
    const { not } = req.query;
    // Two at a time, so one of them is always different.
    const page = (offset: number) =>
      client.sectionItems(sectionId, { offset, limit: 2, sort: "addedAt:desc", excludeCollections: true });
    let { items, totalSize } = await page(0);
    if (not && totalSize > 2) ({ items } = await page(Math.floor(Math.random() * (totalSize - 1))));
    const item = items.find((i) => i.ratingKey !== not) ?? items[0];
    if (!item) return reply.status(404).send({ error: "That library is empty" });
    return client.item(item.ratingKey);
  });

  // ---------- Apply & restore ----------

  app.post("/api/overlays/apply", async (req, reply) => {
    const input = applyOverlaySchema.parse(req.body);
    const preset = getOverlayPreset(input.presetId);
    if (!preset) return reply.status(404).send({ error: "Preset not found" });
    const client = requirePlex();
    if (input.keepUpdated !== undefined && !input.ratingKeys) {
      setAutoOverlay(input.sectionId, input.keepUpdated ? preset.id : undefined);
    }
    const job = startJob<{ ratingKey: string; title: string }>("overlay-apply", async (report) => {
      const res = await applyOverlays(client, preset, input.sectionId, input.ratingKeys, report);
      recordActivity({
        kind: "overlay-apply",
        title: `“${preset.name}” overlay`,
        detail: overlayRunSummary(res),
        status: res.failed > 0 && res.applied === 0 ? "error" : "ok",
        trigger: "manual",
      });
    });
    return { jobId: job.id };
  });

  app.get("/api/overlays/status", async (): Promise<OverlayStatus> => ({
    overlaidCount: countOriginalArtwork(),
    auto: autoOverlays(),
  }));

  /** Stop keeping a library up to date. Its posters stay as they are. */
  app.delete<{ Params: { sectionId: string } }>("/api/overlays/auto/:sectionId", async (req) => {
    setAutoOverlay(req.params.sectionId);
    return { ok: true };
  });

  app.post("/api/overlays/restore", async () => {
    const client = requirePlex();
    // Otherwise the next automatic run would put the badges right back.
    for (const { sectionId } of autoOverlays()) setAutoOverlay(sectionId);
    const keys = listOriginalArtwork().map((o) => o.ratingKey);
    const job = startJob<{ ratingKey: string }>("overlay-restore", async (report) => {
      report.log(`• restoring ${count(keys.length, "original poster")}`);
      const res = await restoreAll(client, keys, report);
      recordActivity({
        kind: "overlay-restore",
        title: "Restored original posters",
        detail: `${res.restored} restored${res.failed ? `, ${res.failed} failed` : ""}`,
        status: res.failed > 0 && res.restored === 0 ? "error" : "ok",
        trigger: "manual",
      });
    });
    return { jobId: job.id };
  });
}
