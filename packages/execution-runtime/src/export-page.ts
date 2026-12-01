import { allocateRenderMetadata } from "../../renderer-core/src/managed-metadata.ts";
import { directOutputEligibility } from "../../renderer-core/src/composition/render/direct-output.ts";
import { sourceStagePixels } from "../../renderer-core/src/composition/render/float-grade.ts";
import { compositionMediaFrameId } from "@still-shift/scene-contract";
import {
  NATIVE3D_OBSERVATION_LIMITS,
  type NativeObservedSampleV3,
} from "@still-shift/scene-contract";
import { uploadNativeObservationPacketVersions } from "./native-observation-upload.ts";
import { assertCompositionEffectVersions } from "@still-shift/renderer-core";
import {
  allocateRenderPixels,
  createRenderCanvas,
  readRenderImageData,
  releaseRenderCanvas,
  releaseRenderPixels,
  type ManagedMemory,
  createCompositionPreview,
  createCompositionPreviewAsync,
  renderCompositionFrameAsync,
  createWebGLPreview,
  createIllustratedPreview,
  loadCompositionResources,
  loadIllustratedImages,
  type CompositionScene,
  type CompositionPreview,
} from "@still-shift/renderer-core";
import {
  compositionFrameAssignment,
  type CompositionFrameDistribution,
} from "./composition-frame-assignment.ts";
import { CompositionExportMemory } from "./composition-export-memory.ts";
import { compositionSurfaceExchange } from "./composition-surface-client.ts";
import type { ExportableScene } from "./export-worker.ts";
import type { FrameTransport } from "./transport.ts";
import {
  captureFrame,
  frameUploadBody,
  withManagedFrame,
} from "./composition-frame-capture.ts";

import type { CompositionWorkerStatistics } from "./composition-export-statistics.ts";

export type BrowserExportResult = {
  nativeObservationStatistics?: { outputFrames: number; passCount: number };
  compositionStatistics?: CompositionWorkerStatistics;
  memory?: {
    beforeAcknowledgement: ManagedMemory["statistics"];
    afterAcknowledgement?: ManagedMemory["statistics"];
  };
  frameRenderAverageMs: number;
  frameRenderP95Ms: number;
  frameUploadAverageMs: number;
  frameUploadP95Ms: number;
  gpuRenderer: string;
  work?: {
    worker: number;
    frames: { index: number; renderMs: number; uploadMs: number }[];
    sourceStatistics?: ReturnType<
      NonNullable<CompositionPreview["sourceCacheStatistics"]>
    >;
    renderStatistics?: ReturnType<
      NonNullable<CompositionPreview["renderStatistics"]>
    >;
    rootStatistics?: ReturnType<
      NonNullable<CompositionPreview["rootCacheStatistics"]>
    >;
    cacheStatistics?: ReturnType<
      NonNullable<CompositionPreview["surfaceCacheStatistics"]>
    >;
  };
};

export type BrowserFrameWork = {
  worker: number;
  workers: number;
  credential: string;
  distribution?: CompositionFrameDistribution;
  concurrentWorkers?: number;
  surfaceCache?: { scopeKey: string; byteLimit: number };
};

export type BrowserCompositionOutput = {
  preserveAlpha: boolean;
  canonicalCapture: boolean;
  /**
   * CG8: capture each frame from the float64 source stage at 16 bits
   * (rgba64le, raw transport) instead of the 8-bit canvas. Node decided the
   * composition is eligible; the page re-decides and refuses a mismatch.
   */
  directOutput?: true;
  work?: BrowserFrameWork;
  nativeObservation?: {
    exportId: string;
    worker: 0;
    credential: string;
    executionSha256: string;
    packetVersion?:
      | "native3d-observed-output-frame-2"
      | "native3d-observed-output-frame-3";
    maximumPacketBytes: number;
  };
};

declare global {
  interface Window {
    prepareStillShiftExportTransfer?: (
      value: unknown,
    ) => ReturnType<CompositionExportMemory["prepareTransfer"]>;
    readStillShiftExportTransfer?: (
      offset: number,
    ) => ReturnType<CompositionExportMemory["readTransfer"]>;
    acknowledgeStillShiftExport?: () => Promise<ManagedMemory["statistics"]>;
    runStillShiftExport?: (
      scene: ExportableScene,
      hasDepth: boolean,
      transport: FrameTransport,
      output?: BrowserCompositionOutput,
    ) => Promise<BrowserExportResult>;
  }
}

const loadImage = async (path: string): Promise<HTMLImageElement> => {
  const image = new Image();
  image.src = path;
  await image.decode();
  return image;
};

const summarizeTimings = (timings: number[]) => {
  timings.sort((a, b) => a - b);
  return {
    averageMs:
      timings.reduce((total, value) => total + value, 0) / timings.length,
    p95Ms: timings[Math.ceil(timings.length * 0.95) - 1]!,
  };
};

const isComposition = (scene: ExportableScene): scene is CompositionScene =>
  "schemaVersion" in scene && scene.schemaVersion === "composition-scene-1";

const exportMemory = new CompositionExportMemory();
window.prepareStillShiftExportTransfer = (value) =>
  exportMemory.prepareTransfer(value);
window.readStillShiftExportTransfer = (offset) =>
  exportMemory.readTransfer(offset);
window.acknowledgeStillShiftExport = () => exportMemory.acknowledge();
window.runStillShiftExport = async (scene, hasDepth, transport, output) => {
  if (isComposition(scene)) {
    const result = await exportMemory.run(
      output?.work?.concurrentWorkers ?? output?.work?.workers ?? 1,
      () => exportComposition(scene, transport, output),
    );
    result.value.memory = { beforeAcknowledgement: result.memory };
    return result.value;
  }
  if (output)
    throw Error("Composition output profiles require a composition scene");
  const illustrated = "recipe" in scene;
  const source = illustrated ? null : await loadImage("/_export/source");
  const depth =
    !illustrated && hasDepth ? await loadImage("/_export/depth") : null;
  if (
    !illustrated &&
    source &&
    (source.naturalWidth !== scene.source.width ||
      source.naturalHeight !== scene.source.height ||
      (depth &&
        (depth.naturalWidth !== scene.source.width ||
          depth.naturalHeight !== scene.source.height)))
  ) {
    throw new Error("Export assets differ from resolved scene dimensions");
  }
  const canvas = document.createElement("canvas");
  canvas.width = scene.canvas.width;
  canvas.height = scene.canvas.height;
  document.body.append(canvas);
  const preview = illustrated
    ? createIllustratedPreview(
        canvas,
        scene,
        await loadIllustratedImages(scene, (id) => `/_export/assets/${id}`),
      )
    : await createWebGLPreview(canvas, scene, source!, depth);
  const gl = illustrated ? null : canvas.getContext("webgl2");
  if (!illustrated && !gl)
    throw new Error("WebGL2 is unavailable in export browser");
  const gpuInfo = gl?.getExtension("WEBGL_debug_renderer_info");
  const gpuRenderer =
    gl && gpuInfo
      ? String(gl.getParameter(gpuInfo.UNMASKED_RENDERER_WEBGL))
      : gl
        ? String(gl.getParameter(gl.RENDERER))
        : "Canvas2D illustrated compositor";
  return renderFrames(
    scene.timeline.frameCount,
    (frame) => {
      preview.renderFrame(frame);
    },
    () => preview.dispose(),
    canvas,
    gl,
    transport,
    gpuRenderer,
  );
};

const exportComposition = async (
  scene: CompositionScene,
  transport: FrameTransport,
  output?: BrowserCompositionOutput,
): Promise<BrowserExportResult> => {
  const work = output?.work;
  if (
    work &&
    (!Number.isInteger(work.workers) ||
      work.workers < 1 ||
      work.workers > 4 ||
      work.workers > scene.timeline.frameCount ||
      !Number.isInteger(work.worker) ||
      work.worker < 0 ||
      work.worker >= work.workers ||
      (work.concurrentWorkers !== undefined &&
        (!Number.isInteger(work.concurrentWorkers) ||
          work.concurrentWorkers < 1 ||
          work.concurrentWorkers > work.workers)))
  )
    throw Error("Composition browser frame assignment is invalid");
  const source2 =
    scene.preparedNative3D?.version === "composition-prepared-native3d-2";
  const source3 =
    scene.preparedNative3D?.version === "composition-prepared-native3d-3";
  const asyncNative = source2 || source3;
  const expectedPacketVersion = source3
    ? "native3d-observed-output-frame-3"
    : source2
      ? "native3d-observed-output-frame-2"
      : undefined;
  const packetVersion = output?.nativeObservation?.packetVersion;
  if (
    (packetVersion !== undefined &&
      packetVersion !== "native3d-observed-output-frame-2" &&
      packetVersion !== "native3d-observed-output-frame-3") ||
    ((asyncNative || output?.nativeObservation) &&
      expectedPacketVersion !== packetVersion)
  )
    throw Error("Native browser envelope and prepared source protocol differ");
  assertCompositionEffectVersions(scene);
  const resources = await loadCompositionResources(
    scene.composition,
    (id) => `/_export/assets/${id}`,
    {
      ...(scene.preparedMedia ? { preparedMedia: scene.preparedMedia } : {}),
      ...(scene.preparedNative3D
        ? { preparedNative3D: scene.preparedNative3D }
        : {}),
      ...(scene.nativeAppearanceCodeIdentity
        ? { appearanceCodeIdentity: scene.nativeAppearanceCodeIdentity }
        : {}),
    },
  );
  const canvas = createRenderCanvas();
  document.body.append(canvas);
  const preview = await (
    output?.work?.surfaceCache
      ? createCompositionPreviewAsync
      : createCompositionPreview
  )(canvas, scene.composition, resources, {
    backend: scene.backend ?? "canvas2d",
    collectStatistics: true,
    ...(output?.nativeObservation ? { collectNativeObservations: true } : {}),
    ...(output ? { preserveAlpha: output.preserveAlpha } : {}),
    ...(output?.work?.surfaceCache
      ? {
          surfaceCache: {
            ...output.work.surfaceCache,
            exchange: compositionSurfaceExchange({
              worker: output.work.worker,
              credential: output.work.credential,
            }),
          },
        }
      : {}),
  });
  const gl = preview.backend === "webgl2" ? canvas.getContext("webgl2") : null;
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  const renderer = gl
    ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
    : "Canvas2D";
  let cacheStatistics: NonNullable<
    BrowserExportResult["work"]
  >["cacheStatistics"];
  let sourceStatistics: NonNullable<
    BrowserExportResult["work"]
  >["sourceStatistics"];
  let renderStatistics: NonNullable<
    BrowserExportResult["work"]
  >["renderStatistics"];
  let rootStatistics: NonNullable<
    BrowserExportResult["work"]
  >["rootStatistics"];
  const result = await renderFrames(
    scene.timeline.frameCount,
    // CG8 direct path: the capture computes the frame from its decoded
    // source, so the frame is only prepared (its source made resident), not
    // composited at 8 bits and discarded.
    output?.directOutput
      ? async (frame) => {
          await preview.prepareFrame(frame);
        }
      : source2 ||
          resources.media ||
          resources.native3D ||
          output?.work?.surfaceCache
        ? async (frame) => {
            await preview.prepareFrame(frame);
            return source3
              ? (await renderCompositionFrameAsync(preview, frame))
                  .nativeObservationsV3
              : source2
                ? (await renderCompositionFrameAsync(preview, frame))
                    .nativeObservationsV2
                : preview.renderFrame(frame).nativeObservations;
          }
        : (frame) => {
            return preview.renderFrame(frame).nativeObservations;
          },
    () => {
      cacheStatistics = preview.surfaceCacheStatistics?.();
      sourceStatistics = preview.sourceCacheStatistics?.();
      rootStatistics = preview.rootCacheStatistics?.();
      renderStatistics = preview.renderStatistics?.();
      preview.dispose();
    },
    canvas,
    gl,
    transport,
    `${renderer} ${preview.rendererVersion}`,
    output?.directOutput
      ? directCapture(scene, resources, transport)
      : output?.canonicalCapture && transport === "raw_rgba"
        ? () => Promise.resolve(preview.readPixels().buffer as ArrayBuffer)
        : undefined,
    output?.work,
    output?.nativeObservation,
  );
  if (!renderStatistics)
    throw Error("Composition export omitted submission statistics");
  result.compositionStatistics = {
    render: renderStatistics,
    ...(cacheStatistics ? { surfaces: cacheStatistics } : {}),
    ...(sourceStatistics ? { sources: sourceStatistics } : {}),
    ...(rootStatistics ? { roots: rootStatistics } : {}),
  };
  if (result.work && cacheStatistics)
    result.work.cacheStatistics = cacheStatistics;
  if (result.work && sourceStatistics)
    result.work.sourceStatistics = sourceStatistics;
  if (result.work && renderStatistics)
    result.work.renderStatistics = renderStatistics;
  if (result.work && rootStatistics)
    result.work.rootStatistics = rootStatistics;
  return result;
};

/**
 * CG8 direct high-bit capture: the frame's decoded source (resident once
 * `prepareFrame` has run; the frame is not composited) through the float64 source stage, rounded once
 * to 16 bits, as little-endian RGBA64. Eligibility is re-decided here from
 * the same graph code, with the page's prepared LUTs.
 */
function directCapture(
  scene: CompositionScene,
  resources: Awaited<ReturnType<typeof loadCompositionResources>>,
  transport: FrameTransport,
) {
  if (transport !== "raw_rgba")
    throw Error("Direct high-bit capture requires raw_rgba transport");
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1)
    throw Error("Direct high-bit capture requires a little-endian host");
  const comp = scene.composition;
  // A mismatch with Node's decision fails the export on purpose; never fall
  // back to the 8-bit capture here. The manifest and metrics already record
  // `directOutput: true`, so a silent fallback would make them false
  // (docs/color-grading-cg8-decisions.md § 4).
  const direct = directOutputEligibility(
    comp,
    resources.luts ? { luts: resources.luts } : {},
  );
  if (!direct.eligible)
    throw Error(
      `Direct high-bit output was requested but the page finds it ineligible: ${direct.reason}`,
    );
  const { width, height } = comp;
  // A legacy frame's 8-bit decode widened ×257. The canvas, its readback
  // and the samples are all charged to managed memory (about 66 MB of samples
  // at 4K) and released once the frame is computed.
  const legacySamples = (source: CanvasImageSource) => {
    const canvas = createRenderCanvas();
    try {
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(source, 0, 0);
      const rgba = readRenderImageData(context, 0, 0, width, height).data;
      try {
        const samples = allocateRenderPixels(
          rgba.length * 2,
          () => new Uint16Array(rgba.length),
        );
        for (let i = 0; i < rgba.length; i++) {
          // Node refuses sources that carry alpha; a transparent pixel here
          // would be exported opaque, so fail rather than drop it.
          if ((i & 3) === 3 && rgba[i] !== 255) {
            releaseRenderPixels(samples);
            throw Error(
              "Direct high-bit capture found a transparent source pixel; the direct path cannot carry alpha",
            );
          }
          samples[i] = rgba[i]! * 257;
        }
        return samples;
      } finally {
        releaseRenderPixels(rgba);
      }
    } finally {
      releaseRenderCanvas(canvas);
    }
  };
  return async (frame: number): Promise<ArrayBuffer> => {
    const target = direct.frames[frame];
    if (!target) throw Error(`Direct high-bit frame ${frame} is missing`);
    const id = compositionMediaFrameId(target.asset, target.sourceFrame);
    const legacy = target.stage.working === "legacy-srgb";
    const image = legacy ? resources.images.get(id) : undefined;
    if (legacy && !image)
      throw Error(`Direct high-bit frame ${id} is not resident`);
    const samples = image
      ? legacySamples(image)
      : resources.sceneFrames?.get(id)?.samples;
    if (!samples) throw Error(`Direct high-bit frame ${id} is not resident`);
    try {
      const size = width * height * 8;
      const bytes = allocateRenderPixels(size, () => new Uint8Array(size));
      sourceStagePixels(
        samples,
        width,
        height,
        target.stage,
        new Uint16Array(bytes.buffer, bytes.byteOffset, width * height * 4),
      );
      return bytes.buffer as ArrayBuffer;
    } finally {
      // Only the legacy samples are this capture's; scene frames stay resident.
      if (image) releaseRenderPixels(samples);
    }
  };
}

const renderFrames = async (
  frameCount: number,
  renderFrame: (
    frame: number,
  ) =>
    | void
    | readonly NativeObservedSampleV3[]
    | Promise<void | readonly NativeObservedSampleV3[]>,
  dispose: () => void,
  canvas: HTMLCanvasElement,
  gl: WebGL2RenderingContext | null,
  transport: FrameTransport,
  gpuRenderer: string,
  capture?: (frame: number) => Promise<ArrayBuffer | Blob>,
  work?: BrowserFrameWork,
  nativeObservation?: BrowserCompositionOutput["nativeObservation"],
): Promise<BrowserExportResult> => {
  if (
    nativeObservation &&
    (nativeObservation.worker !== 0 ||
      (work && (work.worker !== 0 || work.workers !== 1)) ||
      !Number.isSafeInteger(nativeObservation.maximumPacketBytes) ||
      nativeObservation.maximumPacketBytes < 1 ||
      nativeObservation.maximumPacketBytes >
        NATIVE3D_OBSERVATION_LIMITS.packetBytes)
  )
    throw Error("Native observation browser assignment is invalid");
  let observedOutputFrames = 0,
    observedPassCount = 0;
  const assignment = compositionFrameAssignment(
    frameCount,
    work?.workers ?? 1,
    work?.worker ?? 0,
    work?.distribution,
  );
  const assignedFrames = Math.ceil(
    (assignment.end - assignment.start) / assignment.step,
  );
  // Timing arrays, sort workspace and optional RPC rows remain owned until Node
  // receives the result. Reserve their complete bounded capacity before rendering.
  const records = allocateRenderMetadata(
    512 + assignedFrames * (work ? 192 : 80),
    () => ({
      timings: [] as number[],
      uploadTimings: [] as number[],
      frames: [] as NonNullable<BrowserExportResult["work"]>["frames"],
    }),
    true,
    (value) => {
      value.timings.length = 0;
      value.uploadTimings.length = 0;
      value.frames.length = 0;
    },
  );
  const { timings, uploadTimings, frames } = records;
  try {
    for (
      let frameIndex = assignment.start;
      frameIndex < assignment.end;
      frameIndex += assignment.step
    ) {
      await withManagedFrame(async () => {
        const frameStart = performance.now();
        const observations = await renderFrame(frameIndex);
        if (nativeObservation) {
          if (!observations)
            throw Error("Native export omitted its actual frame observations");
          await uploadNativeObservationPacketVersions(
            {
              outputFrame: frameIndex,
              executionSha256: nativeObservation.executionSha256,
              passes: observations,
              maximumPacketBytes: nativeObservation.maximumPacketBytes,
            },
            nativeObservation.packetVersion ??
              "native3d-observed-output-frame-1",
            async (bytes) => {
              const accepted = await fetch("/_export/native-observation", {
                method: "POST",
                headers: {
                  "x-export-id": nativeObservation.exportId,
                  "x-export-worker": "0",
                  "x-export-credential": nativeObservation.credential,
                  "x-frame-index": String(frameIndex),
                  "content-type": "application/json",
                },
                body: bytes,
              });
              if (!accepted.ok)
                throw Error(
                  `Native observation ${frameIndex} rejected: ${await accepted.text()}`,
                );
            },
          );
        }
        const frameBytes = await (capture
          ? capture(frameIndex)
          : captureFrame(canvas, gl, transport));
        timings.push(performance.now() - frameStart);
        const uploadStart = performance.now();
        const response = await fetch("/_export/frame", {
          method: "POST",
          headers: {
            "x-frame-index": String(frameIndex),
            ...(nativeObservation
              ? {
                  "x-export-id": nativeObservation.exportId,
                  "x-export-worker": "0",
                  "x-export-credential": nativeObservation.credential,
                }
              : {}),
            ...(work
              ? {
                  "x-export-worker": String(work.worker),
                  "x-export-credential": work.credential,
                }
              : {}),
          },
          body: await frameUploadBody(frameBytes),
        });
        if (!response.ok)
          throw new Error(
            `Frame ${frameIndex} upload failed: ${await response.text()}`,
          );
        if (nativeObservation) {
          observedOutputFrames++;
          observedPassCount += observations!.length;
        }
        uploadTimings.push(performance.now() - uploadStart);
        if (work)
          frames.push({
            index: frameIndex,
            renderMs: timings.at(-1)!,
            uploadMs: uploadTimings.at(-1)!,
          });
      });
    }
  } finally {
    dispose();
  }
  const render = summarizeTimings(timings);
  const upload = summarizeTimings(uploadTimings);
  return {
    frameRenderAverageMs: render.averageMs,
    frameRenderP95Ms: render.p95Ms,
    frameUploadAverageMs: upload.averageMs,
    frameUploadP95Ms: upload.p95Ms,
    gpuRenderer,
    ...(nativeObservation
      ? {
          nativeObservationStatistics: {
            outputFrames: observedOutputFrames,
            passCount: observedPassCount,
          },
        }
      : {}),
    ...(work ? { work: { worker: work.worker, frames } } : {}),
  };
};
