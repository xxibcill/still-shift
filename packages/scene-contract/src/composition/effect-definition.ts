import {
  effectPointsSchema,
  type EffectPointsProperty,
} from "./effect-points.ts";
export * from "./effect-points.ts";
import {
  EffectCurveSchema,
  effectCurveIssue,
  type EffectCurveProperty,
} from "./effect-curves.ts";
export * from "./effect-curves.ts";
import { z } from "zod";
import { animatable, animatableScalar, AnimatableColorSchema } from "./keys.ts";
import { finite } from "./primitives.ts";
import { EFFECT_ASSET_TYPES, type EffectAssetType } from "./luts.ts";

/** The contract owns validation and paths; the graph and backends execute effect stages. */
export type EffectScalar = {
  type: "scalar";
  default: number;
  min: number;
  max: number;
  integer?: boolean;
  /**
   * Motion blur: every shutter sub-sample of a frame uses the value evaluated
   * at the frame itself, so the property never changes within one exposure.
   */
  exposureHold?: boolean;
};
export type EffectColor = { type: "color"; default: string };
export type EffectPoint = {
  type: "vec2";
  default: readonly [number, number];
  min: number;
  max: number;
};
export type EffectProperty =
  | EffectScalar
  | EffectColor
  | EffectPoint
  | EffectCurveProperty
  | EffectPointsProperty;
export type EffectRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};
export type EffectParameters = Readonly<
  Record<string, number | readonly number[] | readonly (readonly number[])[]>
>;
export type CompositionEffectDefinition = {
  version: string;
  params: z.ZodType;
  properties: Readonly<Record<string, EffectProperty>>;
  /** Pure, surface-space expansion. Null means input bounds cannot constrain output. */
  expandBounds?: (
    bounds: EffectRect,
    params: EffectParameters,
  ) => EffectRect | null;
  /** Pure cross-parameter invariants, checked after drivers and expressions. */
  validateParams?: (params: EffectParameters) => void;
  generatesContent?: boolean;
  preservesOpaque?: boolean;
  usesLayerSpace?: boolean;
  /** Named input slots bound to same-scope layer IDs on each effect instance. */
  requiresLayers?: readonly string[];
  /**
   * CG6: named input slots an instance may leave unbound (`grade.key`'s
   * external matte). Required and optional slots share the eight-slot bound.
   */
  optionalLayers?: readonly string[];
  /** CG5: named asset slots (slot → asset type) bound on each effect instance. */
  requiresAssets?: Readonly<Record<string, EffectAssetType>>;
};

function propertySchema(property: EffectProperty): z.ZodType {
  if (property.type === "color") return AnimatableColorSchema;
  if (property.type === "curve") return EffectCurveSchema;
  if (property.type === "points") return effectPointsSchema(property);
  if (property.type !== "scalar" && property.type !== "vec2")
    throw Error("comp-effect-definition: unknown parameter type");
  if (
    !Number.isFinite(property.min) ||
    !Number.isFinite(property.max) ||
    property.min > property.max
  )
    throw Error("comp-effect-definition: invalid parameter range");
  let number = finite.min(property.min).max(property.max);
  if (property.type === "scalar") {
    if (property.integer) number = number.int();
    return animatableScalar(number);
  }
  return z.union([
    animatable(z.tuple([number, number]), { dimensions: 2 }),
    z
      .object({ x: animatableScalar(number), y: animatableScalar(number) })
      .strict(),
  ]);
}

/** One descriptor set owns schema validation, sampling defaults and property paths. */
export function defineCompositionEffect(
  definition: Omit<CompositionEffectDefinition, "params">,
): CompositionEffectDefinition {
  if (
    !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(definition.version) ||
    definition.version.length > 64
  )
    throw Error(
      "comp-effect-definition: a bounded semantic version is required",
    );
  if (
    definition.validateParams !== undefined &&
    typeof definition.validateParams !== "function"
  )
    throw Error(
      "comp-effect-definition: parameter validation must be callable",
    );
  const layerSlots = [
    ...(definition.requiresLayers ?? []),
    ...(definition.optionalLayers ?? []),
  ];
  if (
    layerSlots.length &&
    (layerSlots.length > 8 ||
      new Set(layerSlots).size !== layerSlots.length ||
      layerSlots.some(
        (name) =>
          !/^[a-zA-Z][\w-]*$/.test(name) ||
          name.length > 128 ||
          Object.hasOwn(Object.prototype, name),
      ))
  )
    throw Error(
      "comp-effect-definition: input slots must be unique bounded identifiers (at most eight)",
    );
  if (
    definition.requiresAssets &&
    (Object.keys(definition.requiresAssets).length > 4 ||
      Object.entries(definition.requiresAssets).some(
        ([name, type]) =>
          !/^[a-zA-Z][\w-]*$/.test(name) ||
          name.length > 128 ||
          Object.hasOwn(Object.prototype, name) ||
          !(EFFECT_ASSET_TYPES as readonly string[]).includes(type),
      ))
  )
    throw Error(
      "comp-effect-definition: asset slots must be bounded identifiers of known asset types (at most four)",
    );
  const properties = Object.fromEntries(
    Object.entries(definition.properties).map(([name, property]) => {
      if (
        !/^[a-zA-Z][\w-]*$/.test(name) ||
        Object.hasOwn(Object.prototype, name)
      )
        throw Error("comp-effect-definition: invalid parameter identifier");
      if (
        property.type === "scalar" &&
        property.exposureHold !== undefined &&
        typeof property.exposureHold !== "boolean"
      )
        throw Error("comp-effect-definition: exposureHold must be a boolean");
      if (
        property.type === "curve" &&
        (!Array.isArray(property.default) || effectCurveIssue(property.default))
      )
        throw Error(
          "comp-effect-definition: curve defaults must be static bounded ordered points",
        );
      const value =
        property.type === "curve" || property.type === "points"
          ? {
              ...property,
              default: Object.freeze(
                property.default.map((p) =>
                  Object.freeze([...p] as [number, number]),
                ),
              ),
            }
          : property.type === "vec2"
            ? {
                ...property,
                default: Object.freeze([...property.default] as [
                  number,
                  number,
                ]),
              }
            : { ...property };
      return [name, Object.freeze(value)];
    }),
  );
  const params = z
    .object(
      Object.fromEntries(
        Object.entries(properties).map(([name, property]) => [
          name,
          propertySchema(property).optional(),
        ]),
      ),
    )
    .strict();
  const defaults = Object.fromEntries(
    Object.entries(properties).map(([name, property]) => [
      name,
      property.default,
    ]),
  );
  if (!params.safeParse(defaults).success)
    throw Error(
      "comp-effect-definition: defaults must satisfy their parameter schemas",
    );
  return Object.freeze({
    ...definition,
    properties: Object.freeze(properties),
    ...(definition.requiresLayers
      ? { requiresLayers: Object.freeze([...definition.requiresLayers]) }
      : {}),
    ...(definition.optionalLayers
      ? { optionalLayers: Object.freeze([...definition.optionalLayers]) }
      : {}),
    params,
  });
}
