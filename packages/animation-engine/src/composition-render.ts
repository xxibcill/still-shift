import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import {
  AnimationEngineError,
  type Composition,
  type CompositionDiagnostic,
} from "@still-shift/scene-contract";
import type { CompositionMediaPreparationOptions } from "./composition-media.ts";
import type {
  CompositionFontCoverageProfile,
  CompositionFontCoverageReport,
} from "./composition-font-coverage.ts";
import {
  COMPOSITION_EVALUATOR_VERSION,
  evaluateComp,
} from "../../renderer-core/src/composition/evaluate/evaluate.ts";
import type { EvaluatedLayerTree } from "../../renderer-core/src/composition/evaluate/types.ts";
import {
  compositionScene,
  type CompositionBackend,
  type CompositionRendererVersion,
  type CompositionScene,
} from "../../renderer-core/src/composition/render/renderer.ts";
import {
  exportScene,
  CompositionNodeMemory,
  serializeCompositionNodeJson,
  type ExportMetrics,
  type ExportRequest,
  COMPOSITION_OUTPUT_VERSION,
  compositionOutputProfile,
} from "@still-shift/execution-runtime/export";
import { directOutputEligibility } from "../../renderer-core/src/composition/render/direct-output.ts";
import {
  readCompositionSource,
  type CompositionSource,
} from "./composition-source.ts";
import { assertNativeAppearanceCodeIdentity } from "./native3d-appearance-identity.ts";
import {
  createNativeObservationRequestVersions,
  type NativeMechanismExecution,
} from "./native-observation.ts";

const hash = (bytes: Uint8Array | string) =>
  `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

export type LoadedComposition = CompositionSource & { scene: CompositionScene };

function reportsFontCoverage(loaded: CompositionSource) {
  const coverage = loaded.fontCoverage;
  return (
    coverage.profile === "strict" ||
    !coverage.covered ||
    coverage.fallbackRuns.length > 0 ||
    loaded.composition.assets.some(
      (asset) => asset.type === "font" && asset.fallbacks?.length,
    )
  );
}

/** Prepare an inspected composition source for a selected renderer backend. */
export async function loadComposition(
  compositionPath: string,
  backend?: CompositionBackend,
  options: CompositionMediaPreparationOptions & {
    nodeMemory?: CompositionNodeMemory;
    fontCoverage?: CompositionFontCoverageProfile;
  } = {},
): Promise<LoadedComposition> {
  const source = await readCompositionSource(compositionPath, {
    ...options,
    ...(backend === undefined ? {} : { backend }),
  });
  return {
    ...source,
    scene: {
      ...compositionScene(
        source.composition,
        backend ?? (source.preparedNative3D ? "webgl2" : "canvas2d"),
      ),
      ...(source.preparedMedia ? { preparedMedia: source.preparedMedia } : {}),
      ...(source.preparedAudio ? { preparedAudio: source.preparedAudio } : {}),
      ...(source.preparedNative3D
        ? { preparedNative3D: source.preparedNative3D }
        : {}),
      ...(source.nativeAppearanceCodeIdentity
        ? {
            nativeAppearanceCodeIdentity: source.nativeAppearanceCodeIdentity,
            nativeAppearanceCodeSha256: source.nativeAppearanceCodeSha256!,
          }
        : {}),
    },
  };
}

export type CompositionRenderResult = {
  schemaVersion: "composition-result-1";
  status: "rendered";
  composition: string;
  rendererVersion: CompositionRendererVersion;
  evaluatorVersion: typeof COMPOSITION_EVALUATOR_VERSION;
  fps: number;
  frameCount: number;
  durationMs: number;
  outputPath: string;
  sceneManifestPath: string;
  /** Validation warnings for the rendered composition. */
  warnings: CompositionDiagnostic[];
  /** Non-empty when text used generic browser faces: output is then not
   * reproducible on other machines or browser versions. */
  systemFontLayers: string[];
  /**
   * ET1 exact-copy font coverage. Present when the profile is strict, a font
   * declares fallbacks, or coverage found gaps; omitted otherwise so earlier
   * results keep their bytes.
   */
  fontCoverage?: CompositionFontCoverageReport;
  checksums: { source: string; scene: string; output: string };
  metrics: ExportMetrics;
};

/**
 * CG8: how a high-bit delivery profile gets its pixels. An eligible
 * composition (one full-frame clip with pointwise grades) over raw transport
 * takes the direct path: 16-bit frames from the float64 source stage. Any
 * other high-bit export carries the 8-bit composite and warns
 * `comp-output-precision` with the reason
 * (docs/color-grading-cg8-decisions.md § 4).
 */
export function outputPrecision(
  composition: Composition,
  format: ExportRequest["format"],
  transport: ExportRequest["transport"],
  /** Video assets whose source carries alpha (`mediaAlphaSources`). */
  alphaSources: readonly string[] = [],
): { directOutput: boolean; warning?: CompositionDiagnostic } {
  if (format === undefined) return { directOutput: false };
  const profile = compositionOutputProfile(format);
  if (profile.bitDepth <= 8) return { directOutput: false };
  const eligibility = directOutputEligibility(
    composition,
    {},
    new Set(alphaSources),
  );
  const reason = !eligibility.eligible
    ? `${eligibility.reason}${eligibility.frame === undefined ? "" : ` (frame ${eligibility.frame})`}`
    : transport !== undefined && transport !== "raw_rgba"
      ? `--transport ${transport} carries 8-bit frames; use raw_rgba or omit it`
      : undefined;
  if (reason === undefined) return { directOutput: true };
  return {
    directOutput: false,
    warning: {
      code: "comp-output-precision",
      severity: "warning",
      message: `${format} is a ${profile.bitDepth}-bit profile but this export carries 8-bit precision; the direct high-bit path does not apply: ${reason}`,
      path: "format",
    },
  };
}

/**
 * CG6: paths of enabled `grade.key` effects whose authored `view` (gray key,
 * highlight, high contrast) is a nonzero number. A view replaces the graded
 * pixels with the matte, so export refuses one rather than deliver it. A
 * keyframed or driven view is decided per frame by `keyMatteViewFrames`.
 */
export function keyMatteViews(composition: Composition) {
  const paths: string[] = [];
  for (const scope of keyScopes(composition))
    scope.layers.forEach((layer, i) => {
      if (layer.enabled === false) return;
      (layer.effects ?? []).forEach((effect, k) => {
        const view = effect.params?.view;
        if (
          effect.effect === "grade.key" &&
          effect.enabled !== false &&
          typeof view === "number" &&
          view !== 0
        )
          paths.push(`${scope.path}layers.${i}.effects.${k}.params.view`);
      });
    });
  return paths;
}

const keyScopes = (composition: Composition) => [
  { path: "", layers: composition.layers },
  ...(composition.precomps ?? []).map((p, i) => ({
    path: `precomps.${i}.`,
    layers: p.layers,
  })),
];

/**
 * CG6: every way an enabled `grade.key` view can reach exported frames. The
 * authored nonzero views (`keyMatteViews`) first; then, when a view can
 * change over time (it is keyframed, or the composition has drivers,
 * periodic motion, expressions or behaviours, which can target
 * `effects[<id>].view`), each frame is evaluated and the first frame whose
 * visible layers hold an enabled key with a nonzero view is reported, as
 * property paths (`<precomp layer>/<layer>.effects[<id>].view at frame n`).
 */
export function keyMatteViewFrames(composition: Composition): string[] {
  const literal = keyMatteViews(composition);
  if (literal.length) return literal;
  const keys = keyScopes(composition).flatMap((scope) =>
    scope.layers.flatMap((layer) =>
      layer.enabled === false
        ? []
        : (layer.effects ?? []).filter(
            (effect) =>
              effect.effect === "grade.key" && effect.enabled !== false,
          ),
    ),
  );
  const varies =
    keys.some(
      (effect) =>
        effect.params?.view !== undefined &&
        typeof effect.params.view !== "number",
    ) ||
    Boolean(
      composition.drivers?.length ||
        composition.periodic?.length ||
        Object.keys(composition.expressions ?? {}).length ||
        composition.behaviours?.length,
    );
  if (!keys.length || !varies) return [];
  const found: string[] = [];
  const visit = (tree: EvaluatedLayerTree, scope: string) => {
    for (const layer of tree.layers) {
      if (!layer.visible) continue;
      for (const effect of layer.effects)
        if (
          effect.enabled &&
          effect.effect === "grade.key" &&
          effect.params.view !== 0
        )
          found.push(`${scope}${layer.id}.effects[${effect.id}].view`);
      if (layer.precomp) visit(layer.precomp, `${scope}${layer.id}/`);
    }
  };
  for (let frame = 0; frame < composition.frameCount; frame++) {
    visit(evaluateComp(composition, frame), "");
    if (found.length)
      return [...new Set(found)].map((path) => `${path} at frame ${frame}`);
  }
  return [];
}

/** Export through the pinned browser; explicit profiles support editor and social delivery. */
export async function renderComposition(request: {
  compositionPath: string;
  /** Optional parent so preparation and export contend within one Node allowance. */
  nodeMemory?: CompositionNodeMemory;
  outputPath: string;
  signal?: AbortSignal | undefined;
  transport?: ExportRequest["transport"];
  backend?: CompositionBackend;
  cacheDirectory?: string;
  format?: ExportRequest["format"];
  workers?: ExportRequest["workers"];
  cacheStatic?: boolean;
  nativeMechanism?: NativeMechanismExecution;
  /** Recheck the owning episode's source edges before native output publication. */
  validateNativeSourceEdges?: () => Promise<void>;
  /** Recheck owning source revisions before guarded composition publication. */
  validateSourceEdges?: () => Promise<void>;
  /** ET1: raise exact-copy font coverage to strict before any browser work. */
  fontCoverage?: CompositionFontCoverageProfile;
}): Promise<CompositionRenderResult> {
  request.signal?.throwIfAborted();
  if (
    (request.workers !== undefined &&
      (!Number.isInteger(request.workers) ||
        request.workers < 1 ||
        request.workers > 4)) ||
    (request.cacheStatic !== undefined &&
      typeof request.cacheStatic !== "boolean")
  )
    throw new AnimationEngineError(
      "SCENE_INVALID",
      "Composition workers must be 1..4 and cacheStatic must be boolean",
    );
  const nodeMemory = new CompositionNodeMemory(request.nodeMemory);
  try {
    const loaded = await loadComposition(
      request.compositionPath,
      request.backend,
      {
        nodeMemory,
        signal: request.signal,
        ...(request.cacheDirectory
          ? { cacheDirectory: request.cacheDirectory }
          : {}),
        ...(request.fontCoverage ? { fontCoverage: request.fontCoverage } : {}),
      },
    );
    const views = keyMatteViewFrames(loaded.composition);
    if (views.length)
      throw new AnimationEngineError(
        "SCENE_INVALID",
        `A grade.key matte view is for preview and comp grade key, not export: set view to 0 at ${views.join(", ")}`,
      );
    const { width, height } = loaded.scene.canvas;
    const precision = outputPrecision(
      loaded.composition,
      request.format,
      request.transport,
      loaded.mediaAlphaSources,
    );
    const nativeObservation = await createNativeObservationRequestVersions(
      loaded,
      request.nativeMechanism,
      { signal: request.signal },
    );
    if (request.validateNativeSourceEdges && !nativeObservation)
      throw new AnimationEngineError(
        "SCENE_INVALID",
        "Native source-edge validation requires prepared native sources",
      );
    if (
      request.validateSourceEdges &&
      !nativeObservation &&
      request.format === undefined &&
      request.workers === undefined &&
      request.cacheStatic === undefined
    )
      throw new AnimationEngineError(
        "SCENE_INVALID",
        "Composition source-edge validation requires an explicit guarded profile or worker/cache protocol",
      );
    if (request.format === undefined && (width % 2 !== 0 || height % 2 !== 0))
      throw new AnimationEngineError(
        "SCENE_INVALID",
        `MP4 export requires even width and height; received ${width} × ${height}`,
      );
    const outputPath = resolve(request.outputPath);
    const sceneManifestPath = `${outputPath}.scene.json`;
    for (const path of [
      outputPath,
      sceneManifestPath,
      `${outputPath}.result.json`,
    ])
      try {
        await stat(path);
        throw new AnimationEngineError(
          "SCENE_INVALID",
          `Output already exists: ${path}`,
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    // The renderer and evaluator versions participate in cache identity.
    const manifest = serializeCompositionNodeJson(
      nodeMemory,
      {
        schemaVersion: "composition-render-1",
        rendererVersion: loaded.scene.rendererVersion,
        evaluatorVersion: COMPOSITION_EVALUATOR_VERSION,
        sourcePath: loaded.sourcePath,
        sourceChecksum: loaded.sourceChecksum,
        systemFontLayers: loaded.systemFontLayers,
        scene: loaded.scene,
        assetPaths: loaded.assetPaths,
        ...(request.format
          ? {
              outputProfile: {
                version: COMPOSITION_OUTPUT_VERSION,
                format: request.format,
                ...(precision.directOutput ? { directOutput: true } : {}),
              },
            }
          : {}),
      },
      2,
      "\n",
    );
    const manifestBytes = manifest.text;
    let result!: CompositionRenderResult;
    await exportScene({
      nodeMemory,
      ...(nativeObservation ? { nativeObservation } : {}),
      scene: loaded.scene,
      signal: request.signal,
      sourcePath: loaded.sourcePath,
      depthPath: null,
      assetPaths: loaded.assetPaths,
      ...(loaded.preparedAudio
        ? {
            audioInput: {
              path: loaded.assetPaths[loaded.preparedAudio.resource.id]!,
              sha256: loaded.preparedAudio.resource.sha256,
              byteLength: loaded.preparedAudio.resource.byteLength,
              sampleCount: loaded.preparedAudio.sampleCount,
            },
          }
        : {}),
      outputPath,
      sceneManifestContents: manifestBytes,
      transport: precision.directOutput
        ? "raw_rgba"
        : (request.transport ?? "png_pipe"),
      ...(precision.directOutput ? { directOutput: true as const } : {}),
      ...(request.workers === undefined ? {} : { workers: request.workers }),
      ...(request.cacheStatic === undefined
        ? {}
        : { cacheStatic: request.cacheStatic }),
      ...(loaded.preparedNative3D ||
      request.format ||
      request.workers !== undefined ||
      request.cacheStatic !== undefined
        ? {
            ...(request.format ? { format: request.format } : {}),
            expectedSourceChecksum: loaded.sourceChecksum,
            validateSources: async () => {
              const verified = await readCompositionSource(
                request.compositionPath,
                {
                  signal: request.signal,
                  nodeMemory,
                  ...(request.cacheDirectory
                    ? { cacheDirectory: request.cacheDirectory }
                    : {}),
                  ...(request.fontCoverage
                    ? { fontCoverage: request.fontCoverage }
                    : {}),
                },
              );
              if (verified.sourceChecksum !== loaded.sourceChecksum)
                throw Error(
                  "Composition source changed before output publication",
                );
              if (loaded.nativeAppearanceCodeIdentity)
                await assertNativeAppearanceCodeIdentity(
                  loaded.nativeAppearanceCodeIdentity,
                );
              if (
                loaded.preparedNative3D &&
                JSON.stringify(verified.preparedNative3D) !==
                  JSON.stringify(loaded.preparedNative3D)
              )
                throw Error(
                  "Native source transport changed before output publication",
                );
              await request.validateNativeSourceEdges?.();
              await request.validateSourceEdges?.();
            },
          }
        : {}),
      resultManifestContents: (metrics) => {
        result = {
          schemaVersion: "composition-result-1",
          status: "rendered",
          composition: loaded.composition.id,
          rendererVersion: loaded.scene.rendererVersion,
          evaluatorVersion: COMPOSITION_EVALUATOR_VERSION,
          fps: loaded.scene.timeline.fps,
          frameCount: metrics.frameCount,
          durationMs: loaded.scene.timeline.durationMs,
          outputPath,
          sceneManifestPath,
          warnings: precision.warning
            ? [...loaded.warnings, precision.warning]
            : loaded.warnings,
          systemFontLayers: loaded.systemFontLayers,
          ...(reportsFontCoverage(loaded)
            ? { fontCoverage: loaded.fontCoverage }
            : {}),
          checksums: {
            source: loaded.sourceChecksum,
            scene: hash(manifestBytes),
            output: metrics.outputChecksum,
          },
          metrics,
        };
        return `${JSON.stringify(result, null, 2)}\n`;
      },
    });
    return result;
  } finally {
    nodeMemory.dispose();
  }
}
