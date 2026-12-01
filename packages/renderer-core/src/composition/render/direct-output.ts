/**
 * CG8: the direct high-bit output path's eligibility.
 *
 * A composition whose every frame is one opaque video source drawn at
 * identity over the whole frame, with only pointwise `grade.*` effects, can
 * be computed by the float64 source stage and quantized once at 16 bits for
 * a high-bit delivery profile, bypassing the 8-bit compositor. Anything else
 * is exported at 8-bit precision with the `comp-output-precision` warning.
 * Design: docs/color-grading-cg8-decisions.md § 4.
 *
 * Eligibility reads the render graph both backends draw from, frame by
 * frame, so it follows the renderer's own placement, time sampling and
 * source-stage rules instead of re-deriving them from the schema.
 */
import type {
  Composition,
  CompositionMediaColor,
} from "@still-shift/scene-contract";
import type { SourceEncoding } from "@still-shift/color-science";
import { evaluateComp } from "../evaluate/evaluate.ts";
import {
  sourceEncodingOf,
  takeSourceStage,
  type SourceStage,
} from "./float-grade.ts";
import {
  buildRenderGraph,
  type DrawOp,
  type ImageContent,
  type RenderEffect,
  type RenderGraphOptions,
  type RenderOp,
} from "./graph.ts";

/** What the direct path computes for one frame: one decoded source frame through `stage`. */
export type DirectFrame = {
  readonly asset: string;
  readonly sourceFrame: number;
  readonly stage: SourceStage;
};
export type DirectOutputEligibility =
  | { readonly eligible: true; readonly frames: readonly DirectFrame[] }
  | {
      readonly eligible: false;
      /** The first reason, with the frame it was found on when per-frame. */
      readonly reason: string;
      readonly frame?: number;
    };

const IDENTITY = [1, 0, 0, 1, 0, 0] as const;
const isIdentity = (m: readonly number[]) =>
  m.length === 6 && m.every((v, i) => v === IDENTITY[i]);

/** A frame's single draw, unwrapped from a plain isolate, or the reason it is not one. */
function singleDraw(
  ops: readonly RenderOp[],
): { draw: DrawOp; effects: RenderEffect[] } | string {
  if (ops.length !== 1)
    return ops.length
      ? `${ops.length} layers draw on the frame`
      : "nothing draws";
  const op = ops[0]!;
  if (op.kind === "draw") return { draw: op, effects: [] };
  if (op.kind !== "isolate")
    return `layer "${op.layer}" is not a plain draw (${op.kind})`;
  if (op.masks.length) return `layer "${op.layer}" has masks`;
  if (op.matte) return `layer "${op.layer}" has a track matte`;
  if (op.opacity !== 1) return `layer "${op.layer}" is not fully opaque`;
  if (op.blend !== "normal") return `layer "${op.layer}" blends ${op.blend}`;
  if (op.clips.length) return `layer "${op.layer}" is clipped`;
  if (op.lighting) return `layer "${op.layer}" is lit`;
  if (op.ops.length !== 1 || op.ops[0]!.kind !== "draw")
    return `layer "${op.layer}" draws more than one source`;
  return { draw: op.ops[0] as DrawOp, effects: [...op.effects] };
}

function frameStage(
  comp: Composition,
  ops: readonly RenderOp[],
  alphaSources: ReadonlySet<string>,
): DirectFrame | string {
  const single = singleDraw(ops);
  if (typeof single === "string") return single;
  const { draw, effects } = single;
  const content = draw.content;
  if (content.type !== "image" || !content.media?.pair)
    return `layer "${draw.layer}" is not a video`;
  const image: ImageContent = content;
  const media = content.media;
  const pair = content.media.pair;
  if (draw.opacity !== 1) return `layer "${draw.layer}" is not fully opaque`;
  if (draw.blend !== "normal")
    return `layer "${draw.layer}" blends ${draw.blend}`;
  if (draw.clips.length || draw.paintBlur || draw.projection)
    return `layer "${draw.layer}" is clipped, blurred or projected`;
  if (!isIdentity(draw.matrix))
    return `layer "${draw.layer}" is moved, scaled or rotated`;
  if (image.width !== comp.width || image.height !== comp.height)
    return `layer "${draw.layer}" is not the composition size`;
  if (image.rasterize !== "draw" || image.clip || image.plane)
    return `layer "${draw.layer}" is not a plain draw`;
  const asset = comp.assets.find((a) => a.id === media.asset);
  if (!asset || asset.type !== "video")
    return `layer "${draw.layer}" is not a video`;
  if (asset.width !== comp.width || asset.height !== comp.height)
    return `source "${asset.id}" is ${asset.width}×${asset.height}, not the composition size`;
  if (pair.first !== pair.second && pair.mix !== 0)
    return `layer "${draw.layer}" blends two source frames`;
  // Every remaining effect must be a pointwise grade the stage can take.
  const remaining = [...effects];
  const taken = takeSourceStage(remaining);
  if (remaining.length)
    return `layer "${draw.layer}" has effect "${remaining[0]!.effect}", which is not a pointwise grade`;
  const scene = media.scene;
  // A legacy decode keeps the source's alpha, which the 16-bit stage (always
  // opaque) would drop; a scene stage decodes opaque planes on both paths.
  if (!scene && alphaSources.has(asset.id))
    return `source "${asset.id}" carries alpha`;
  const stage: SourceStage = scene
    ? { ...scene, effects: [...scene.effects, ...taken] }
    : legacyStage(asset.color, taken);
  if (scene && taken.length)
    return `layer "${draw.layer}" grades after its source stage`;
  return { asset: asset.id, sourceFrame: pair.first, stage };
}

function legacyStage(
  color: CompositionMediaColor,
  effects: RenderEffect[],
): SourceStage {
  const encoding: SourceEncoding = sourceEncodingOf(color);
  return { working: "legacy-srgb", encoding, effects };
}

/**
 * Decide, before rendering, whether `comp` can take the direct high-bit
 * path. Frames are analysed in order and the first failing frame is
 * reported, so a title that appears late is still found.
 */
export function directOutputEligibility(
  comp: Composition,
  /** Graph options; the export page passes its prepared LUTs. */
  options: RenderGraphOptions = {},
  /** Video assets whose source carries alpha (probed when media is prepared). */
  alphaSources: ReadonlySet<string> = new Set(),
): DirectOutputEligibility {
  const visual = comp.layers.filter((layer) => layer.type !== "audio");
  if (visual.length !== 1)
    return {
      eligible: false,
      reason: `the composition has ${visual.length} visual layers, not one clip`,
    };
  if (visual[0]!.type !== "video")
    return {
      eligible: false,
      reason: `layer "${visual[0]!.id}" is ${visual[0]!.type}, not video`,
    };
  const frames: DirectFrame[] = [];
  for (let frame = 0; frame < comp.frameCount; frame++) {
    // Errors propagate: the composition is one video layer here, so a graph
    // that cannot be built is a frame the renderer cannot draw either, not a
    // reason to export at 8 bits.
    const graph = buildRenderGraph(
      comp,
      evaluateComp(comp, frame, options),
      options,
    );
    const result: DirectFrame | string = graph.spatial
      ? "the frame is spatial"
      : graph.root.colorSpace === "linear-srgb"
        ? "the composition blends in linear light"
        : frameStage(comp, graph.root.ops, alphaSources);
    if (typeof result === "string")
      return { eligible: false, reason: result, frame };
    frames.push(result);
  }
  return { eligible: true, frames };
}
