import type { SampledShapeContent, CompiledShapes } from "../shapes/types.ts";
import type { EvaluatedEffect } from "./effects.ts";
import type {
  BezierPath,
  CompositionLayer,
  CompositionMask,
} from "@still-shift/scene-contract";
import type { Matrix, Point } from "../../node-transform.ts";
import type { PassageDiagnostic } from "../../passage-diagnostics.ts";
import type {
  Point3,
  Matrix4,
  ProjectedPlane,
  CameraGeometry,
} from "./spatial-geometry.ts";
import type { SampledCameraControls } from "./spatial-state.ts";
import type { SampledLight, WorldLight } from "./lighting.ts";
import type { SampledDepthMotion, SampledImagePlane } from "./depth-image.ts";
import type { SampledCompositionMedia } from "./media.ts";
import type { NativeFrameSnapshotVersions } from "@still-shift/scene-contract";
import type { PreparedNative3DSceneVersions } from "../../native3d/types-v2.ts";
import type { NativeScreenBindingResult } from "../../native3d/types.ts";

export type Rgba = [number, number, number, number];
export type Bounds = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};
export type PropertyValue =
  | number
  | Point
  | Point3
  | Rgba
  | BezierPath
  | Point[];
export type EvaluatedTransform = {
  anchor: Point | Point3;
  position: Point | Point3;
  scale: Point | Point3;
  rotation: number;
  skewX: number;
  skewY: number;
  opacity: number;
  rotationX?: number;
  rotationY?: number;
  orientation?: Point3;
};
export type EvaluatedMask = Omit<
  CompositionMask,
  "path" | "opacity" | "feather" | "expansion"
> & { path: BezierPath; opacity: number; feather: number; expansion: number };

export type EvaluatedLayer = {
  id: string;
  layer: CompositionLayer;
  time: number;
  /** Integer index into a layer's explicitly baked sample clock, when present. */
  sampleIndex?: number;
  visible: boolean;
  /** Content visibility also excludes nulls, groups and matte sources. */
  drawable: boolean;
  transform: EvaluatedTransform;
  constraintReference: Point | Point3;
  localMatrix: Matrix;
  worldMatrix: Matrix;
  /** Spatial scopes retain complete world geometry, including non-drawing parents. */
  worldMatrix3d?: Matrix4;
  /** The world chain contains authored spatial transforms rather than only affine lifts. */
  spatialWorld?: true;
  screenMatrix: Matrix;
  /** True spatial placement; consumers must use this instead of the 2D screen matrix. */
  projection?: ProjectedPlane;
  cameraDepth?: number;
  focusBlur?: number;
  camera?: SampledCameraControls;
  light?: SampledLight;
  depthMotion?: SampledDepthMotion;
  imagePlane?: SampledImagePlane;
  /** Includes ancestor group opacity; ordinary parent opacity never inherits. */
  opacity: number;
  bounds: Bounds | null;
  masks: EvaluatedMask[];
  effects: EvaluatedEffect[];
  contents?: SampledShapeContent[];
  shapes?: CompiledShapes;
  color?: Rgba;
  state?: number;
  stateFrom?: number;
  stateMix?: number;
  reveal?: number;
  text?: string;
  timeRemap?: number;
  gainDb?: number;
  pan?: number;
  media?: SampledCompositionMedia;
  precomp?: EvaluatedLayerTree;
  /** One physical snapshot shared by the controller, graphics and screen bindings. */
  nativeFrame?: NativeFrameSnapshotVersions;
  nativeScreenBinding?: NativeScreenBindingResult;
  /** The unmixed scope used by this layer's exposure sample. */
  exposure?: { tree: EvaluatedLayerTree; rootTime: number };
};

export type EvaluatedLayerTree = {
  id: string;
  time: number;
  width: number;
  height: number;
  fps: number;
  background: Rgba | null;
  /** All layer states in painter order, including invisible dependency layers. */
  layers: EvaluatedLayer[];
  diagnostics: PassageDiagnostic[];
  /** Actual contributing root shutter sample, distinct from a nested owning clock. */
  sampleFrame?: number;
  /**
   * Set on a shutter sub-sample when the composition has `exposureHold` values:
   * the frame's own evaluation of this scope, which those values come from.
   */
  held?: { tree: EvaluatedLayerTree; rootTime: number };
  /** Active lights in authored order; scoped independently of drawable solo. */
  lights?: WorldLight[];
  camera?: CameraGeometry & {
    id: string | null;
    source: "native" | "default" | "legacy2d";
  };
};

export type EvaluationOptions = {
  /** Internal scope-clock overrides for temporal content sampling, keyed by instance route. */
  scopeTimes?: Readonly<Record<string, number>>;
  /**
   * Internal: instance routes whose precomp content is evaluated even while the
   * precomp is invisible, so another time can read its values.
   */
  precompContent?: ReadonlySet<string>;
  /** Include guide layers for inspection; the default matches export. */
  includeGuides?: boolean;
  /** Measured local text bounds, keyed by root layer id or precomp-id/layer-id.
   * Each entry is indexed by discrete text state. No font measurement occurs here. */
  textBounds?: Readonly<Record<string, readonly Bounds[]>>;
  /** Immutable catalogues prepared before evaluation/text discovery. */
  preparedNative3D?: Readonly<Record<string, PreparedNative3DSceneVersions>>;
  /** Acceptance requires every contributing native pass, even when pixels are stationary. */
  nativeObservationRequired?: boolean;
};
