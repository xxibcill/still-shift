import { sampleNativeFrameV3 } from "../../native3d/evaluate-v3.ts";
import { ShapeGeometryBudget } from "../shapes/budget.ts";
import { sampleShapes, clampShapes, cloneShapes } from "../shapes/sample.ts";
import {
  sampleDepthMotion,
  validateDepthMotion,
  sampleImagePlane,
  validateImagePlane,
} from "./depth-image.ts";
import { compileShapes } from "../shapes/compile.ts";
import {
  sampleEffects,
  clampEffects,
  effectBounds,
  validateEffectParameters,
} from "./effects.ts";
import {
  COMPOSITION_LIMITS,
  implicitAnchorDependencies,
  SIZED_LAYER_TYPES,
  cameraOpticalDependencies,
  type Composition,
  type CompositionLayer,
  type CompositionScope,
  type CompositionDriver,
  type ExpressionAst,
  type LoopMode,
  type PropertyPath,
  type PropertyPathSegment,
  type Signal,
} from "@still-shift/scene-contract";
import { multiplyMatrix } from "../../node-transform.ts";
import { sampleNativeFrame } from "../../native3d/evaluate.ts";
import { sampleNativeFrameV2 } from "../../native3d/evaluate-v2.ts";
import { applyNativeScreenBinding } from "../../native3d/bindings.ts";
import { passageError } from "../../passage-diagnostics.ts";
import {
  blendValue,
  driverSamples,
  samplePeriodic,
} from "../../motion-sampling.ts";
import {
  compileComposition,
  layerKey,
  resolvedPath,
  type CompiledComposition,
  type ExpressionBinding,
} from "./compile.ts";
import {
  angleOf,
  easeProgress,
  lerp,
  map,
  noise,
  random,
  secondsToFrames,
  springStep,
  squash,
  vectorLength,
  wiggleOffset,
  zip,
  type EaseKind,
  type ExpressionValue,
} from "./expression-math.ts";
import {
  anticipate,
  inertia,
  loop,
  ownCurve,
  rove,
  type OwnCurve,
} from "./expression-keys.ts";
import { applyConstraints } from "./constraints.ts";
import { cameraMatrix, sampleCamera } from "./camera.ts";
import {
  sampleSpatialTransform,
  sampleCameraControls,
  refreshCameraControls,
  type CameraValidationPhase,
} from "./spatial-state.ts";
import {
  layerMatrix3d,
  affineMatrix4,
  multiplyWorldMatrices,
} from "./spatial-geometry.ts";
import { projectSpatialScope } from "./spatial-scope.ts";
import { sampleLight, validateLight } from "./lighting.ts";
import { compositionSampleIndex } from "./sample-clock.ts";
import { naturalMediaSeconds, sampledCompositionMedia } from "./media.ts";
import { audioVisibilitySample, NaturalAudioClock } from "./media-clock.ts";
import {
  layerContentTime,
  loopedPrecompTime,
  loopedAudioPrecompTime,
  scopeTimeOverride,
} from "./time-controls.ts";
import {
  identity,
  layerSize,
  localBounds,
  projectBounds,
  transformMatrix,
} from "./geometry.ts";
import { readProperty, writeProperty, writeValue } from "./properties.ts";
import {
  color,
  discrete,
  motionScalar,
  path as samplePath,
  rgba,
  scalar,
  signal as sampleSignal,
  unit,
  vector,
} from "./sample.ts";
import type {
  EvaluatedLayer,
  EvaluatedLayerTree,
  EvaluationOptions,
  PropertyValue,
} from "./types.ts";

export { COMPOSITION_EVALUATOR_VERSION } from "./version.ts";
export const AUTO_ORIENT_LOOKAROUND_FRAMES = 64;
const order = ["action", "response", "current", "carrier"] as const;
/** Keyed and motion-craft values of one layer, before constraints (CE9 expression stage). */
type Stage = {
  state: EvaluatedLayer;
  /** Pre-expression value per applied expression key (`value`); created on first use. */
  pre?: Map<string, Numeric>;
  applied?: Set<string>;
  active?: Set<string>;
  /** Expression-stage copy taken before constraints mutate the state. */
  sealed?: EvaluatedLayer;
  /** Constraints ran without a seal because nothing reads stages. */
  constrained?: boolean;
};
type Context = {
  scope: CompositionScope;
  time: number;
  visibilitySample?: number;
  naturalAudio?: { sample: number; clock: NaturalAudioClock };
  fps: number;
  route: string[];
  states: Map<string, EvaluatedLayer>;
  stages: Map<string, Stage>;
  stageActive: Set<string>;
  active: Set<string>;
  activeClocks: Set<string>;
  clocks: Map<string, number>;
  children: Map<string, Context>;
  groupOpacity: Map<string, number>;
  groupVisible: Map<string, boolean>;
  soloLayers: Set<string> | null;
  matteLayers: Set<string>;
};

/** A dependency the explicit evaluation stack resolves without JS recursion. */
type Request = {
  evaluation: Evaluation;
  ctx: Context;
  layer: CompositionLayer;
  kind: "layer" | "clock" | "stage" | "expression";
  binding?: ExpressionBinding;
};
type Task<T> = Generator<Request, T, unknown>;
type SignalCache = Map<Signal, Map<number, number>>;
type Session = {
  history: Map<number, Evaluation>;
  signals: SignalCache;
  shapes: ShapeGeometryBudget;
  /** Work bound shared by every time-shifted evaluation in one call. */
  steps: number;
};
type ExpressionEnv = {
  ctx: Context;
  layer: CompositionLayer;
  binding: ExpressionBinding;
  state: EvaluatedLayer;
  value: Numeric;
  curve?: OwnCurve | null;
};

const MAX_SESSION_STEPS = 4_000_000;
const COMPONENT: Record<string, number> = {
  x: 0,
  y: 1,
  z: 2,
  r: 0,
  g: 1,
  b: 2,
  a: 3,
};
/** Expression reads and results; bezier paths are never read by expressions. */
type Numeric = number | number[];
/** An expression-stage value with its layer time and key time (sample index if baked). */
export type StageSample = { value: Numeric; time: number; keyTime: number };
export type EvaluatedCompositionAudio = {
  key: string;
  layer: Extract<CompositionLayer, { type: "audio" }>;
  sourceSample: number;
  clipSample: number;
  gainDb: number;
  pan: number;
};
const audioScopeCache = new WeakMap<
  CompiledComposition,
  Set<CompositionScope>
>();
function audioScopes(compiled: CompiledComposition) {
  let scopes = audioScopeCache.get(compiled);
  if (scopes) return scopes;
  scopes = new Set(
    [...compiled.scopes.values()].filter((scope) =>
      scope.layers.some((layer) => layer.type === "audio"),
    ),
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const scope of compiled.scopes.values())
      if (
        !scopes.has(scope) &&
        scope.layers.some(
          (layer) =>
            layer.type === "precomp" &&
            scopes!.has(compiled.scopes.get(layer.comp)!),
        )
      ) {
        scopes.add(scope);
        changed = true;
      }
  }
  audioScopeCache.set(compiled, scopes);
  return scopes;
}
const naturalAudioClocks = new WeakMap<
  CompiledComposition,
  Map<string, NaturalAudioClock>
>();
function naturalAudioClock(
  compiled: CompiledComposition,
  route: string,
  create: () => NaturalAudioClock,
): NaturalAudioClock {
  let clocks = naturalAudioClocks.get(compiled);
  if (!clocks) naturalAudioClocks.set(compiled, (clocks = new Map()));
  let clock = clocks.get(route);
  if (!clock) {
    if (clocks.size >= 1024) clocks.delete(clocks.keys().next().value!);
    clocks.set(route, (clock = create()));
  }
  return clock;
}

const copy = (value: PropertyValue | Numeric): Numeric =>
  Array.isArray(value) ? [...(value as number[])] : (value as Numeric);

function selectSoloLayers(scope: CompositionScope): Set<string> | null {
  if (!scope.layers.some((layer) => layer.solo)) return null;
  const layers = new Map(scope.layers.map((layer) => [layer.id, layer]));
  const mattes = new Set(
    scope.layers.flatMap((layer) =>
      layer.trackMatte ? [layer.trackMatte.layer] : [],
    ),
  );
  const selected = new Set<string>();
  for (const layer of scope.layers) {
    const groups: CompositionLayer[] = [];
    for (let id = layer.parent; id; ) {
      const parent = layers.get(id)!;
      if (parent.type === "group") groups.push(parent);
      id = parent.parent;
    }
    if (
      !layer.solo &&
      !groups.some((group) => group.solo || mattes.has(group.id))
    )
      continue;
    selected.add(layer.id);
    for (const group of groups) selected.add(group.id);
  }
  // Native annotations retain the physical controller as an explicit dependency.
  for (const id of [...selected]) {
    for (
      let layer = layers.get(id);
      layer;
      layer = layer.parent ? layers.get(layer.parent) : undefined
    ) {
      const controller = layer.native3D?.sceneLayer ?? layer.overlayAfter;
      if (controller) {
        selected.add(controller);
        for (
          let parent = layers.get(controller)?.parent;
          parent;
          parent = layers.get(parent)?.parent
        )
          if (layers.get(parent)?.type === "group") selected.add(parent);
      }
    }
  }
  return selected;
}

function context(
  compiled: CompiledComposition,
  scope: CompositionScope,
  time: number,
  fps: number,
  route: string[] = [],
  audioClock = false,
  naturalAudio?: Context["naturalAudio"],
): Context {
  let soloLayers = compiled.solo.get(scope);
  if (soloLayers === undefined)
    compiled.solo.set(scope, (soloLayers = selectSoloLayers(scope)));
  let matteLayers = compiled.mattes.get(scope);
  if (!matteLayers)
    compiled.mattes.set(
      scope,
      (matteLayers = new Set(
        scope.layers.flatMap((l) => (l.trackMatte ? [l.trackMatte.layer] : [])),
      )),
    );
  return {
    scope,
    time,
    ...(naturalAudio ? { naturalAudio } : {}),
    ...(audioClock
      ? { visibilitySample: audioVisibilitySample(time, fps) }
      : {}),
    fps,
    route,
    states: new Map(),
    stages: new Map(),
    stageActive: new Set(),
    active: new Set(),
    activeClocks: new Set(),
    clocks: new Map(),
    children: new Map(),
    groupOpacity: new Map(),
    groupVisible: new Map(),
    soloLayers,
    matteLayers,
  };
}

function scopeTimeWithin(ctx: Context, begin: number, end: number): boolean {
  if (ctx.naturalAudio) {
    const { sample, clock } = ctx.naturalAudio;
    return sample >= clock.sampleAt(begin) && sample < clock.sampleAt(end);
  }
  if (ctx.visibilitySample === undefined)
    return ctx.time >= begin && ctx.time < end;
  const samplesPerFrame = 48000 / ctx.fps;
  return (
    ctx.visibilitySample >= begin * samplesPerFrame &&
    ctx.visibilitySample < end * samplesPerFrame
  );
}

function layerVisible(ctx: Context, layer: CompositionLayer): boolean {
  return (
    scopeTimeWithin(ctx, 0, ctx.scope.frameCount) &&
    scopeTimeWithin(
      ctx,
      layer.inPoint ?? 0,
      layer.outPoint ?? ctx.scope.frameCount,
    ) &&
    layer.enabled !== false &&
    (!ctx.soloLayers || ctx.soloLayers.has(layer.id))
  );
}

function baseState(
  comp: Composition,
  ctx: Context,
  layer: CompositionLayer,
  budget: ShapeGeometryBudget,
): EvaluatedLayer {
  const sourceTime = layerContentTime(layer, ctx.time, ctx.fps),
    sampleIndex = layer.sampleTimes
      ? compositionSampleIndex(layer.sampleTimes, sourceTime)
      : undefined,
    time = sampleIndex ?? sourceTime,
    fps = ctx.fps,
    t = layer.transform;
  const size = layerSize(comp, ctx.scope, layer);
  const anchor = vector(
    t?.anchor,
    time,
    fps,
    SIZED_LAYER_TYPES.has(layer.type) ? [size[0] / 2, size[1] / 2] : [0, 0],
  );
  const state: EvaluatedLayer = {
    id: layer.id,
    layer,
    time:
      sampleIndex === undefined ? sourceTime : layer.sampleTimes![sampleIndex]!,
    ...(sampleIndex === undefined ? {} : { sampleIndex }),
    visible: layerVisible(ctx, layer),
    drawable: false,
    transform: {
      anchor,
      position: vector(t?.position, time, fps, [0, 0]),
      scale: vector(t?.scale, time, fps, [1, 1]),
      rotation: scalar(t?.rotation, time, fps),
      skewX: scalar(t?.skewX, time, fps),
      skewY: scalar(t?.skewY, time, fps),
      opacity: unit(scalar(t?.opacity, time, fps, 1)),
    },
    constraintReference: vector(layer.constraintReference, time, fps, anchor),
    localMatrix: identity(),
    worldMatrix: identity(),
    screenMatrix: identity(),
    opacity: 1,
    bounds: null,
    effects: sampleEffects(layer, sourceTime, fps, time),
    masks: (layer.masks ?? []).map((m) => ({
      ...m,
      path: samplePath(m.path, time, fps),
      feather: scalar(m.feather, time, fps),
      expansion: scalar(m.expansion, time, fps),
      opacity: unit(scalar(m.opacity, time, fps, 1)),
    })),
  };
  if (layer.threeD || layer.type === "camera" || layer.type === "light") {
    const spatial = sampleSpatialTransform(
      layer,
      time,
      fps,
      [ctx.scope.width, ctx.scope.height],
      size,
    );
    state.transform = spatial.transform;
    state.constraintReference = spatial.constraintReference;
  }
  if (layer.type === "camera") {
    try {
      state.camera = sampleCameraControls(
        layer,
        time,
        fps,
        [ctx.scope.width, ctx.scope.height],
        "intermediate",
      );
    } catch (error) {
      passageError(
        "comp-camera-settings",
        error instanceof Error ? error.message : String(error),
        {
          node: layer.id,
          path: layerKey(ctx.route, layer.id),
          frame: budget.location.frame ?? ctx.time,
        },
      );
    }
  }
  if (layer.type === "shape")
    state.contents = sampleShapes(layer.contents, time, fps, budget);
  if (layer.type === "depth-image")
    state.depthMotion = sampleDepthMotion(layer, time, fps);
  if (layer.type === "image" && layer.sampling === "linear-srgb")
    state.imagePlane = sampleImagePlane(layer, time, fps);
  if (layer.type === "light") {
    const sampled = sampleLight(layer, time, fps);
    state.light = sampled.controls;
    state.color = sampled.color;
  }
  if (layer.type === "solid" || layer.type === "text")
    state.color = color(layer.color, time, fps);
  if (
    layer.type === "image" ||
    layer.type === "text" ||
    layer.type === "provider"
  )
    state.state = layer.state === undefined ? 0 : discrete(layer.state, time);
  if (
    layer.type === "image" ||
    layer.type === "text" ||
    layer.type === "provider"
  ) {
    state.stateFrom =
      layer.stateFrom === undefined
        ? state.state!
        : discrete(layer.stateFrom, time, state.state!);
    state.stateMix =
      layer.stateMix === undefined
        ? 1
        : unit(scalar(layer.stateMix, time, fps, 1));
  }
  if (layer.type === "text") {
    state.text = layer.states?.[state.state!] ?? layer.text;
    state.reveal = unit(scalar(layer.reveal, time, fps, 1));
  }
  if (layer.type === "precomp") {
    const nested = comp.precomps!.find((p) => p.id === layer.comp)!;
    state.timeRemap =
      layer.timeRemap !== undefined
        ? scalar(layer.timeRemap, time, fps)
        : (state.time * (nested.fps ?? comp.fps)) / fps;
  }
  if (
    layer.type === "video" ||
    layer.type === "sequence" ||
    layer.type === "audio"
  ) {
    const asset = comp.assets.find((a) => a.id === layer.asset)!;
    state.timeRemap =
      layer.timeRemap === undefined
        ? naturalMediaSeconds(layer, asset, state.time, fps)
        : scalar(layer.timeRemap, time, fps);
    if (layer.type === "audio") {
      state.gainDb = scalar(layer.gainDb, time, fps);
      state.pan = scalar(layer.pan, time, fps);
    }
  }
  return state;
}

class Evaluation {
  readonly root: Context;
  readonly compiled: CompiledComposition;
  readonly time: number;
  readonly options: EvaluationOptions;
  private readonly session: Session;
  private readonly audioClock: boolean;
  private count = 0;
  private readonly cameras = new Map<number, ReturnType<typeof cameraMatrix>>();
  constructor(
    compiled: CompiledComposition,
    time: number,
    options: EvaluationOptions,
    session: Session = {
      history: new Map(),
      signals: new Map(),
      shapes: new ShapeGeometryBudget({ frame: time }),
      steps: 0,
    },
    audioClock = false,
    audioSample?: number,
  ) {
    this.compiled = compiled;
    this.time = time;
    this.options = options;
    this.session = session;
    this.audioClock = audioClock;
    this.root = context(
      compiled,
      compiled.comp,
      time,
      compiled.comp.fps,
      [],
      audioClock,
      audioSample === undefined
        ? undefined
        : {
            sample: audioSample,
            clock: naturalAudioClock(
              compiled,
              "",
              () => new NaturalAudioClock(compiled.comp.fps),
            ),
          },
    );
  }

  private shapeBudget(ctx: Context, layer: CompositionLayer) {
    if (!this.compiled.shapeWork) return this.session.shapes;
    return this.session.shapes.located({
      node: layer.id,
      path: this.bindings(ctx, layer.id),
    });
  }
  private bindings(ctx: Context, id: string) {
    return layerKey(ctx.route, id);
  }
  private layer(ctx: Context, id: string) {
    return this.compiled.layers.get(ctx.scope)!.get(id)!;
  }

  private camera(depth: number) {
    let matrix = this.cameras.get(depth);
    if (!matrix) {
      matrix = cameraMatrix(this.compiled.comp, this.time, depth);
      this.cameras.set(depth, matrix);
    }
    return matrix;
  }

  private run<T>(task: Task<T>): T {
    const stack: Task<unknown>[] = [task];
    let value: unknown;
    while (stack.length) {
      const step = stack.at(-1)!.next(value);
      value = undefined;
      if (step.done) {
        stack.pop();
        value = step.value;
        continue;
      }
      const { evaluation, ctx, layer, kind, binding } = step.value;
      value =
        kind === "layer"
          ? ctx.states.get(layer.id)
          : kind === "clock"
            ? ctx.clocks.get(layer.id)
            : kind === "stage"
              ? ctx.stages.get(layer.id)
              : ctx.stages.get(layer.id)?.applied?.has(binding!.key) ||
                undefined;
      if (value === undefined) {
        if (++this.session.steps > MAX_SESSION_STEPS)
          passageError(
            "comp-evaluation-limit",
            `Evaluation exceeds ${MAX_SESSION_STEPS.toLocaleString("en-US")} dependency steps`,
            { path: "expressions", frame: this.time },
          );
        stack.push(
          kind === "layer"
            ? evaluation.layerTask(ctx, layer)
            : kind === "clock"
              ? evaluation.clockTask(ctx, layer)
              : kind === "stage"
                ? evaluation.stageTask(ctx, layer)
                : evaluation.expressionTask(ctx, layer, binding!),
        );
      }
    }
    return value as T;
  }

  private *layerState(
    ctx: Context,
    layer: CompositionLayer,
  ): Task<EvaluatedLayer> {
    return (yield {
      evaluation: this,
      ctx,
      layer,
      kind: "layer",
    }) as EvaluatedLayer;
  }

  private *clock(ctx: Context, layer: CompositionLayer): Task<number> {
    return (yield { evaluation: this, ctx, layer, kind: "clock" }) as number;
  }

  private *stage(ctx: Context, layer: CompositionLayer): Task<Stage> {
    return (yield { evaluation: this, ctx, layer, kind: "stage" }) as Stage;
  }

  private *applied(
    ctx: Context,
    layer: CompositionLayer,
    binding: ExpressionBinding,
  ): Task<void> {
    yield { evaluation: this, ctx, layer, kind: "expression", binding };
  }

  private at(time: number): Evaluation {
    if (time === this.time) return this;
    const history = this.session.history;
    let evaluation = history.get(time);
    if (!evaluation) {
      if (history.size >= 1024) history.delete(history.keys().next().value!);
      evaluation = new Evaluation(
        this.compiled,
        time,
        this.options,
        this.session,
        this.audioClock,
      );
      history.set(time, evaluation);
    }
    return evaluation;
  }

  private naturalAudioLayer(ctx: Context, layer: CompositionLayer): boolean {
    if (
      !ctx.naturalAudio ||
      (layer.stretch ?? 1) !== 1 ||
      layer.holdFrame !== undefined ||
      layer.posterizeFps !== undefined ||
      layer.sampleTimes !== undefined ||
      ((layer.type === "audio" || layer.type === "precomp") &&
        layer.timeRemap !== undefined) ||
      (layer.type === "precomp" && layer.loop !== undefined)
    )
      return false;
    const key = this.bindings(ctx, layer.id);
    return (
      !this.compiled.drivers
        .get(key)
        ?.some((binding) => binding.path.segments[0]?.name === "timeRemap") &&
      !this.compiled.periodic
        .get(key)
        ?.some((binding) => binding.path.segments[0]?.name === "timeRemap") &&
      !this.compiled.expressions
        .get(key)
        ?.some((binding) => binding.segments[0]?.name === "timeRemap")
    );
  }

  private *child(ctx: Context, host: CompositionLayer): Task<Context> {
    const cached = ctx.children.get(host.id);
    if (cached) return cached;
    if (host.type !== "precomp")
      passageError("comp-path-scope", "Expected a precomp layer", {
        path: host.id,
      });
    const scope = this.compiled.scopes.get(host.comp)!;
    const remappedTime = yield* this.clock(ctx, host);
    const route = [...ctx.route, host.id];
    const sourceTime =
      scopeTimeOverride(this.options.scopeTimes, route.join("/")) ??
      (this.audioClock
        ? loopedAudioPrecompTime(
            remappedTime,
            scope.frameCount,
            scope.fps ?? this.compiled.comp.fps,
            host,
          )
        : loopedPrecompTime(remappedTime, scope.frameCount, host, {
            node: host.id,
            path: `${this.bindings(ctx, host.id)}.loop`,
            frame: this.time,
          }));
    const next = context(
      this.compiled,
      scope,
      this.audioClock
        ? sourceTime
        : Math.max(0, Math.min(scope.frameCount - 1, sourceTime)),
      scope.fps ?? this.compiled.comp.fps,
      route,
      this.audioClock,
      this.naturalAudioLayer(ctx, host)
        ? {
            sample: ctx.naturalAudio!.sample,
            clock: naturalAudioClock(this.compiled, route.join("/"), () =>
              ctx.naturalAudio!.clock.place(
                host.startFrame ?? 0,
                scope.fps ?? this.compiled.comp.fps,
              ),
            ),
          }
        : undefined,
    );
    ctx.children.set(host.id, next);
    return next;
  }

  private *clockTask(ctx: Context, host: CompositionLayer): Task<number> {
    const cached = ctx.clocks.get(host.id);
    if (cached !== undefined) return cached;
    if (ctx.activeClocks.has(host.id))
      passageError("comp-motion-cycle", "Precomp clock dependency cycle", {
        path: this.bindings(ctx, host.id) + ".timeRemap",
      });
    ctx.activeClocks.add(host.id);
    const state = yield* this.clockBase(ctx, host);
    const binding = this.compiled.expressions
      .get(this.bindings(ctx, host.id))
      ?.find((candidate) => candidate.clock);
    if (binding)
      state.timeRemap = (yield* this.expressionValue({
        ctx,
        layer: host,
        binding,
        state,
        value: state.timeRemap!,
      })) as number;
    const time = state.timeRemap!;
    if (!Number.isFinite(time))
      passageError("comp-evaluation-time", "Precomp time must be finite", {
        path: `${host.id}.timeRemap`,
      });
    ctx.clocks.set(host.id, time);
    ctx.activeClocks.delete(host.id);
    return time;
  }

  /** A precomp clock's keyed and driven remap value, before its expression. */
  private *clockBase(
    ctx: Context,
    host: CompositionLayer,
  ): Task<EvaluatedLayer> {
    const state = baseState(
      this.compiled.comp,
      ctx,
      host,
      this.shapeBudget(ctx, host),
    );
    yield* this.motion(ctx, state, true);
    return state;
  }

  private *scopeFor(path: Pick<PropertyPath, "scope">): Task<Context> {
    let ctx = this.root;
    for (const id of path.scope)
      ctx = yield* this.child(ctx, this.layer(ctx, id));
    return ctx;
  }

  property(path: PropertyPath): PropertyValue {
    return this.run(this.propertyTask(path));
  }

  /** Expression-stage value of a property: keys, motion craft and expressions. */
  stageProperty(path: PropertyPath): StageSample {
    return this.run(this.stagePropertyTask(path));
  }

  private *stagePropertyTask(path: PropertyPath): Task<StageSample> {
    const ctx = yield* this.scopeFor(path);
    const layer = this.layer(ctx, path.layer);
    const value = yield* this.readStage(ctx, layer, path.segments);
    const { state } = yield* this.stage(ctx, layer);
    return {
      value,
      time: state.time,
      keyTime: state.sampleIndex ?? state.time,
    };
  }

  private *propertyTask(path: PropertyPath): Task<PropertyValue> {
    if (path.layer === "comp")
      return sampleCamera(this.compiled.comp, this.time)[
        path.segments[1]!.name as "x" | "y" | "zoom"
      ];
    const ctx = yield* this.scopeFor(path);
    const layer = this.layer(ctx, path.layer);
    // A clock can be read without asking for the enclosing layer's transform.
    if (layer.type === "precomp" && path.segments[0]!.name === "timeRemap")
      return yield* this.clock(ctx, layer);
    return readProperty(yield* this.layerState(ctx, layer), path.segments);
  }

  private *source(text: string, time: number): Task<number> {
    if (!text.includes(".")) return this.signalAt(text, time);
    return (yield* this.at(time).propertyTask(
      resolvedPath(this.compiled, text),
    )) as number;
  }

  private signalAt(id: string, time: number): number {
    const signal = this.compiled.signals.get(id)!;
    let samples = this.session.signals.get(signal);
    if (!samples) this.session.signals.set(signal, (samples = new Map()));
    const cached = samples.get(time);
    if (cached !== undefined) return cached;
    const value = sampleSignal(signal, time, this.compiled.comp.fps);
    if (samples.size >= 128) samples.delete(samples.keys().next().value!);
    samples.set(time, value);
    return value;
  }

  private *driverValue(motion: CompositionDriver): Task<number> {
    const samples = driverSamples(this.time, motion.map);
    let sample = samples.next();
    while (!sample.done) {
      let value = 0;
      for (const source of motion.sum ?? [motion.source ?? motion.signal!])
        value += yield* this.source(source, sample.value);
      sample = samples.next(value);
    }
    return sample.value;
  }

  /** Whether drivers, active periodic motion or expressions write constraintReference.axis. */
  private writesReference(ctx: Context, state: EvaluatedLayer) {
    const key = this.bindings(ctx, state.id);
    const written =
      state.constraintReference.length === 3
        ? [false, false, false]
        : [false, false];
    const mark = ({ path }: { path: PropertyPath }) => {
      if (path.segments[0]!.name !== "constraintReference") return;
      const axis = path.segments[1]?.name;
      if (axis === undefined) written.fill(true);
      else if (
        COMPONENT[axis] !== undefined &&
        COMPONENT[axis]! < written.length
      )
        written[COMPONENT[axis]!] = true;
    };
    this.compiled.drivers.get(key)?.forEach(mark);
    this.compiled.periodic
      .get(key)
      ?.forEach(
        (binding) =>
          this.time >= binding.motion.start &&
          this.time <= binding.motion.end &&
          mark(binding),
      );
    this.compiled.expressions.get(key)?.forEach(mark);
    return written;
  }

  /** Clamp written values and keep an unauthored constraint reference on the anchor. */
  private normalize(
    ctx: Context,
    state: EvaluatedLayer,
    phase: CameraValidationPhase = "intermediate",
  ) {
    state.transform.opacity = unit(state.transform.opacity);
    if (state.gainDb !== undefined)
      state.gainDb = Math.max(-120, Math.min(12, state.gainDb));
    if (state.pan !== undefined)
      state.pan = Math.max(-1, Math.min(1, state.pan));
    if (state.depthMotion)
      validateDepthMotion(state.depthMotion, state.id, this.time);
    if (state.imagePlane)
      validateImagePlane(state.imagePlane, state.id, this.time);
    if (state.light) {
      try {
        validateLight(state.light, false);
      } catch (error) {
        passageError(
          "comp-light-settings",
          error instanceof Error ? error.message : String(error),
          {
            node: state.id,
            path: this.bindings(ctx, state.id),
            frame: this.time,
          },
        );
      }
    }
    if (state.camera) {
      try {
        refreshCameraControls(state.camera, ctx.scope.width, phase);
      } catch (error) {
        passageError(
          "comp-camera-settings",
          error instanceof Error ? error.message : String(error),
          {
            node: state.id,
            path: this.bindings(ctx, state.id),
            frame: this.time,
          },
        );
      }
    }
    clampEffects(state.effects);
    if (state.contents)
      clampShapes(state.contents, this.shapeBudget(ctx, state.layer));
    if (state.color) state.color = state.color.map(unit) as typeof state.color;
    if (state.reveal !== undefined) state.reveal = unit(state.reveal);
    if (state.stateMix !== undefined) state.stateMix = unit(state.stateMix);
    for (const mask of state.masks) {
      mask.opacity = unit(mask.opacity);
      mask.feather = Math.max(0, mask.feather);
    }
    if (state.layer.constraintReference === undefined) {
      const written = this.compiled.referenceWrites
        ? this.writesReference(ctx, state)
        : undefined;
      for (let axis = 0; axis < state.constraintReference.length; axis++)
        if (!written?.[axis])
          state.constraintReference[axis] = state.transform.anchor[axis]!;
    }
  }

  private *motion(
    ctx: Context,
    state: EvaluatedLayer,
    remapOnly = false,
  ): Task<void> {
    const key = this.bindings(ctx, state.id),
      comp = this.compiled.comp;
    if (
      !state.masks.length &&
      !state.effects.length &&
      !this.compiled.periodic.has(key) &&
      !this.compiled.drivers.has(key)
    )
      return;
    const accepts = (path: PropertyPath) =>
      !remapOnly || path.segments[0]!.name === "timeRemap";
    for (const layer of order) {
      for (const { motion, path } of this.compiled.periodic.get(key) ?? []) {
        if (
          !accepts(path) ||
          (motion.layer ?? "carrier") !== layer ||
          this.time < motion.start ||
          this.time > motion.end
        )
          continue;
        const base = readProperty(state, path.segments) as number;
        const weight = motion.weight
          ? unit(motionScalar(motion.weight, this.time, comp.fps))
          : 1;
        writeProperty(
          state,
          path.segments,
          blendValue(
            base,
            samplePeriodic(motion, this.time - motion.start),
            motion.blend ?? "add",
            weight,
          ),
        );
      }
      for (const { motion, path } of this.compiled.drivers.get(key) ?? []) {
        if (!accepts(path) || (motion.layer ?? "action") !== layer) continue;
        const value = yield* this.driverValue(motion);
        const weight = motion.weight
          ? unit(motionScalar(motion.weight, this.time, comp.fps))
          : 1;
        const multiply =
          path.segments[0]!.name === "transform" &&
          ["scale", "opacity"].includes(path.segments[1]!.name);
        const blend =
          motion.blend ??
          (layer === "action"
            ? "replace"
            : layer === "response" && multiply
              ? "multiply"
              : "add");
        writeProperty(
          state,
          path.segments,
          blendValue(
            readProperty(state, path.segments) as number,
            value,
            blend,
            weight,
          ),
        );
      }
    }
    this.normalize(ctx, state);
  }

  private *stageTask(ctx: Context, layer: CompositionLayer): Task<Stage> {
    const cached = ctx.stages.get(layer.id);
    if (cached) return cached;
    if (ctx.stageActive.has(layer.id))
      passageError(
        "comp-expression-cycle",
        "Expression stage dependency cycle",
        {
          path: this.bindings(ctx, layer.id),
          frame: this.time,
        },
      );
    ctx.stageActive.add(layer.id);
    const state = baseState(
      this.compiled.comp,
      ctx,
      layer,
      this.shapeBudget(ctx, layer),
    );
    yield* this.motion(ctx, state);
    // Declare an expression's primary optic before any film-size write so
    // derived optical reads cannot depend on object insertion order.
    if (
      state.camera &&
      this.compiled.expressions
        .get(this.bindings(ctx, layer.id))
        ?.some((binding) => binding.segments[0]!.name === "focalLength")
    ) {
      state.camera.opticalMode = "focal-length";
      this.normalize(ctx, state);
    }
    const stage: Stage = { state };
    ctx.stageActive.delete(layer.id);
    ctx.stages.set(layer.id, stage);
    return stage;
  }

  private *expressionTask(
    ctx: Context,
    layer: CompositionLayer,
    binding: ExpressionBinding,
  ): Task<true> {
    const stage = yield* this.stage(ctx, layer);
    if (stage.applied?.has(binding.key)) return true;
    if (stage.active?.has(binding.key))
      passageError("comp-expression-cycle", "Expression dependency cycle", {
        path: binding.expression.entry.target,
        frame: this.time,
      });
    (stage.active ??= new Set()).add(binding.key);
    const value = copy(readProperty(stage.state, binding.segments));
    const result = yield* this.expressionValue({
      ctx,
      layer,
      binding,
      state: stage.state,
      value,
    });
    writeValue(stage.state, binding.segments, result);
    this.normalize(ctx, stage.state);
    (stage.pre ??= new Map()).set(binding.key, value);
    (stage.applied ??= new Set()).add(binding.key);
    stage.active.delete(binding.key);
    return true;
  }

  /** A property's expression-stage value; overlapping expressions apply first. */
  private *readStage(
    ctx: Context,
    layer: CompositionLayer,
    segments: PropertyPathSegment[],
  ): Task<Numeric> {
    if (layer.type === "precomp" && segments[0]!.name === "timeRemap")
      return yield* this.clock(ctx, layer);
    const stage = yield* this.stage(ctx, layer);
    if (stage.constrained && !stage.sealed) {
      // Without expressions the stage is keys plus motion craft; rebuild it.
      const fresh = baseState(
        this.compiled.comp,
        ctx,
        layer,
        this.shapeBudget(ctx, layer),
      );
      yield* this.motion(ctx, fresh);
      return copy(readProperty(fresh, segments));
    }
    if (!stage.sealed) {
      for (const anchor of implicitAnchorDependencies(
        layer,
        segments,
        this.writesReference(ctx, stage.state),
      ))
        yield* this.readStage(ctx, layer, anchor);
      const bindings =
          this.compiled.expressions.get(this.bindings(ctx, layer.id)) ?? [],
        optics =
          layer.type === "camera"
            ? cameraOpticalDependencies(layer, segments[0]!.name, [
                ...bindings.map((binding) => binding.segments[0]!.name),
                ...(stage.state.camera?.opticalMode === "focal-length"
                  ? ["focalLength"]
                  : []),
              ])
            : [];
      for (const binding of bindings)
        if (
          !binding.clock &&
          (overlaps(binding.segments, segments) ||
            optics.includes(binding.segments[0]!.name))
        )
          yield* this.applied(ctx, layer, binding);
    }
    return copy(readProperty(stage.sealed ?? stage.state, segments));
  }

  /** This property's pre-expression value at another root frame. */
  private *ownValueAt(env: ExpressionEnv, frame: number): Task<Numeric> {
    const evaluation = this.at(frame);
    const ctx = yield* evaluation.scopeFor({ scope: env.ctx.route });
    if (env.binding.clock)
      return (yield* evaluation.clockBase(ctx, env.layer)).timeRemap!;
    const stage = yield* evaluation.stage(ctx, env.layer);
    return copy(
      stage.pre?.get(env.binding.key) ??
        readProperty(stage.state, env.binding.segments),
    );
  }

  private *readPath(path: PropertyPath, frame: number): Task<Numeric> {
    checkFrame(frame, path);
    const evaluation = this.at(frame);
    if (path.layer === "comp")
      return sampleCamera(this.compiled.comp, frame)[
        path.segments[1]!.name as "x" | "y" | "zoom"
      ];
    const ctx = yield* evaluation.scopeFor(path);
    return yield* evaluation.readStage(
      ctx,
      evaluation.layer(ctx, path.layer),
      path.segments,
    );
  }

  private *expressionValue(env: ExpressionEnv): Task<Numeric> {
    const result = (yield* this.expr(
      env.binding.expression.ast,
      env,
    )) as Numeric;
    const values = Array.isArray(result) ? result : [result];
    if (!values.every((v) => typeof v === "number" && Number.isFinite(v)))
      passageError(
        "comp-expression-value",
        `Expression for "${env.binding.expression.entry.target}" produced a non-finite value`,
        { path: env.binding.expression.entry.target, frame: this.time },
      );
    return result;
  }

  private *expr(
    node: ExpressionAst,
    env: ExpressionEnv,
  ): Task<ExpressionValue> {
    if ("num" in node) return node.num;
    if ("bool" in node) return node.bool;
    if ("str" in node) return node.str;
    if ("color" in node) return rgba(node.color);
    if ("vec" in node) {
      const items: number[] = [];
      for (const item of node.vec)
        items.push((yield* this.expr(item, env)) as number);
      return items;
    }
    if ("id" in node) {
      const fps = this.compiled.comp.fps;
      switch (node.id) {
        case "time":
          return this.time / fps;
        case "frame":
          return this.time;
        case "fps":
          return fps;
        case "value":
          return copy(env.value);
        case "index":
          return env.ctx.scope.layers.indexOf(env.layer) + 1;
        case "layerCount":
          return env.ctx.scope.layers.length;
      }
    }
    if ("member" in node)
      return ((yield* this.expr(node.of, env)) as number[])[
        COMPONENT[node.member]!
      ]!;
    if ("call" in node) return yield* this.call(node, env);
    const [a, b, c] = node.args;
    switch (node.op) {
      case "neg":
        return map((yield* this.expr(a!, env)) as number, (x) => -x);
      case "!":
        return !(yield* this.expr(a!, env));
      case "?:":
        return (yield* this.expr(a!, env))
          ? yield* this.expr(b!, env)
          : yield* this.expr(c!, env);
      case "&&":
        return (
          ((yield* this.expr(a!, env)) as boolean) &&
          ((yield* this.expr(b!, env)) as boolean)
        );
      case "||":
        return (
          ((yield* this.expr(a!, env)) as boolean) ||
          ((yield* this.expr(b!, env)) as boolean)
        );
    }
    const left = yield* this.expr(a!, env),
      right = yield* this.expr(b!, env);
    switch (node.op) {
      case "+":
        return zip(left, right, (x, y) => x + y);
      case "-":
        return zip(left, right, (x, y) => x - y);
      case "*":
        return zip(left, right, (x, y) => x * y);
      case "/":
        return zip(left, right, (x, y) => x / y);
      case "%":
        return zip(left, right, (x, y) => x % y);
      case "<":
        return (left as number) < (right as number);
      case "<=":
        return (left as number) <= (right as number);
      case ">":
        return (left as number) > (right as number);
      case ">=":
        return (left as number) >= (right as number);
      case "==":
        return left === right;
      case "!=":
        return left !== right;
    }
    return passageError("comp-expression-type", `Unknown operator`, {
      path: env.binding.expression.entry.target,
    });
  }

  /** Own keys of the expression target, for loops, inertia, anticipation and roving. */
  private curve(env: ExpressionEnv) {
    if (env.curve === undefined)
      env.curve =
        ownCurve(env.layer, env.binding.segments, env.ctx.fps) ?? null;
    return env.curve ?? undefined;
  }

  private *call(
    node: Extract<ExpressionAst, { call: string }>,
    env: ExpressionEnv,
  ): Task<ExpressionValue> {
    const fps = this.compiled.comp.fps;
    const args: ExpressionValue[] = [];
    const reads = env.binding.expression.reads;
    // Path arguments are string literals resolved during validation.
    const pathOf = (arg: ExpressionAst) =>
      reads.find((read) => read.text === (arg as { str: string }).str)!.path;
    const evaluated = (from = 0) => this.evaluateArgs(node, env, args, from);
    const keyTime = env.state.sampleIndex ?? env.state.time;
    const seconds = (value: ExpressionValue) =>
      secondsToFrames(value as number, fps);
    const fail = (message: string): never =>
      passageError("comp-expression-value", `${node.call}(): ${message}`, {
        path: env.binding.expression.entry.target,
        frame: this.time,
      });
    switch (node.call) {
      case "if":
        return (yield* this.expr(node.args[0]!, env))
          ? yield* this.expr(node.args[1]!, env)
          : yield* this.expr(node.args[2]!, env);
      case "ref":
        return yield* this.readPath(pathOf(node.args[0]!), this.time);
      case "valueAtTime":
      case "velocityAtTime": {
        const own = node.args.length === 1;
        const [t] = yield* evaluated(own ? 0 : 1);
        const frame = seconds(t!);
        const read = (at: number) =>
          own
            ? this.ownValueAt(env, checkFrame(at, env.binding.path))
            : this.readPath(pathOf(node.args[0]!), at);
        if (node.call === "valueAtTime") return yield* read(frame);
        const after = yield* read(frame + 1),
          before = yield* read(frame - 1);
        return zip(after, before, (x, y) => ((x - y) * fps) / 2);
      }
      case "signal":
        return this.signalAt((node.args[0] as { str: string }).str, this.time);
      case "spring": {
        const [frequency, damping, delay = 0] = (yield* evaluated(
          1,
        )) as number[];
        if (!(frequency! > 0 && frequency! <= 30))
          fail("frequency must be in (0, 30] Hz");
        if (!(damping! > 0 && damping! <= 4)) fail("damping must be in (0, 4]");
        if (!(delay >= 0 && delay * fps <= COMPOSITION_LIMITS.maxKeyFrame))
          fail("delay must be a non-negative number of seconds");
        const path = pathOf(node.args[0]!);
        const shift = secondsToFrames(delay, fps);
        const input = (frame: number) => this.readPath(path, frame - shift);
        const end = this.time;
        if (end <= 0) return yield* input(end);
        const omega = (2 * Math.PI * frequency!) / fps;
        const first = (yield* input(0)) as ExpressionValue;
        let x = Array.isArray(first) ? [...first] : [first as number];
        let v = x.map(() => 0);
        let previous = x;
        for (let start = 0; start < end; start++) {
          const h = Math.min(1, end - start);
          const next = (yield* input(start + h)) as ExpressionValue;
          const b = Array.isArray(next) ? next : [next as number];
          const stepped = x.map((xi, i) =>
            springStep(xi, v[i]!, previous[i]!, b[i]!, h, omega, damping!),
          );
          x = stepped.map(([position]) => position);
          v = stepped.map(([, velocity]) => velocity);
          previous = b;
        }
        return Array.isArray(first) ? x : x[0]!;
      }
      case "heading":
        return yield* this.heading(pathOf(node.args[0]!));
    }
    yield* evaluated();
    const n = args as number[];
    switch (node.call) {
      case "clamp":
        return zip(zip(args[0]!, args[1]!, Math.max), args[2]!, Math.min);
      case "mix":
        return lerp(args[0]!, args[1]!, n[2]!);
      case "linear":
      case "ease":
      case "easeIn":
      case "easeOut": {
        const [t, low, high, from, to] =
          args.length === 3 ? [n[0]!, 0, 1, args[1]!, args[2]!] : args;
        const span = (high as number) - (low as number);
        const progress = span ? ((t as number) - (low as number)) / span : 1;
        return lerp(from!, to!, easeProgress(node.call as EaseKind, progress));
      }
      case "wiggle": {
        const [frequency, amplitude, seed = 0, octaves = 1] = n;
        const t = this.time / fps;
        return Array.isArray(env.value)
          ? env.value.map(
              (x, i) =>
                x + wiggleOffset(frequency!, amplitude!, seed, octaves, t, i),
            )
          : (env.value as number) +
              wiggleOffset(frequency!, amplitude!, seed, octaves, t, 0);
      }
      case "noise":
        return noise(n[0]!, n[1]!);
      case "random":
        return random(n[0]!, n[1]!);
      case "loopIn":
      case "loopOut":
        return loop(
          this.curve(env),
          node.call === "loopIn" ? "in" : "out",
          ((args[0] as string | undefined) ?? "cycle") as LoopMode,
          n[1] ?? 0,
          keyTime,
          env.value,
        );
      case "smooth": {
        const width = Math.min(60, Math.abs(n[0] ?? 0.2));
        const samples = n[1] ?? 5;
        let total: ExpressionValue | undefined;
        for (let i = 0; i < samples; i++) {
          const offset = samples === 1 ? 0 : (i / (samples - 1) - 0.5) * width;
          const value = yield* this.ownValueAt(
            env,
            this.time + secondsToFrames(offset, fps),
          );
          total =
            total === undefined ? value : zip(total, value, (x, y) => x + y);
        }
        return map(total!, (x) => x / samples);
      }
      case "lookAt": {
        const [from, to] = args as number[][];
        return angleOf(to![0]! - from![0]!, to![1]! - from![1]!);
      }
      case "length":
        return args.length === 1
          ? vectorLength(args[0] as number[])
          : vectorLength(zip(args[0]!, args[1]!, (x, y) => x - y) as number[]);
      case "normalize": {
        const vector = args[0] as number[];
        const length = vectorLength(vector);
        return length ? vector.map((x) => x / length) : vector.map(() => 0);
      }
      case "step":
        return n[1]! < n[0]! ? 0 : 1;
      case "abs":
        return map(args[0]!, Math.abs);
      case "floor":
        return map(args[0]!, Math.floor);
      case "ceil":
        return map(args[0]!, Math.ceil);
      case "round":
        return map(args[0]!, (x) => Math.sign(x) * Math.round(Math.abs(x)));
      case "sign":
        return map(args[0]!, Math.sign);
      case "sqrt":
        return map(args[0]!, Math.sqrt);
      case "exp":
        return map(args[0]!, Math.exp);
      case "log":
        return map(args[0]!, Math.log);
      case "sin":
        return map(args[0]!, Math.sin);
      case "cos":
        return map(args[0]!, Math.cos);
      case "tan":
        return map(args[0]!, Math.tan);
      case "degrees":
        return map(args[0]!, (x) => (x * 180) / Math.PI);
      case "radians":
        return map(args[0]!, (x) => (x * Math.PI) / 180);
      case "min":
        return zip(args[0]!, args[1]!, Math.min);
      case "max":
        return zip(args[0]!, args[1]!, Math.max);
      case "pow":
        return zip(args[0]!, args[1]!, (x, y) => x ** y);
      case "atan2":
        return Math.atan2(n[0]!, n[1]!);
      case "rgba":
        return [n[0]!, n[1]!, n[2]!, n[3]!];
      case "inertia":
        return inertia(
          this.curve(env),
          keyTime,
          env.ctx.fps,
          n[0]!,
          n[1]!,
          n[2]!,
          env.value,
        );
      case "anticipate":
        return anticipate(
          this.curve(env),
          keyTime,
          n[0]!,
          secondsToFrames(n[1]!, env.ctx.fps),
          env.value,
        );
      case "rove":
        return rove(this.curve(env), keyTime, env.value);
      case "squash":
        return squash(args[0] as number[], n[1]!, n[2]!, args[3] === true);
    }
    return fail("unknown built-in");
  }

  private *evaluateArgs(
    node: Extract<ExpressionAst, { call: string }>,
    env: ExpressionEnv,
    into: ExpressionValue[],
    from: number,
  ): Task<ExpressionValue[]> {
    for (const arg of node.args.slice(from))
      into.push(yield* this.expr(arg, env));
    return into;
  }

  /**
   * Clockwise direction of travel of a 2D path in degrees: the ±1 frame chord, else
   * the last direction within 64 frames, else the first within the next 64.
   */
  private *heading(path: PropertyPath): Task<number> {
    const at = (frame: number) => this.readPath(path, frame) as Task<number[]>;
    const direction = (a: number[], b: number[]) =>
      vectorLength([a[0]! - b[0]!, a[1]! - b[1]!]) > 1e-9
        ? angleOf(a[0]! - b[0]!, a[1]! - b[1]!)
        : undefined;
    const here = yield* at(this.time);
    let angle = direction(yield* at(this.time + 1), yield* at(this.time - 1));
    for (
      let k = 1;
      angle === undefined && k <= AUTO_ORIENT_LOOKAROUND_FRAMES;
      k++
    )
      angle = direction(here, yield* at(this.time - k));
    for (
      let k = 1;
      angle === undefined && k <= AUTO_ORIENT_LOOKAROUND_FRAMES;
      k++
    )
      angle = direction(yield* at(this.time + k), here);
    return angle ?? 0;
  }

  private *spatialHeading(path: PropertyPath): Task<[number, number]> {
    const at = (frame: number) => this.readPath(path, frame) as Task<number[]>;
    const direction = (a: number[], b: number[]) => {
      const [x, y, z] = [0, 1, 2].map(
        (axis) => (a[axis] ?? 0) - (b[axis] ?? 0),
      );
      if (Math.hypot(x!, y!, z!) <= 1e-9) return undefined;
      return [
        (Math.atan2(y!, x!) * 180) / Math.PI,
        (-Math.atan2(z!, Math.hypot(x!, y!)) * 180) / Math.PI,
      ] as [number, number];
    };
    const here = yield* at(this.time);
    let angles = direction(yield* at(this.time + 1), yield* at(this.time - 1));
    for (
      let k = 1;
      angles === undefined && k <= AUTO_ORIENT_LOOKAROUND_FRAMES;
      k++
    )
      angles = direction(here, yield* at(this.time - k));
    for (
      let k = 1;
      angles === undefined && k <= AUTO_ORIENT_LOOKAROUND_FRAMES;
      k++
    )
      angles = direction(yield* at(this.time + k), here);
    return angles ?? [0, 0];
  }

  evaluate(ctx: Context, layer: CompositionLayer): EvaluatedLayer {
    return this.run(this.layerTask(ctx, layer));
  }

  private countLayer() {
    if (++this.count > 20_000)
      passageError(
        "comp-evaluation-limit",
        "Evaluation exceeds 20,000 layer instances",
        { path: "layers" },
      );
  }

  private *layerTask(
    ctx: Context,
    layer: CompositionLayer,
  ): Task<EvaluatedLayer> {
    const cached = ctx.states.get(layer.id);
    if (cached) return cached;
    if (ctx.active.has(layer.id))
      passageError("comp-motion-cycle", "Evaluation dependency cycle", {
        path: this.bindings(ctx, layer.id),
      });
    this.countLayer();
    ctx.active.add(layer.id);
    // Evaluated inline: the stage's own dependencies still go through the stack.
    const stage =
      ctx.stages.get(layer.id) ?? (yield* this.stageTask(ctx, layer));
    const state = stage.state;
    const binding = layer.native3D;
    const controller = binding?.sceneLayer ?? layer.overlayAfter;
    const nativeController = controller
      ? yield* this.layerState(ctx, this.layer(ctx, controller))
      : undefined;
    if (this.compiled.expressions.size)
      for (const binding of this.compiled.expressions.get(
        this.bindings(ctx, layer.id),
      ) ?? [])
        if (!binding.clock) yield* this.applied(ctx, layer, binding);
    if (state.camera) this.normalize(ctx, state, "settled");
    if (layer.type === "precomp")
      state.timeRemap = yield* this.clock(ctx, layer);
    if (
      layer.type === "video" ||
      layer.type === "sequence" ||
      layer.type === "audio"
    )
      state.media = sampledCompositionMedia(
        layer,
        this.compiled.comp.assets.find((a) => a.id === layer.asset)!,
        state.timeRemap!,
        state.time,
        ctx.fps,
      );
    if (state.contents && binding?.role !== "screen-anchor")
      state.shapes = compileShapes(
        state.contents,
        state.time / ctx.fps,
        this.shapeBudget(ctx, layer),
      );
    validateEffectParameters(state.effects, {
      node: layer.id,
      path: layerKey(ctx.route, layer.id),
      frame: this.time,
    });
    // Only compositions with stage readers pay for the pre-constraint copy.
    if (this.compiled.stageReads)
      stage.sealed = sealStage(state, this.shapeBudget(ctx, layer));
    else stage.constrained = true;
    // AE auto-orient: added after expressions, invisible to rotation reads.
    if (layer.transform?.autoOrient === "path") {
      const path = {
        scope: ctx.route,
        layer: layer.id,
        segments: AUTO_ORIENT_POSITION,
      };
      if (layer.threeD || layer.type === "light") {
        const [rotation, rotationY] = yield* this.spatialHeading(path);
        state.transform.rotation += rotation;
        state.transform.rotationY =
          (state.transform.rotationY ?? 0) + rotationY;
      } else state.transform.rotation += yield* this.heading(path);
    }
    const parent = layer.parent
      ? yield* this.layerState(ctx, this.layer(ctx, layer.parent))
      : undefined;
    const parentMatrix = parent?.worldMatrix ?? identity();
    for (const constraint of ctx.scope.constraints ?? []) {
      if (constraint.target !== layer.id) continue;
      const reference =
        "anchor" in constraint
          ? constraint.anchor
          : "surface" in constraint
            ? constraint.surface
            : "toward" in constraint
              ? constraint.toward
              : "path" in constraint
                ? constraint.path
                : undefined;
      if (reference) yield* this.layerState(ctx, this.layer(ctx, reference));
    }
    applyConstraints(state, {
      comp: this.compiled.comp,
      scope: ctx.scope,
      time: ctx.time,
      fps: ctx.fps,
      options: this.options,
      parentMatrix,
      budget: this.shapeBudget(ctx, layer),
      signal: (id) => this.signalAt(id, this.time),
      other: (id) => ctx.states.get(id)!,
    });
    state.localMatrix = transformMatrix(state.transform);
    state.worldMatrix = multiplyMatrix(parentMatrix, state.localMatrix);
    if (this.compiled.spatialScopes.has(ctx.scope)) {
      try {
        const spatial = state.transform.position.length === 3;
        const local = spatial
          ? layerMatrix3d({
              ...state.transform,
              anchor: state.transform.anchor as [number, number, number],
              position: state.transform.position as [number, number, number],
              scale: state.transform.scale as [number, number, number],
              orientation: state.transform.orientation ?? [0, 0, 0],
              rotationX: state.transform.rotationX ?? 0,
              rotationY: state.transform.rotationY ?? 0,
            })
          : affineMatrix4(state.localMatrix);
        state.worldMatrix3d = parent?.worldMatrix3d
          ? multiplyWorldMatrices(parent.worldMatrix3d, local)
          : local;
        if (spatial || parent?.spatialWorld) {
          state.spatialWorld = true;
          state.worldMatrix = [
            state.worldMatrix3d[0],
            state.worldMatrix3d[1],
            state.worldMatrix3d[4],
            state.worldMatrix3d[5],
            state.worldMatrix3d[12],
            state.worldMatrix3d[13],
          ];
        }
      } catch (error) {
        passageError(
          "comp-3d-transform",
          error instanceof Error ? error.message : String(error),
          {
            node: state.id,
            path: this.bindings(ctx, state.id) + ".transform",
            frame: this.time,
          },
        );
      }
    }
    const inherited = parent
      ? (ctx.groupOpacity.get(parent.id) ?? 1) *
        (parent.layer.type === "group" ? parent.transform.opacity : 1)
      : 1;
    ctx.groupOpacity.set(layer.id, inherited);
    state.opacity = state.transform.opacity * inherited;
    let root = layer;
    while (root.parent) root = this.layer(ctx, root.parent);
    const camera =
      ctx.scope === this.compiled.comp && this.compiled.comp.camera2d
        ? this.camera(root.cameraDepth ?? 1)
        : identity();
    state.screenMatrix = multiplyMatrix(camera, state.worldMatrix);
    if (binding?.role === "screen-anchor") {
      if (!nativeController?.visible || !nativeController.nativeFrame)
        state.visible = false;
      else {
        applyNativeScreenBinding(
          state,
          nativeController.nativeFrame,
          binding,
          multiplyMatrix(camera, parentMatrix),
        );
        if (binding.target.kind === "position") {
          state.localMatrix = transformMatrix(state.transform);
          state.worldMatrix = multiplyMatrix(parentMatrix, state.localMatrix);
          state.screenMatrix = multiplyMatrix(camera, state.worldMatrix);
        }
      }
      if (state.contents)
        state.shapes = compileShapes(
          state.contents,
          state.time / ctx.fps,
          this.shapeBudget(ctx, layer),
        );
    }
    if (binding?.role === "world-graphic") {
      state.visible &&= nativeController?.visible === true;
      if (nativeController?.nativeFrame) {
        state.nativeFrame = nativeController.nativeFrame;
        if (binding.part !== undefined) {
          const part = nativeController.nativeFrame.frame.parts[binding.part];
          if (!part)
            passageError(
              "comp-native3d-binding",
              `Unknown world graphic part ${binding.part}`,
              {
                node: layer.id,
                path: this.bindings(ctx, layer.id) + ".native3D.part",
                frame: this.time,
              },
            );
          state.visible &&= part.visible;
        }
      }
      const determinant =
        state.localMatrix[0] * state.localMatrix[3] -
        state.localMatrix[1] * state.localMatrix[2];
      if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12)
        passageError(
          "comp-native3d-graphic",
          "World artwork requires a nonsingular local pixel transform",
          {
            node: layer.id,
            path: this.bindings(ctx, layer.id) + ".transform",
            frame: this.time,
          },
        );
      if (
        binding.alphaMode === "opaque" &&
        (state.opacity !== 1 ||
          state.transform.opacity !== 1 ||
          state.color?.[3] !== 1)
      )
        passageError(
          "comp-native3d-graphic",
          "Opaque world graphics require fully opaque unmodified solid paint",
          {
            node: layer.id,
            path: this.bindings(ctx, layer.id) + ".native3D.alphaMode",
            frame: this.time,
          },
        );
    }
    const local = localBounds(
      this.compiled.comp,
      ctx.scope,
      state,
      this.options,
    );
    state.bounds = local
      ? effectBounds(projectBounds(local, state.screenMatrix), state.effects, {
          node: layer.id,
          path: layerKey(ctx.route, layer.id),
          frame: this.time,
        })
      : null;
    state.visible &&= !layer.guide || this.options.includeGuides === true;
    // Group visibility gates descendants; ordinary null parenting only carries transforms.
    // A matte's enable/solo switches do not hide its alpha-producing children.
    const parentVisible =
      parent && ctx.matteLayers.has(parent.id)
        ? scopeTimeWithin(
            ctx,
            parent.layer.inPoint ?? 0,
            parent.layer.outPoint ?? ctx.scope.frameCount,
          )
        : parent?.visible;
    const groupVisible = parent
      ? (ctx.groupVisible.get(parent.id) ?? true) &&
        (parent.layer.type !== "group" || parentVisible === true)
      : true;
    ctx.groupVisible.set(layer.id, groupVisible);
    state.visible &&= groupVisible;
    if (layer.overlayAfter && nativeController?.visible !== true)
      state.visible = false;
    if (layer.type === "native3d" && state.visible) {
      const matrices = [
        state.localMatrix,
        state.worldMatrix,
        state.screenMatrix,
      ];
      for (
        let ancestor = parent;
        ancestor;
        ancestor = ancestor.layer.parent
          ? ctx.states.get(ancestor.layer.parent)
          : undefined
      )
        matrices.push(
          ancestor.localMatrix,
          ancestor.worldMatrix,
          ancestor.screenMatrix,
        );
      const expected = identity();
      if (
        matrices.some((matrix) =>
          matrix.some(
            (value, index) =>
              !Number.isFinite(value) ||
              Math.abs(value - expected[index]!) > 1e-12,
          ),
        ) ||
        state.spatialWorld ||
        state.worldMatrix3d
      )
        passageError(
          "comp-native3d-controller-transform",
          "Native controller and its effective ancestors/camera must have identity placement",
          {
            node: layer.id,
            path:
              this.compiled.comp.camera2d && ctx.scope === this.compiled.comp
                ? "camera2d"
                : this.bindings(ctx, layer.id) + ".transform",
            frame: this.time,
          },
        );
      if (state.opacity !== 1)
        passageError(
          "comp-native3d-controller-style",
          "Native joint pass requires controller and organizing-group opacity 1",
          {
            node: layer.id,
            path: this.bindings(ctx, layer.id) + ".transform.opacity",
            frame: this.time,
          },
        );
      const prepared = this.options.preparedNative3D;
      if (!prepared || !Object.hasOwn(prepared, layer.asset))
        passageError(
          "comp-native3d-not-ready",
          "Prepare native sources before composition evaluation",
          {
            node: layer.id,
            path: this.bindings(ctx, layer.id) + ".asset",
            frame: this.time,
          },
        );
      const source = prepared[layer.asset]!;
      const sample = {
        scope: ctx.route.length ? ctx.route.join("/") : ctx.scope.id,
        scopeFrame: ctx.time,
        owningScopeFps: ctx.fps,
        layerTime: state.time,
        width: ctx.scope.width,
        height: ctx.scope.height,
      };
      state.nativeFrame =
        source.version === "prepared-native3d-scene-3"
          ? sampleNativeFrameV3(source, layer, sample)
          : source.version === "prepared-native3d-scene-2"
            ? sampleNativeFrameV2(source, layer, sample)
            : sampleNativeFrame(source, layer, sample);
    }
    state.drawable =
      state.visible &&
      !["null", "group", "camera", "light", "audio"].includes(layer.type) &&
      !ctx.matteLayers.has(layer.id);
    ctx.active.delete(layer.id);
    ctx.states.set(layer.id, state);
    return state;
  }

  private readonly effectSources = new WeakMap<CompositionScope, Set<string>>();
  private effectSourceLayer(scope: CompositionScope, id: string): boolean {
    let sources = this.effectSources.get(scope);
    if (!sources) {
      sources = new Set(
        scope.layers.flatMap((layer) =>
          (layer.effects ?? []).flatMap((effect) =>
            Object.values(effect.inputs ?? {}),
          ),
        ),
      );
      this.effectSources.set(scope, sources);
    }
    if (!sources.size) return false;
    for (
      let layer = scope.layers.find((layer) => layer.id === id);
      layer;
      layer = scope.layers.find((parent) => parent.id === layer!.parent)
    ) {
      if (sources.has(layer.id)) return true;
      if (!layer.parent) break;
    }
    return false;
  }
  tree(ctx = this.root): EvaluatedLayerTree {
    const layers = ctx.scope.layers.map((layer) => this.evaluate(ctx, layer));
    const diagnostics: EvaluatedLayerTree["diagnostics"] = [];
    for (const state of layers) {
      if (state.layer.type === "text" && !state.bounds && state.visible)
        diagnostics.push({
          code: "comp-text-layout-missing",
          severity: "warning",
          message: "Supply measured text bounds for culling and diagnostics",
          node: state.id,
          path: this.bindings(ctx, state.id) + ".bounds",
          frame: ctx.time,
        });
      // Track mattes ignore `enabled` and solo, so matte precomps need content too.
      if (
        state.layer.type === "precomp" &&
        (state.visible ||
          ctx.matteLayers.has(state.id) ||
          this.effectSourceLayer(ctx.scope, state.id) ||
          this.options.precompContent?.has(layerKey(ctx.route, state.id)))
      )
        state.precomp = this.tree(this.run(this.child(ctx, state.layer)));
    }
    const tree: EvaluatedLayerTree = {
      id: ctx.scope.id,
      time: ctx.time,
      width: ctx.scope.width,
      height: ctx.scope.height,
      fps: ctx.fps,
      background:
        ctx.time >= 0 && ctx.time < ctx.scope.frameCount && ctx.scope.background
          ? rgba(ctx.scope.background)
          : null,
      layers,
      diagnostics,
    };
    if (this.compiled.spatialScopes.has(ctx.scope))
      projectSpatialScope(
        this.compiled.comp,
        ctx.scope,
        tree,
        this.options,
        ctx.route,
        this.time,
      );
    return tree;
  }

  /** Group visibility is authored metadata; audio never needs parent geometry. */
  private audioVisible(ctx: Context, layer: CompositionLayer): boolean {
    const visible = (candidate: CompositionLayer) =>
      layerVisible(ctx, candidate) &&
      (!candidate.guide || this.options.includeGuides === true);
    if (!visible(layer)) return false;
    for (let id = layer.parent; id; ) {
      const parent = this.layer(ctx, id);
      if (
        parent.type === "group" &&
        !(ctx.matteLayers.has(id)
          ? scopeTimeWithin(
              ctx,
              parent.inPoint ?? 0,
              parent.outPoint ?? ctx.scope.frameCount,
            )
          : visible(parent))
      )
        return false;
      id = parent.parent;
    }
    return true;
  }

  private audioLayer(
    ctx: Context,
    layer: Extract<CompositionLayer, { type: "audio" }>,
  ): EvaluatedCompositionAudio {
    const property = (name: "timeRemap" | "gainDb" | "pan") =>
      this.run(this.readStage(ctx, layer, [{ name }])) as number;
    const sourceSeconds = property("timeRemap");
    const gainDb = property("gainDb");
    const pan = property("pan");
    const { state } = this.run(this.stage(ctx, layer));
    const media = sampledCompositionMedia(
      layer,
      this.compiled.comp.assets.find((asset) => asset.id === layer.asset)!,
      sourceSeconds,
      state.time,
      ctx.fps,
    );
    if (this.naturalAudioLayer(ctx, layer)) {
      const { sample, clock } = ctx.naturalAudio!;
      media.clipSample = sample - clock.sampleAt(layer.startFrame ?? 0);
      media.sourceSample = (layer.sourceStartSample ?? 0) + media.clipSample;
    }
    return {
      key: this.bindings(ctx, layer.id),
      layer,
      sourceSample: media.sourceSample!,
      clipSample: media.clipSample!,
      gainDb,
      pan,
    };
  }

  /** Evaluate audible instances and their actual dependencies, without the picture tree. */
  audio(ctx = this.root): EvaluatedCompositionAudio[] {
    const scopes = audioScopes(this.compiled);
    if (
      !scopes.has(ctx.scope) ||
      !scopeTimeWithin(ctx, 0, ctx.scope.frameCount)
    )
      return [];
    const result: EvaluatedCompositionAudio[] = [];
    for (const layer of ctx.scope.layers) {
      if (layer.type === "audio") {
        this.countLayer();
        const state = this.audioLayer(ctx, layer);
        if (this.audioVisible(ctx, layer)) result.push(state);
      } else if (
        layer.type === "precomp" &&
        scopes.has(this.compiled.scopes.get(layer.comp)!)
      ) {
        this.countLayer();
        if (this.audioVisible(ctx, layer))
          result.push(...this.audio(this.run(this.child(ctx, layer))));
      }
    }
    return result;
  }
}

function overlaps(a: PropertyPathSegment[], b: PropertyPathSegment[]) {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++)
    if (a[i]!.name !== b[i]!.name || a[i]!.index !== b[i]!.index) return false;
  return true;
}

function checkFrame(frame: number, path: Pick<PropertyPath, "layer">) {
  if (
    !Number.isFinite(frame) ||
    Math.abs(frame) > COMPOSITION_LIMITS.maxKeyFrame
  )
    passageError(
      "comp-evaluation-time",
      `Expression time must be finite and within ±${COMPOSITION_LIMITS.maxKeyFrame} frames`,
      { path: path.layer, frame },
    );
  return frame;
}

/** Copy the values expression reads may observe; constraints mutate the live state. */
function sealStage(
  state: EvaluatedLayer,
  budget: ShapeGeometryBudget,
): EvaluatedLayer {
  return {
    ...state,
    transform: {
      ...state.transform,
      anchor: [...state.transform.anchor] as typeof state.transform.anchor,
      position: [
        ...state.transform.position,
      ] as typeof state.transform.position,
      scale: [...state.transform.scale] as typeof state.transform.scale,
      ...(state.transform.orientation
        ? {
            orientation: [...state.transform.orientation] as [
              number,
              number,
              number,
            ],
          }
        : {}),
    },
    constraintReference: [
      ...state.constraintReference,
    ] as typeof state.constraintReference,
    ...(state.camera
      ? {
          camera: {
            ...state.camera,
            viewOffset: [...state.camera.viewOffset] as [number, number],
            pointOfInterest: [...state.camera.pointOfInterest] as [
              number,
              number,
              number,
            ],
          },
        }
      : {}),
    ...(state.color ? { color: [...state.color] as typeof state.color } : {}),
    ...(state.light ? { light: { ...state.light } } : {}),
    ...(state.imagePlane
      ? {
          imagePlane: {
            ...state.imagePlane,
            offset: [...state.imagePlane.offset] as [number, number],
          },
        }
      : {}),
    ...(state.depthMotion
      ? {
          depthMotion: {
            ...state.depthMotion,
            offset: [...state.depthMotion.offset] as [number, number],
          },
        }
      : {}),
    ...(state.contents
      ? { contents: cloneShapes(state.contents, budget) }
      : {}),
  };
}

/** Auto-orient reads the layer's own position path through `heading()`. */
const AUTO_ORIENT_POSITION: PropertyPathSegment[] = [
  { name: "transform" },
  { name: "position" },
];
function session(
  comp: Composition,
  time: number,
  options: EvaluationOptions,
  audioClock = false,
  audioSample?: number,
) {
  if (
    [time, ...Object.values(options.scopeTimes ?? {})].some(
      (value) =>
        !Number.isFinite(value) ||
        Math.abs(value) > COMPOSITION_LIMITS.maxKeyFrame,
    )
  )
    passageError(
      "comp-evaluation-time",
      `Evaluation time must be finite and within ±${COMPOSITION_LIMITS.maxKeyFrame} frames`,
      { path: "time" },
    );
  return new Evaluation(
    compileComposition(comp),
    time,
    options,
    undefined,
    audioClock,
    audioSample,
  );
}

/** Continuous 48 kHz sample evaluation; picture scope clamping remains unchanged. */
export function evaluateCompositionAudio(
  comp: Composition,
  sample: number,
  options: EvaluationOptions = {},
): EvaluatedCompositionAudio[] {
  if (options.scopeTimes !== undefined)
    passageError(
      "comp-media-time",
      "Audio output cannot override scope clocks",
      { path: "scopeTimes" },
    );
  if (!Number.isSafeInteger(sample) || sample < 0)
    passageError(
      "comp-media-time",
      "Audio output sample must be a nonnegative safe integer",
      { path: "sample" },
    );
  return session(
    comp,
    (sample * comp.fps) / 48000,
    options,
    true,
    sample,
  ).audio();
}

/**
 * A property's expression-stage value (keys, motion craft and expressions, before
 * constraints) and its layer time. This is what expression reads observe and what
 * `comp bake` writes as keys.
 */
export function evaluateStageProperty(
  comp: Composition,
  path: string,
  time: number,
  options: EvaluationOptions = {},
): StageSample {
  return evaluateStageProperties(comp, [path], time, options)[0]!;
}

/** Several expression-stage values at one time, sharing one evaluation session. */
export function evaluateStageProperties(
  comp: Composition,
  paths: readonly string[],
  time: number,
  options: EvaluationOptions = {},
): StageSample[] {
  const evaluation = session(comp, time, options);
  return paths.map((path) =>
    structuredClone(
      evaluation.stageProperty(resolvedPath(evaluation.compiled, path)),
    ),
  );
}

/** Evaluate immutable, validated composition data at an integer or fractional frame. */
export function evaluateComp(
  comp: Composition,
  time: number,
  options: EvaluationOptions = {},
): EvaluatedLayerTree {
  return session(comp, time, options).tree();
}

export function evaluateProperty(
  comp: Composition,
  path: string,
  time: number,
  options: EvaluationOptions = {},
): PropertyValue {
  const evaluation = session(comp, time, options);
  return structuredClone(
    evaluation.property(resolvedPath(evaluation.compiled, path)),
  );
}
