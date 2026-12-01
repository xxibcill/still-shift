import { z } from "zod";

/**
 * CG7: per-composition color management. Absent, a composition works in
 * `legacy-srgb` (today's display-referred encoded sRGB) and renders exactly as
 * before. Present, `grade.*` runs work in `workingSpace` (ACEScct by default,
 * the owner's choice of 2026-11-23), video and sequence layers take the source
 * stage, and every layer leaves the working space through the CG7 display
 * transform at its boundary (docs/color-grading-cg7-decisions.md).
 */
export const COMPOSITION_MANAGED_WORKING_SPACES = [
  "acescct",
  "acescg",
  "linear-bt709",
] as const;
export type CompositionWorkingSpace =
  | "legacy-srgb"
  | (typeof COMPOSITION_MANAGED_WORKING_SPACES)[number];

/**
 * CG8: how scene-referred sources (a declared camera encoding, PQ or HLG)
 * leave the working space. `clip` (the default) is the CG7 display
 * transform; the ACES 2.0 SDR output transform tone-maps and gamut-maps
 * them. Display-referred sources and grade runs after the draw always use
 * the colorimetric exit (docs/color-grading-cg8-decisions.md § 2).
 */
export const COMPOSITION_OUTPUT_TRANSFORMS = [
  "clip",
  "aces-2.0-sdr-100nit-rec709",
] as const;
export type CompositionOutputTransform =
  (typeof COMPOSITION_OUTPUT_TRANSFORMS)[number];
/**
 * CG8: gamut compression of scene-referred sources right after their input
 * transform (ACES 1.3 Reference Gamut Compression), before any grade.
 */
export const COMPOSITION_GAMUT_COMPRESSIONS = ["none", "aces-rgc-1.3"] as const;
export type CompositionGamutCompression =
  (typeof COMPOSITION_GAMUT_COMPRESSIONS)[number];

export const CompositionColorManagementSchema = z
  .object({
    workingSpace: z.enum(COMPOSITION_MANAGED_WORKING_SPACES).optional(),
    outputTransform: z.enum(COMPOSITION_OUTPUT_TRANSFORMS).optional(),
    gamutCompression: z.enum(COMPOSITION_GAMUT_COMPRESSIONS).optional(),
  })
  .strict();
export type CompositionColorManagement = z.infer<
  typeof CompositionColorManagementSchema
>;

/** A composition's working space; `legacy-srgb` without color management. */
export const compositionWorkingSpace = (comp: {
  colorManagement?: CompositionColorManagement | undefined;
}): CompositionWorkingSpace =>
  comp.colorManagement
    ? (comp.colorManagement.workingSpace ?? "acescct")
    : "legacy-srgb";

/** CG8: a composition's output transform (`clip` when absent). */
export const compositionOutputTransform = (comp: {
  colorManagement?: CompositionColorManagement | undefined;
}): CompositionOutputTransform =>
  comp.colorManagement?.outputTransform ?? "clip";

/** CG8: a composition's gamut compression (`none` when absent). */
export const compositionGamutCompression = (comp: {
  colorManagement?: CompositionColorManagement | undefined;
}): CompositionGamutCompression =>
  comp.colorManagement?.gamutCompression ?? "none";

/**
 * Spaces `grade.color-space-transform` converts between and LUT assets
 * declare, as `@still-shift/color-science` conversion spaces. The index is
 * the effect's integer code: append only.
 */
export const COMPOSITION_CONVERSION_SPACES = [
  "acescct",
  "acescg",
  "aces2065-1",
  "linear-bt709",
  "srgb",
  "linear-bt2020",
  "linear-p3-d65",
] as const;
export type CompositionConversionSpace =
  (typeof COMPOSITION_CONVERSION_SPACES)[number];
