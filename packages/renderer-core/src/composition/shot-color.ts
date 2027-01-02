/**
 * CG10a: skin and shot colour rules over measured shots (engine plan, CG10a).
 * Pure: the lint runner renders and measures the shots
 * (`composition-shot-color.ts` in the animation engine) and passes the
 * numbers in as `shotColorEvidence`.
 *
 * - `skin-target`: a*b* distance from a shot's skin to the declared target.
 * - `skin-shot-mismatch`: a*b* distance between two neighbouring shots' skin.
 * - `tone-shot-mismatch`: change of median luma, neutral ratios or mean
 *   saturation between two neighbouring shots; one finding per measure.
 *
 * Lightness is reported beside the skin distances and never judged (T4 keeps
 * each shot's own lighting). Each value is also given before the grade, so a
 * finding says whether the clips or the grade caused it. What could not be
 * measured is listed in `limitations`; it never has a "within" status.
 */
import type { Composition } from "@still-shift/scene-contract";
import {
  lintSeverity,
  type MotionLintDiagnostic,
  type ResolvedCompositionQualityPolicy,
} from "./quality-policy.ts";
import type {
  CompositionShotColor,
  ShotColorCode,
  ShotColorLab,
  ShotColorShotEvidence,
  ShotColorTone,
} from "./shot-color-policy.ts";

export const SHOT_COLOR_VERSION = "still-shift-shot-color-lint-1";
/** Skin-core pixels a shot needs over its samples (T4's floor). */
export const SHOT_COLOR_MINIMUM_SKIN_PIXELS = 2000;
/** Effects that change colour only, as T1 defines a grade. */
const COLOUR_EFFECT = /^(grade|color)\./;

/**
 * `no-tolerance`: measured, but the policy declares no bound for it.
 * `waived`: measured and not judged. `unmeasured`: see `limitations`.
 */
export type ShotColorStatus =
  | "within"
  | "exceeded"
  | "no-tolerance"
  | "waived"
  | "unmeasured";
export type ShotColorDistance = {
  /** a*b* distance (Δab). */
  distance: number;
  /** L* difference; reported, never judged. */
  deltaL: number;
};
export type ShotColorDimension = "luma" | "neutral" | "saturation";
export type ShotColorToneChange = {
  /** Later minus earlier median luma. */
  luma: number;
  /** Largest relative change of R/G and B/G; null when either is unmeasured. */
  neutral: number | null;
  /** Later over earlier mean saturation. */
  saturation: number;
};
type Shot = {
  id: string;
  start: number;
  end: number;
  layer: string;
  evidence: ShotColorShotEvidence | undefined;
};

const round = (value: number) => Math.round(value * 1e4) / 1e4;
const roundAll = <T extends readonly number[]>(values: T) =>
  values.map(round) as unknown as T;

function labDistance(from: ShotColorLab, to: ShotColorLab): ShotColorDistance {
  return {
    distance: round(Math.hypot(to[1] - from[1], to[2] - from[2])),
    deltaL: round(to[0] - from[0]),
  };
}
function toneChange(
  from: ShotColorTone,
  to: ShotColorTone,
): ShotColorToneChange {
  // A gray shot next to a coloured one is a real change, not "no change".
  const floor = 1e-4;
  return {
    luma: round(to.luma - from.luma),
    neutral:
      from.neutral && to.neutral
        ? round(
            Math.max(
              Math.abs(to.neutral[0] / from.neutral[0] - 1),
              Math.abs(to.neutral[1] / from.neutral[1] - 1),
            ),
          )
        : null,
    saturation: round(
      Math.max(to.saturation, floor) / Math.max(from.saturation, floor),
    ),
  };
}

/**
 * Pairs to compare: every two neighbours, and where a shot is waived also the
 * nearest unwaived shots on either side of it. Pairs with a waived shot are
 * reported, not judged.
 */
function comparedPairs(shots: readonly Shot[], waived: ReadonlySet<string>) {
  const order = new Map(shots.map((shot, index) => [shot.id, index]));
  const neighbours = (list: readonly Shot[]) =>
    list.slice(1).map((to, index) => ({ from: list[index]!, to }));
  const judged = neighbours(shots.filter((shot) => !waived.has(shot.id)));
  return [
    ...judged.map((pair) => ({ ...pair, waived: false })),
    ...neighbours(shots)
      .filter(({ from, to }) => waived.has(from.id) || waived.has(to.id))
      .map((pair) => ({ ...pair, waived: true })),
  ].sort(
    (a, b) =>
      order.get(a.from.id)! - order.get(b.from.id)! ||
      order.get(a.to.id)! - order.get(b.to.id)!,
  );
}

const quoted = (ids: readonly string[]) =>
  ids.map((id) => `"${id}"`).join(", ");

export function analyzeShotColor(
  comp: Composition,
  policy: ResolvedCompositionQualityPolicy & {
    shotColor: CompositionShotColor;
  },
) {
  const settings = policy.shotColor;
  const tolerance = settings.tolerance ?? {};
  const evidence = policy.shotColorEvidence;
  const diagnostics: MotionLintDiagnostic[] = [];
  const limitations: string[] = [];
  const shots: Shot[] = policy.shots
    .filter((shot) => Object.hasOwn(settings.footage, shot.id))
    .map((shot) => ({
      ...shot,
      layer: settings.footage[shot.id]!,
      evidence: evidence?.shots[shot.id],
    }));
  const waivedFor = (code: ShotColorCode) =>
    new Set(
      (settings.waivers ?? []).flatMap((waiver) =>
        waiver.rules.includes(code) ? [waiver.shot] : [],
      ),
    );
  const measured = shots.some((shot) => shot.evidence);
  if (!measured)
    limitations.push(
      evidence?.unmeasured
        ? `Skin and shot colour were not measured: ${evidence.unmeasured}`
        : "Skin and shot colour were not measured: they need rendered pixels (`--pixels true`).",
    );
  else
    limitations.push(...measurementLimitations(comp, shots, settings, policy));

  const push = (
    code: ShotColorCode,
    at: { shots: Shot[]; frames: [number, number] },
    value: number,
    message: string,
    details: Omit<
      NonNullable<MotionLintDiagnostic["shotColor"]>,
      "shots" | "cause"
    >,
    /** Before the grade; null when that was not measured. */
    footageExceeds: boolean | null,
  ) => {
    const last = at.shots.at(-1)!;
    diagnostics.push({
      code,
      severity: lintSeverity(code, policy),
      nodes: [...new Set(at.shots.map((shot) => shot.layer))],
      node: last.layer,
      path: `layers.${comp.layers.findIndex((layer) => layer.id === last.layer)}`,
      frames: at.frames,
      measured: value,
      message:
        message +
        (footageExceeds === null
          ? ""
          : footageExceeds
            ? " The clips already exceed it before the grade."
            : " The grade causes it: before the grade it is within tolerance.") +
        ` \`comp auto-color --per-shot true\` can match shots (${code === "tone-shot-mismatch" ? "`--match-frame`" : "`--skin-reference`"}).`,
      shot: last.id,
      shotColor: {
        shots: at.shots.map((shot) => shot.id),
        ...details,
        ...(footageExceeds === null
          ? {}
          : { cause: footageExceeds ? "footage" : "grade" }),
      },
    });
  };

  // --- Skin ---------------------------------------------------------------------------
  const withSkin = shots.filter((shot) => usableSkin(shot));
  const targetWaived = waivedFor("skin-target");
  const target = settings.skin?.target;
  const statusOf = (
    waived: boolean,
    bound: number | undefined,
    value: number,
  ): ShotColorStatus =>
    waived
      ? "waived"
      : bound === undefined
        ? "no-tolerance"
        : value > bound
          ? "exceeded"
          : "within";
  const targetOf = (shot: Shot) => {
    if (!target) return undefined;
    const waived = targetWaived.has(shot.id);
    if (!usableSkin(shot))
      return { status: "unmeasured" as ShotColorStatus, waived };
    const after = labDistance(target, shot.evidence!.graded.skin!);
    const before = labDistance(target, shot.evidence!.source.skin!);
    const bound = tolerance.skinTarget;
    const status = statusOf(waived, bound, after.distance);
    if (status === "exceeded")
      push(
        "skin-target",
        { shots: [shot], frames: [shot.start, shot.end - 1] },
        after.distance,
        `Skin in shot "${shot.id}" is ${after.distance.toFixed(2)} Δab from the target (tolerance ${bound}; ${before.distance.toFixed(2)} before the grade; ΔL* ${after.deltaL.toFixed(1)}, not judged).`,
        { tolerance: bound!, before: before.distance, deltaL: after.deltaL },
        before.distance > bound!,
      );
    return { status, waived, ...after, before };
  };
  const shotReports = shots.map((shot) => {
    const skinTarget = targetOf(shot);
    const side = (of: "source" | "graded") => {
      const { skin, tone } = shot.evidence![of];
      return {
        ...(settings.skin
          ? { skin: usableSkin(shot) ? roundAll(skin!) : null }
          : {}),
        tone: tone && {
          luma: round(tone.luma),
          neutral: tone.neutral && roundAll(tone.neutral),
          saturation: round(tone.saturation),
        },
      };
    };
    return {
      id: shot.id,
      layer: shot.layer,
      frames: [shot.start, shot.end - 1] as [number, number],
      ...(shot.evidence
        ? {
            sampledFrames: shot.evidence.sampledFrames,
            ...(settings.skin ? { skinPixels: shot.evidence.skinPixels } : {}),
            before: side("source"),
            after: side("graded"),
          }
        : {}),
      ...(skinTarget ? { skinTarget } : {}),
    };
  });
  const cutFrames = (from: Shot, to: Shot): [number, number] => [
    from.end - 1,
    to.start,
  ];
  const skinCuts = comparedPairs(withSkin, waivedFor("skin-shot-mismatch")).map(
    ({ from, to, waived }) => {
      const after = labDistance(
        from.evidence!.graded.skin!,
        to.evidence!.graded.skin!,
      );
      const before = labDistance(
        from.evidence!.source.skin!,
        to.evidence!.source.skin!,
      );
      const bound = tolerance.skinCut;
      const status = statusOf(waived, bound, after.distance);
      if (status === "exceeded")
        push(
          "skin-shot-mismatch",
          { shots: [from, to], frames: cutFrames(from, to) },
          after.distance,
          `Skin differs by ${after.distance.toFixed(2)} Δab between shots "${from.id}" and "${to.id}" (tolerance ${bound}; ${before.distance.toFixed(2)} before the grade; ΔL* ${after.deltaL.toFixed(1)}, not judged).`,
          { tolerance: bound!, before: before.distance, deltaL: after.deltaL },
          before.distance > bound!,
        );
      return { from: from.id, to: to.id, status, ...after, before };
    },
  );

  // --- Tone ---------------------------------------------------------------------------
  const toneCuts = comparedPairs(
    shots.filter((shot) => usableTone(shot)),
    waivedFor("tone-shot-mismatch"),
  ).map(({ from, to, waived }) => {
    const after = toneChange(
      from.evidence!.graded.tone!,
      to.evidence!.graded.tone!,
    );
    const before = toneChange(
      from.evidence!.source.tone!,
      to.evidence!.source.tone!,
    );
    const dimension = <V extends number | null>(
      name: ShotColorDimension,
      change: V,
      changeBefore: number | null,
      exceeds: ((value: number) => boolean) | undefined,
      describe: (value: number) => string,
      bound: number | [number, number] | undefined,
    ) => {
      const status: ShotColorStatus =
        change === null
          ? "unmeasured"
          : waived
            ? "waived"
            : !exceeds
              ? "no-tolerance"
              : exceeds(change)
                ? "exceeded"
                : "within";
      if (status === "exceeded")
        push(
          "tone-shot-mismatch",
          { shots: [from, to], frames: cutFrames(from, to) },
          name === "luma" ? Math.abs(change!) : change!,
          `${describe(change!)} between shots "${from.id}" and "${to.id}" (tolerance ${Array.isArray(bound) ? bound.join("–") : bound}; ${changeBefore === null ? "not measured" : changeBefore} before the grade).`,
          { dimension: name, tolerance: bound!, before: changeBefore },
          changeBefore === null ? null : exceeds!(changeBefore),
        );
      return { status, change, before: changeBefore };
    };
    const { luma, neutral, saturation } = tolerance.tone ?? {};
    return {
      from: from.id,
      to: to.id,
      luma: dimension(
        "luma",
        after.luma,
        before.luma,
        luma === undefined ? undefined : (value) => Math.abs(value) > luma,
        (value) => `Median luma changes by ${value}`,
        luma,
      ),
      neutral: dimension(
        "neutral",
        after.neutral,
        before.neutral,
        neutral === undefined ? undefined : (value) => value > neutral,
        (value) => `Neutral balance changes by ${(value * 100).toFixed(1)} %`,
        neutral,
      ),
      saturation: dimension(
        "saturation",
        after.saturation,
        before.saturation,
        saturation === undefined
          ? undefined
          : (value) => value < saturation[0] || value > saturation[1],
        (value) => `Mean saturation changes by a factor of ${value}`,
        saturation,
      ),
    };
  });
  const unbalanced = toneCuts.filter(
    (cut) => cut.neutral.status === "unmeasured",
  );
  if (unbalanced.length)
    limitations.push(
      `Neutral balance was not compared at ${unbalanced.map((cut) => `"${cut.from}" → "${cut.to}"`).join(", ")}: under 5 % of a shot's pixels are near neutral.`,
    );

  const skipped = policy.shots
    .filter((shot) => !Object.hasOwn(settings.footage, shot.id))
    .map((shot) => shot.id);
  return {
    diagnostics,
    report: {
      version: SHOT_COLOR_VERSION as typeof SHOT_COLOR_VERSION,
      measured,
      ...(settings.skin ? { skin: settings.skin } : {}),
      tolerance,
      shots: shotReports,
      ...(skipped.length ? { skippedShots: skipped } : {}),
      ...(settings.skin ? { skinCuts } : {}),
      toneCuts,
      waivers: settings.waivers ?? [],
      limitations,
    },
  };
}
export type ShotColorReport = ReturnType<typeof analyzeShotColor>["report"];

const usableSkin = (shot: Shot) =>
  Boolean(
    shot.evidence?.source.skin &&
      shot.evidence.graded.skin &&
      shot.evidence.skinPixels >= SHOT_COLOR_MINIMUM_SKIN_PIXELS,
  );
const usableTone = (shot: Shot) =>
  Boolean(shot.evidence?.source.tone && shot.evidence.graded.tone);

type Layer = Composition["layers"][number];

/**
 * The layers whose effects are the measured grade of root layer `id`: the
 * layer, its parents and, for a group or precomp, everything inside it.
 */
export function shotColorGradeLayers(
  comp: Composition,
  id: string,
): ReadonlySet<Layer> {
  const byId = new Map(comp.layers.map((layer) => [layer.id, layer]));
  const parents = (layer: Layer) => {
    const chain: Layer[] = [];
    for (
      let at = byId.get(layer.parent ?? "");
      at;
      at = byId.get(at.parent ?? "")
    )
      chain.push(at);
    return chain;
  };
  const footage = byId.get(id)!;
  const graded = new Set<Layer>(parents(footage));
  const add = (layer: Layer) => {
    if (graded.has(layer)) return;
    graded.add(layer);
    if (layer.type === "precomp")
      comp.precomps
        ?.find((precomp) => precomp.id === layer.comp)
        ?.layers.forEach(add);
  };
  add(footage);
  if (footage.type === "group")
    comp.layers
      .filter((layer) => parents(layer).includes(footage))
      .forEach(add);
  return graded;
}

/** What the measurement missed or could not separate, in plain words. */
function measurementLimitations(
  comp: Composition,
  shots: readonly Shot[],
  settings: CompositionShotColor,
  policy: ResolvedCompositionQualityPolicy,
) {
  const out: string[] = [];
  const layers = new Map(comp.layers.map((layer) => [layer.id, layer]));
  const missing = shots.filter((shot) => !usableTone(shot));
  if (missing.length)
    out.push(
      `The footage draws nothing on the sampled frames of ${quoted(missing.map((shot) => shot.id))}; neither tone nor skin was measured there.`,
    );
  for (const shot of shots) {
    if (!shot.evidence || !usableTone(shot)) continue;
    const { coveredFrames, sampledFrames, coveredPixels } = shot.evidence;
    if (coveredFrames < sampledFrames.length)
      out.push(
        `The footage of "${shot.id}" draws on only ${coveredFrames} of ${sampledFrames.length} sampled frames.`,
      );
    if (coveredPixels[0] !== coveredPixels[1])
      out.push(
        `The effects on "${shot.layer}" change which pixels it covers in "${shot.id}", so before and after are not the same pixels.`,
      );
  }
  if (settings.skin) {
    const few = shots.filter((shot) => usableTone(shot) && !usableSkin(shot));
    if (few.length)
      out.push(
        `Skin was not measured in ${quoted(few.map((shot) => shot.id))}: fewer than ${SHOT_COLOR_MINIMUM_SKIN_PIXELS} skin-core pixels over the samples (${few.map((shot) => shot.evidence!.skinPixels).join(", ")}). Skin is compared between the nearest shots that have it.`,
      );
    const matte = layers.get(settings.skin.matte)!;
    const displaced = [...new Set(shots.map((shot) => shot.layer))].filter(
      (id) => placement(layers.get(id)!) !== placement(matte),
    );
    if (displaced.length)
      out.push(
        `Skin matte "${matte.id}" is not placed like ${quoted(displaced)} (transform, size, fit or parent differ), so it may not lie on the same picture.`,
      );
    const timed = (timing: ShotColorShotEvidence["matteTiming"]) =>
      shots
        .filter((shot) => shot.evidence?.matteTiming === timing)
        .map((shot) => shot.id);
    const late = timed("differs"),
      unpaired = timed("unknown");
    if (late.length)
      out.push(
        `Skin matte "${matte.id}" shows other source frames than the footage in ${quoted(late)}, so skin may be measured in the wrong place.`,
      );
    if (unpaired.length)
      out.push(
        `The timing of skin matte "${matte.id}" was not checked in ${quoted(unpaired)}: its source and the footage's do not pair up frame by frame.`,
      );
  }
  const moving = [...new Set(shots.map((shot) => shot.layer))].flatMap((id) => {
    const effects = [...shotColorGradeLayers(comp, id)]
      .flatMap((layer) => layer.effects ?? [])
      .filter(
        (effect) =>
          effect.enabled !== false && !COLOUR_EFFECT.test(effect.effect),
      );
    return effects.length
      ? [`"${id}" (${effects.map((effect) => effect.effect).join(", ")})`]
      : [];
  });
  if (moving.length)
    out.push(
      `Effects that are not colour effects are part of the measured grade on ${moving.join(", ")}; if they move or mix pixels, before and after are not the same part of the picture.`,
    );
  const above = gradesAbove(comp, shots, policy);
  if (above.length)
    out.push(
      `The footage is measured alone, so adjustment layers above it are not included: ${above.map(({ id, shots }) => `"${id}" over ${quoted(shots)}`).join("; ")}.`,
    );
  return out;
}

function placement(layer: Layer) {
  const transform = { ...layer.transform };
  delete transform.opacity;
  return JSON.stringify([
    transform,
    "size" in layer ? layer.size : null,
    "fit" in layer ? layer.fit : null,
    layer.parent ?? null,
  ]);
}

/** Visible adjustment layers drawn after a shot's footage while it shows. */
function gradesAbove(
  comp: Composition,
  shots: readonly Shot[],
  policy: ResolvedCompositionQualityPolicy,
) {
  const layers = new Map(comp.layers.map((layer) => [layer.id, layer]));
  const ancestry = (layer: Layer) => {
    const chain = [layer];
    for (let at = layer.parent; at; at = layers.get(at)?.parent) {
      const parent = layers.get(at);
      if (!parent) break;
      chain.push(parent);
    }
    return chain;
  };
  // Children draw where their outermost group sits, so order by that first.
  const order = (layer: Layer) =>
    [
      ancestry(layer)
        .filter((at) => at === layer || at.type === "group")
        .at(-1)!,
      layer,
    ].map((at) => comp.layers.indexOf(at)) as [number, number];
  const above = (a: Layer, b: Layer) => {
    const [aRoot, aSelf] = order(a),
      [bRoot, bSelf] = order(b);
    return aRoot === bRoot ? aSelf > bSelf : aRoot > bRoot;
  };
  return comp.layers.flatMap((layer) => {
    if (
      layer.type !== "adjustment" ||
      ancestry(layer).some((at) => at.enabled === false) ||
      layer.transform?.opacity === 0 ||
      (!(layer.effects ?? []).some((effect) => effect.enabled !== false) &&
        (layer.blendMode ?? "normal") === "normal")
    )
      return [];
    const start = layer.inPoint ?? 0,
      end = layer.outPoint ?? comp.frameCount;
    const covered = shots.filter(
      (shot) =>
        start < shot.end &&
        end > shot.start &&
        above(layer, layers.get(policy.shotColor!.footage[shot.id]!)!),
    );
    return covered.length
      ? [{ id: layer.id, shots: covered.map((shot) => shot.id) }]
      : [];
  });
}
