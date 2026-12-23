export type { AnimationEngine } from "./animation-engine.ts";
export {
  compileCommerceComposition,
  compileStoryComposition,
} from "./composition-compile.ts";
export {
  PreparedAnimationEngine,
  loadPreparedScene,
} from "./prepared-animation-engine.ts";
export { NoopAnimationEngine } from "./noop-animation-engine.ts";
export { WebGLAnimationEngine } from "./webgl-animation-engine.ts";
export {
  keyMatteViewFrames,
  keyMatteViews,
  loadComposition,
  renderComposition,
  type CompositionRenderResult,
  type LoadedComposition,
} from "./composition-render.ts";

export {
  readStoryPassage,
  prepareStoryPassageInput,
  writePreparedPassage,
  type PreparedPassage,
} from "./story-passage-io.ts";
export {
  renderStoryPassage,
  verifyPassageNarration,
  type PassageRenderOptions,
} from "./story-passage-render.ts";
export { writeStoryWorkspace } from "./story-workspace.ts";
export { generateSfx, type GeneratedSfx } from "./sfx-generation.ts";
export { SfxGenerationError } from "./elevenlabs-sfx.ts";
export { importNarrationFile } from "./narration-import.ts";

export {
  lintCompositionFile,
  type CompositionLintReport,
  type CompositionLintOptions,
} from "./composition-lint.ts";
export {
  measureCompositionFile,
  type CompositionMeasureOptions,
  type CompositionMeasureReport,
} from "./composition-measure.ts";

export {
  loadPassageCompositions,
  validatePassageCompositions,
  type PassageCompositions,
} from "./passage-compositions.ts";

export {
  readCompositionSource,
  type CompositionSource,
} from "./composition-source.ts";

export * from "./soundtrack-project-io.ts";

export * from "./soundtrack-render.ts";
export * from "./composition-media-probe.ts";

export * from "./soundtrack-passage.ts";

export * from "./composition-media-cache.ts";

export * from "./composition-media.ts";

export * from "./composition-media-audio.ts";

export * from "./composition-audio-mix.ts";

export * from "./mechanism/io.ts";
export * from "./mechanism/tape-hook.ts";
export * from "./mechanism/lifecycle.ts";
export * from "./mechanism/capture.ts";
export * from "./mechanism/overlays.ts";
export * from "./mechanism/protocol.ts";

export * from "./composition-native3d.ts";
export * from "./native3d-appearance-identity.ts";
export * from "./mechanism/route.ts";

export * from "./native-observation.ts";

export * from "./mechanism/native-lifecycle.ts";
export {
  checkNativeMechanismFrames,
  type NativeMechanismEvidenceFrame,
} from "./mechanism/assertions.ts";

export * from "./mechanism/native-preview.ts";
export * from "./mechanism/native-package.ts";

export * from "./mechanism/native-overlays.ts";

export * from "./mechanism/tape-hook-pack.ts";

export * from "./mechanism/primitive-mesh.ts";
export * from "./mechanism/cable-tie-pack.ts";
export * from "./mechanism/clothespeg-pack.ts";
export * from "./mechanism/camera-recipes.ts";

export * from "./mechanism/gltf-import.ts";
export * from "./mechanism/gltf-file.ts";
export * from "./mechanism/gltf-inspect.ts";
export * from "./mechanism/gltf-types.ts";
export {
  RigidGltfImportError,
  RIGID_GLTF_LIMITS,
} from "./mechanism/gltf-document.ts";
export * from "./mechanism/gltf-pbr.ts";

export * from "./mechanism/native-pbr-files.ts";

export * from "./mechanism/pack-timeline.ts";

export * from "./mechanism/narrated-cycle.ts";

export * from "./mechanism/family-registry.ts";

export * from "./mechanism/family-authoring.ts";

export * from "./mechanism/cue-authoring.ts";

export * from "./mechanism/cue-lifecycle.ts";

export {
  MECHANISM_CUE_NATIVE_PLATES_VERSION,
  MechanismCueNativePlatesSchema,
  prepareMechanismCueNativePlates,
  checkMechanismCueNativePlates,
} from "./mechanism/cue-native-plates.ts";
export type {
  MechanismCueNativePlates,
  MechanismCueNativePlateOptions,
} from "./mechanism/cue-native-plates.ts";
export {
  MECHANISM_CUE_PLATE_EXPORT_VERSION,
  MechanismCuePlateExportSchema,
  renderMechanismCuePlateProject,
  checkMechanismCuePlateOutput,
} from "./mechanism/cue-plate-lifecycle.ts";
export type {
  MechanismCuePlateExport,
  MechanismCuePlateOptions,
} from "./mechanism/cue-plate-lifecycle.ts";
export * from "./mechanism/production-report.ts";
export * from "./mechanism/production-failure.ts";
export * from "./mechanism/production-queue.ts";
export * from "./mechanism/production-native-identity.ts";
export * from "./mechanism/production-native-inputs.ts";
export * from "./mechanism/production-native-executor.ts";
export * from "./mechanism/production-output-check.ts";

export * from "./mechanism/production-semantic.ts";
export * from "./mechanism/production-warnings.ts";

export * from "./mechanism/production-report-io.ts";

export * from "./mechanism/production-registry.ts";

export * from "./mechanism/production-evidence-contract.ts";
export * from "./mechanism/production-handoff.ts";
export * from "./mechanism/production-qa-contract.ts";
export * from "./mechanism/production-qa-sampling.ts";

export {
  MechanismProductionProjectsSchema,
  createMechanismProductionQueueFile,
  type MechanismProductionQueueFactory,
} from "./mechanism/production-projects.ts";

export {
  MechanismProductionRetrySchema,
  retryMechanismProductionQueue,
} from "./mechanism/production-retry.ts";

export { captureBlenderAsset } from "./mechanism/blender-capture.ts";
export {
  BlenderCaptureJobSchema,
  BlenderCameraFramingSchema,
  BlenderHighlightsSchema,
  parseBlenderCaptureJob,
  BLENDER_CAPTURE_LIMITS,
  type BlenderCaptureJob,
} from "./mechanism/blender-capture-contract.ts";

export * from "./mechanism/blender-episode-contract.ts";
export * from "./mechanism/blender-episode-compile.ts";
export * from "./mechanism/blender-episode-inputs.ts";
export * from "./mechanism/blender-episode-plates.ts";
export * from "./mechanism/blender-production-identity.ts";
export { createBlenderProductionExecutor } from "./mechanism/blender-production-executor.ts";

export * from "./mechanism/blender-production-qa-contract.ts";
export * from "./mechanism/blender-production-qa.ts";

export * from "./mechanism/blender-production-visual.ts";

export {
  readBlenderEpisodeAnchorFrames,
  type BlenderAnchorFrames,
} from "./mechanism/blender-episode-annotations.ts";

export * from "./mechanism/blender-production-review-contract.ts";
export * from "./composition-color-frames.ts";
export * from "./composition-color-measure.ts";
export { decodeCompositionRgbaPng } from "./composition-media-color.ts";
export * from "./composition-color-look.ts";
export * from "./composition-color-look-models.ts";
export * from "./composition-color-look2.ts";
export * from "./composition-color-shots.ts";
export * from "./composition-color-matrix-fit.ts";
export * from "./composition-color-solve.ts";
export * from "./composition-color-match.ts";
export * from "./composition-color-engine.ts";
export * from "./composition-color-equivalence.ts";
export * from "./composition-auto-color.ts";
export * from "./composition-color-scopes.ts";
export * from "./composition-color-probe.ts";
export * from "./composition-grade-key.ts";
export * from "./composition-product-color.ts";
export * from "./composition-matte-flicker.ts";
export * from "./composition-grade-interchange.ts";
