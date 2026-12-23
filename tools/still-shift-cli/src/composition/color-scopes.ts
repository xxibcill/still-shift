/**
 * CG3 measurement commands: `comp scopes`, `comp probe` and `comp grade diff`;
 * CG6 `comp grade key` (matte views and the matte-stability metric); CGT T1
 * `comp product-color` (a product's colour per shot against a reference) and
 * T5 `comp matte-flicker` (the edge flicker a matted correction adds).
 * Reports are deterministic JSON; outputs (report, images, stills) are never
 * overwritten.
 */
import {
  diffColorGrade,
  GRADE_KEY_VIEWS,
  measureColorScopes,
  measureGradeKey,
  measureProductColor,
  probeCompositionFile,
  reviewMatteFlicker,
} from "@still-shift/animation-engine";
import { parseNamedArguments, requireArgument } from "../named-options.ts";
import { programError } from "./errors.ts";
import type { CompositionIo } from "./commands.ts";
import { backend, count, newOutput, writeNew } from "./color.ts";

export const json = (value: unknown) => JSON.stringify(value) + "\n";

function integers(text: string, option: string, length: number): number[] {
  const values = text.split(",").map((part) => Number(part.trim()));
  if (values.length !== length || !values.every(Number.isInteger))
    programError(
      "comp-program-option",
      `--${option} must be ${length} comma-separated integers`,
      option,
    );
  return values;
}
const regionOf = (values: Map<string, string>) => {
  const text = values.get("region");
  if (text === undefined) return undefined;
  const [x, y, width, height] = integers(text, "region", 4) as [
    number,
    number,
    number,
    number,
  ];
  return { x, y, width, height };
};
function frameRange(values: Map<string, string>) {
  const text = values.get("frame-range");
  if (text === undefined) return undefined;
  const match = /^(\d+):(\d+)$/.exec(text);
  if (!match)
    programError(
      "comp-program-option",
      "--frame-range must be start:end (end exclusive)",
      "frame-range",
    );
  return [Number(match![1]), Number(match![2])] as const;
}
/** `start:end,…` in frames, end exclusive; the worker checks the coverage. */
function shotRanges(text: string | undefined) {
  return text?.split(",").map((part) => {
    const match = /^(\d+):(\d+)$/.exec(part.trim());
    if (!match)
      programError(
        "comp-program-option",
        "--shots must be start:end,start:end (end exclusive)",
        "shots",
      );
    return [Number(match![1]), Number(match![2])] as const;
  });
}
export function flag(values: Map<string, string>, name: string) {
  const text = values.get(name);
  if (text === undefined) return undefined;
  if (text !== "true" && text !== "false")
    programError(
      "comp-program-option",
      `--${name} must be true or false`,
      name,
    );
  return text === "true";
}
/** An optional whole-number option; `rule` completes "--name must be …". */
export function wholeNumber(
  values: Map<string, string>,
  name: string,
  rule: string,
) {
  const text = values.get(name);
  if (text !== undefined && !/^\d+$/.test(text))
    programError("comp-program-option", `--${name} must be ${rule}`, name);
  return text === undefined ? undefined : Number(text);
}
export const wholeFrame = (values: Map<string, string>) =>
  wholeNumber(values, "frame", "a whole frame number");
/** An optional output path that must not exist yet. */
export const optionalOutput = (values: Map<string, string>, name: string) =>
  values.has(name) ? newOutput(values.get(name)!, name) : undefined;
export async function emit(
  io: CompositionIo,
  report: unknown,
  output: string | undefined,
) {
  if (output) {
    await writeNew(output, JSON.stringify(report, null, 2) + "\n", "output");
    io.stdout(json({ status: "measured", output }));
  } else io.stdout(JSON.stringify(report, null, 2) + "\n");
}

export async function runScopeCommand(
  args: string[],
  io: CompositionIo,
): Promise<number> {
  const command = args[0];
  if (command === "scopes") {
    const values = parseNamedArguments(args.slice(1), [
      "input",
      "frames",
      "frame-range",
      "region",
      "images",
      "output",
    ]);
    if (values.has("frames") && values.has("frame-range"))
      programError(
        "comp-program-option",
        "Give --frames or --frame-range, not both",
        "frames",
      );
    const output = await optionalOutput(values, "output");
    const images = await optionalOutput(values, "images");
    const report = await measureColorScopes(
      requireArgument(values, "input"),
      {
        frames: count(values, "frames", 100_000),
        range: frameRange(values),
        region: regionOf(values),
      },
      { imagesDirectory: images },
    );
    await emit(io, report, output);
    return 0;
  }
  if (command === "probe") {
    const values = parseNamedArguments(args.slice(1), [
      "input",
      "layer",
      "at",
      "radius",
      "region",
      "frame",
      "backend",
      "isolate",
      "for-key",
      "output",
    ]);
    const output = await optionalOutput(values, "output");
    const radius = wholeNumber(values, "radius", "a whole number of pixels");
    const frame = wholeFrame(values);
    const at = values.get("at");
    const report = await probeCompositionFile(
      requireArgument(values, "input"),
      {
        layer: requireArgument(values, "layer"),
        at:
          at === undefined
            ? undefined
            : (integers(at, "at", 2) as unknown as [number, number]),
        radius,
        region: regionOf(values),
        frame,
        backend: backend(values),
        isolate: flag(values, "isolate"),
        forKey: values.get("for-key"),
      },
    );
    await emit(io, report, output);
    return 0;
  }
  if (command === "product-color") {
    const values = parseNamedArguments(args.slice(1), [
      "input",
      "spec",
      "backend",
      "isolate",
      "output",
    ]);
    const output = await optionalOutput(values, "output");
    const report = await measureProductColor(
      requireArgument(values, "input"),
      requireArgument(values, "spec"),
      { backend: backend(values), isolate: flag(values, "isolate") },
    );
    await emit(io, report, output);
    return 0;
  }
  if (command === "matte-flicker") {
    const values = parseNamedArguments(args.slice(1), [
      "input",
      "output",
      "effect",
      "before",
      "matte",
      "shots",
      "backend",
    ]);
    if (values.has("effect") && values.has("before"))
      programError(
        "comp-program-option",
        "Give --effect or --before, not both",
        "before",
      );
    const report = await reviewMatteFlicker({
      input: requireArgument(values, "input"),
      output: requireArgument(values, "output"),
      effect: values.get("effect"),
      before: values.get("before"),
      matte: values.get("matte"),
      shots: shotRanges(values.get("shots")),
      backend: backend(values),
      progress: (message) =>
        io.stderr(JSON.stringify({ status: "progress", message }) + "\n"),
    });
    await emit(io, report, undefined);
    return 0;
  }
  if (command === "grade" && args[1] === "diff") {
    const values = parseNamedArguments(args.slice(2), [
      "before",
      "after",
      "frames",
      "still",
      "sheet",
      "output",
    ]);
    const output = await optionalOutput(values, "output");
    const still = await optionalOutput(values, "still");
    const sheet = await optionalOutput(values, "sheet");
    const report = await diffColorGrade(
      requireArgument(values, "before"),
      requireArgument(values, "after"),
      { frames: count(values, "frames", 100_000), still, sheet },
    );
    await emit(io, report, output);
    return 0;
  }
  if (command === "grade" && args[1] === "key") {
    const values = parseNamedArguments(args.slice(2), [
      "input",
      "layer",
      "effect",
      "frame",
      "frame-range",
      "backend",
      "isolate",
      "view",
      "still",
      "output",
    ]);
    if (values.has("frame") && values.has("frame-range"))
      programError(
        "comp-program-option",
        "Give --frame or --frame-range, not both",
        "frame",
      );
    const view = values.get("view");
    if (view !== undefined && !Object.hasOwn(GRADE_KEY_VIEWS, view))
      programError(
        "comp-program-option",
        "--view must be key, highlight or contrast",
        "view",
      );
    if ((view === undefined) !== !values.has("still"))
      programError(
        "comp-program-option",
        "--view and --still go together",
        view === undefined ? "view" : "still",
      );
    const output = await optionalOutput(values, "output");
    const still = await optionalOutput(values, "still");
    const frame = wholeFrame(values);
    const report = await measureGradeKey(requireArgument(values, "input"), {
      layer: requireArgument(values, "layer"),
      effect: requireArgument(values, "effect"),
      range: frame === undefined ? frameRange(values) : [frame, frame + 1],
      backend: backend(values),
      isolate: flag(values, "isolate"),
      view: view as keyof typeof GRADE_KEY_VIEWS | undefined,
      still,
    });
    await emit(io, report, output);
    return 0;
  }
  programError(
    "comp-program-command",
    `Unknown composition command ${[command, args[1]].filter(Boolean).join(" ")}`,
    "command",
  );
}
