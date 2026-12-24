/**
 * Shared by `comp probe` (CG3) and `comp product-color` (CGT T1): render
 * composition variants in the pinned browser and read one region per
 * requested frame, either as RGBA8 bytes or as per-channel sums (which keep
 * large regions of many stages from leaving the page whole).
 *
 * Each variant loads its resources once; every requested frame prepares its
 * native media before it draws (CGT T1: drawing without preparing failed with
 * comp-media-not-ready on video layers).
 */
import type * as Renderer from "@still-shift/renderer-core";
import {
  PassageError,
  type PassageDiagnostic,
} from "@still-shift/renderer-core";
import type { Composition } from "@still-shift/scene-contract";
import type { Region } from "@still-shift/color-science";
import type { Page } from "playwright";
import {
  withRendererPage,
  type RendererPageOptions,
} from "./composition-browser-page.ts";
import type { loadMeasuredComposition } from "./composition-color-isolate.ts";

export type RegionVariant = {
  composition: Composition;
  /** Keep a transparent root (pixels outside the layer stay alpha 0). */
  preserveAlpha: boolean;
  /** "bytes": the region's RGBA8; "sums": its R, G, B sums only. */
  read: "bytes" | "sums";
  /** CGT T3: show this `grade.chroma`'s held-back pixels in white. */
  gamutView?: { layer: string; effect: string };
};
export type RegionRequest = { frame: number; region: Region };
/** Per variant, per request: RGBA8 bytes, or [R, G, B] sums. */
export type RegionReadings = (Buffer | [number, number, number])[][];

export async function renderLayerRegions(
  loaded: Pick<
    Awaited<ReturnType<typeof loadMeasuredComposition>>,
    "assetPaths" | "preparedMedia"
  >,
  variants: readonly RegionVariant[],
  requests: readonly RegionRequest[],
  backend: "canvas2d" | "webgl2",
  options: RendererPageOptions,
): Promise<RegionReadings> {
  return await withRendererPage(loaded.assetPaths, options, (page) =>
    readLayerRegions(page, loaded.preparedMedia, variants, requests, backend),
  );
}

/**
 * `renderLayerRegions` in a page that is already open (CG10a reads many shots
 * in batches from one page). The page must serve the variants' assets.
 */
export async function readLayerRegions(
  page: Page,
  preparedMedia: Awaited<
    ReturnType<typeof loadMeasuredComposition>
  >["preparedMedia"],
  variants: readonly RegionVariant[],
  requests: readonly RegionRequest[],
  backend: "canvas2d" | "webgl2",
): Promise<RegionReadings> {
  const result = await page.evaluate(
    async ({ docs, preparedMedia, backend, requests }) => {
      const renderer = (
        globalThis as typeof globalThis & {
          __stillShiftLintRenderer: typeof Renderer;
        }
      ).__stillShiftLintRenderer;
      // No named functions in here: tsx would wrap them in __name.
      const out: (string | number[])[][] = [];
      try {
        for (const doc of docs) {
          const comp = JSON.parse(doc.json) as Composition;
          const resources = await renderer.loadCompositionResources(
            comp,
            (id: string) => `/_lint/assets/${encodeURIComponent(id)}`,
            preparedMedia ? { preparedMedia } : {},
          );
          const preview = renderer.createCompositionPreview(
            document.createElement("canvas"),
            comp,
            resources,
            {
              backend,
              ...(doc.preserveAlpha ? { preserveAlpha: true } : {}),
              ...(doc.gamutView ? { gamutView: doc.gamutView } : {}),
            },
          );
          const readings: (string | number[])[] = [];
          try {
            for (const { frame, region } of requests) {
              await preview.prepareFrame(frame);
              await renderer.renderCompositionFrameAsync(preview, frame);
              const pixels = preview.readPixels();
              const row = region.width * 4;
              const bytes = new Uint8Array(row * region.height);
              for (let y = 0; y < region.height; y++) {
                const from = ((region.y + y) * comp.width + region.x) * 4;
                bytes.set(pixels.subarray(from, from + row), y * row);
              }
              if (doc.read === "sums") {
                const sum = [0, 0, 0];
                for (let i = 0; i < bytes.length; i += 4) {
                  sum[0]! += bytes[i]!;
                  sum[1]! += bytes[i + 1]!;
                  sum[2]! += bytes[i + 2]!;
                }
                readings.push(sum);
                continue;
              }
              // Native in the pinned Chromium; not in TypeScript's DOM types.
              readings.push(
                (bytes as Uint8Array & { toBase64(): string }).toBase64(),
              );
            }
          } finally {
            preview.dispose();
          }
          out.push(readings);
        }
        return { ok: true as const, out };
      } catch (error) {
        return {
          ok: false as const,
          diagnostics: renderer.passageDiagnostics(error),
        };
      }
    },
    {
      docs: variants.map((v) => ({
        json: JSON.stringify(v.composition),
        preserveAlpha: v.preserveAlpha,
        read: v.read,
        gamutView: v.gamutView,
      })),
      preparedMedia,
      backend,
      requests: requests.map((r) => ({ frame: r.frame, region: r.region })),
    },
  );
  if (!result.ok)
    throw new PassageError(result.diagnostics as PassageDiagnostic[]);
  return result.out.map((readings) =>
    readings.map((reading) =>
      typeof reading === "string"
        ? Buffer.from(reading, "base64")
        : (reading as [number, number, number]),
    ),
  );
}
