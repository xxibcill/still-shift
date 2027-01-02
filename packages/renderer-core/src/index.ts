export * from "./scene.ts";
export * from "./safety.ts";
export * from "./parity.ts";
export * from "./frame-tolerance.ts";
export * from "./webgl-renderer.ts";
export * from "./prepared-scene.ts";
export * from "./cinematic-scene.ts";
export * from "./illustrated-renderer.ts";
export * from "./product-float.ts";
export * from "./commerce-composition.ts";
export * from "./product-layer.ts";
export * from "./commerce-motion.ts";
export * from "./product-shadow.ts";
export * from "./commerce-text.ts";
export * from "./commerce-path.ts";

export { buildCommerceEffectDemo } from "./commerce-effect-demos.ts";
export { exposureFrames, shadowResponse } from "./commerce-effect-motion.ts";

export * from "./commerce-geometry.ts";
export * from "./commerce-detail.ts";
export * from "./commerce-layout.ts";
export * from "./commerce-sequence.ts";
export * from "./node-transform.ts";
export * from "./story-passage.ts";

export { createPassageEditor } from "./passage-editor.ts";
export {
  indexStoryEvents,
  convertStoryFrame,
  type StoryEvent,
} from "./story-event-index.ts";
export {
  parsePassageTemplate,
  type PassageTemplate,
} from "./story-template.ts";
export {
  PassageError,
  passageError,
  passageDiagnostics,
  type PassageDiagnostic,
} from "./passage-diagnostics.ts";
export * from "./component-instances.ts";
export * from "./component-layout.ts";
export * from "./component-annotations.ts";
export * from "./component-presets.ts";
export * from "./component-values.ts";

export * from "./component-behaviors.ts";
export * from "./component-state.ts";
export * from "./component-travel.ts";

export * from "./component-sequence.ts";

export { loadPreparedFonts } from "./prepared-fonts.ts";
export { compileStoryScene } from "./story-scene.ts";
export { compileCommerceScene } from "./commerce-scene.ts";
export { validateStoryTextLayout } from "./story-text-layout.ts";
export { prepareComponentTextFits } from "./component-text-fit.ts";
export { prepareCommerceTextFits } from "./commerce-layout.ts";

export * from "./curve.ts";
export * from "./composition/evaluate/index.ts";
export * from "./composition/bake.ts";
export * from "./composition/render/index.ts";
export {
  storyToComposition,
  prepareStoryComposition,
  type StoryCompositionOptions,
  STORY_ADAPTER_VERSION,
} from "./composition/adapters/story.ts";
export { STORY_CONTENT_PROVIDERS } from "./composition/adapters/story-providers.ts";
export {
  commerceToComposition,
  prepareCommerceComposition,
  type CommerceCompositionOptions,
  COMMERCE_ADAPTER_VERSION,
} from "./composition/adapters/commerce.ts";
export { COMMERCE_CONTENT_PROVIDERS } from "./composition/adapters/commerce-providers.ts";
export {
  cinematicToComposition,
  CINEMATIC_ADAPTER_VERSION,
} from "./composition/adapters/cinematic.ts";
export {
  legacyToComposition,
  LEGACY_ADAPTER_VERSION,
} from "./composition/adapters/legacy.ts";
export * from "./motion-craft.ts";
export * from "./motion-appearance.ts";
export * from "./motion-inspector.ts";
export * from "./motion-text.ts";
export * from "./story-motion-presets.ts";
export * from "./story-generic.ts";
export * from "./story-transition.ts";

export * from "./passage-audio.ts";
export * from "./passage-audio-playback.ts";
export {
  parseNarrationTiming,
  narrationTimingEntries,
  findNarrationPhrase,
} from "./narration-timing.ts";
export {
  importNarrationTiming,
  type NarrationImportOptions,
  type NarrationCueChange,
} from "./narration-timing-import.ts";
export { characterPoseBrief } from "./story-acting.ts";

export * from "./shaped-text.ts";
export * from "./typography-style.ts";
export * from "./typography-animation.ts";
export * from "./typography-events.ts";
export * from "./typography-renderer.ts";
export * from "./typography-quality.ts";
export * from "./typography-pixels.ts";
export * from "./typography-specimen.ts";
export * from "./typography-safe-area.ts";
export * from "./typography-axes.ts";
export * from "./typography-visibility.ts";

export * from "./typography-review.ts";

export { requiresCompositionTextLayout } from "./composition/adapters/layout.ts";

export {
  analyzeCompositionQuality,
  CompositionQualityPolicySchema,
  CompositionSemanticAssociationSchema,
  CompositionReadingMemberSchema,
  CompositionTextLegibilitySchema,
  MOTION_LINT_CODES,
  TEXT_LEGIBILITY_CODES,
  type TextLegibilityCode,
  type TextLegibilityEvidence,
  type TextFramingEvidence,
  type CompositionQualityPolicy,
  type CompositionQualityReport,
  type CompositionSemanticAssociation,
  type SemanticAssociationAssessment,
  type SemanticViolationInterval,
  type MotionLintDiagnostic,
  type MotionLintCode,
} from "./story-quality.ts";
export {
  CompositionPhysicalProofHoldSchema,
  COMPOSITION_LINT_PROFILES,
  declaresTextLegibility,
  EDITORIAL_TITLE_PROFILE,
  resolveCompositionQualityPolicy,
  TEXT_CONTRAST_METHODS,
  type CompositionLintProfile,
  type CompositionPhysicalProofHold,
  type TextContrastMethod,
  type TextGlyphMotion,
} from "./composition/quality-policy.ts";
export {
  READING_MOTION_VERSION,
  type ReadingMotionSettings,
} from "./composition/reading-motion.ts";
export { analyzeRenderedCompositionQuality } from "./composition/quality-render.ts";
export {
  CompositionShotColorSchema,
  declaresShotColor,
  SHOT_COLOR_CODES,
  type CompositionShotColor,
  type ShotColorCode,
  type ShotColorEvidence,
  type ShotColorLab,
  type ShotColorShotEvidence,
  type ShotColorSide,
  type ShotColorTone,
} from "./composition/shot-color-policy.ts";
export {
  analyzeShotColor,
  shotColorGradeLayers,
  SHOT_COLOR_MINIMUM_SKIN_PIXELS,
  SHOT_COLOR_VERSION,
  type ShotColorDimension,
  type ShotColorDistance,
  type ShotColorReport,
  type ShotColorStatus,
  type ShotColorToneChange,
} from "./composition/shot-color.ts";
export {
  analyzeTextLegibility,
  legibilityWords,
  measureTextContrastPixels,
  textLegibilityFontEvidence,
  textLegibilityMask,
  TEXT_LEGIBILITY_VERSION,
  type TextLegibilityReport,
} from "./composition/text-legibility.ts";
export { measureCompositionText } from "./composition/measure-text.ts";
export {
  COMPOSITION_TEXT_MEASURE_VERSION,
  TEXT_EFFECT_VISIBLE_COVERAGE,
  type CompositionTextMeasure,
  type TextEffectMeasure,
  type MeasureBox,
  type TextDecorationMeasure,
  type TextFontMetrics,
  type TextLayerMeasure,
  type TextLineMeasure,
  type TextOutlineMeasure,
  type TextSpanMeasure,
  type TextStateMeasure,
  type TextWordMeasure,
} from "./composition/text-measure.ts";
export {
  compositionQualityFrame,
  compositionQualityTree,
  type CompositionQualityFrame,
  type CompositionQualitySample,
} from "./composition/quality-samples.ts";

export {
  validatePassageCompositions,
  type PassageCompositions,
} from "./passage-compositions.ts";

export {
  compositionEffectVersions,
  assertCompositionEffectVersions,
} from "./composition/render/renderer.ts";

export {
  registerCompositionEffect,
  type CompositionEffectPlugin,
  type GpuEffectContext,
} from "./composition/render/effect-plugins.ts";
export {
  depthToComposition,
  resolveDepthPreviewPreset,
  DEPTH_ADAPTER_VERSION,
  type DepthCompositionOptions,
} from "./composition/adapters/depth.ts";

export * from "./soundtrack-edits.ts";
export { ManagedMemory, type MemoryLimits } from "./managed-memory.ts";
export {
  allocateRenderPixels,
  allocateRenderStorageAsync,
  createRenderCanvas,
  readRenderImageData,
  readRenderResponsePixels,
  releaseRenderCanvas,
  releaseRenderPixels,
  releaseRenderStorage,
  renderMemory,
  resizeRenderStorage,
  withManagedMemory,
} from "./managed-memory-context.ts";

export * from "./mechanism/index.ts";
export * from "./font-identity.ts";
export { collectFontTextRuns } from "./font-copy.ts";

export * from "./native3d/index.ts";
