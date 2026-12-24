import {
  applyMidtoneDetail,
  DETAIL_UNCOVERED,
  midtoneDetailBase,
  type MatteKernel,
  type MidtoneDetail,
  type Rgb,
} from "@still-shift/color-science";
import type { SpatialGradeEffectId } from "@still-shift/scene-contract";
import {
  FINESSE_HEADER,
  matteKernel,
  type FinesseContext,
} from "./float-grade-keys.ts";

/**
 * CG13a `grade.midtone-detail` in the float grade stage: its op (which has no
 * per-color `apply`, so a pointwise consumer cannot take it by mistake), its
 * float64 evaluation over a frame (Canvas, the reference) and its GPU passes.
 * Design: docs/color-grading-engine-plan.md, CG13a.
 */
export type SpatialGradeOp = {
  readonly id: SpatialGradeEffectId;
  readonly spatial: {
    readonly settings: MidtoneDetail;
    readonly kernel: MatteKernel;
  };
  /** CGT T3: only `grade.chroma` has one. */
  readonly gamutView?: undefined;
  /** The fused shader's part, given the samplers of the base's two planes. */
  glsl(
    uniform: (name: string) => string,
    planes: DetailTextures,
  ): {
    declare: string;
    call: string;
    uniforms: Record<string, number | number[]>;
  };
};
/** Where an op's base planes sit among the run shader's samplers. */
export type DetailTextures = {
  readonly slope: number;
  readonly intercept: number;
};

/**
 * Full-size frames a run with a detail op may own. A run holds its input copy,
 * a copy of each key's window and matte, each key's refined matte and two
 * planes per detail op, plus two frames while it works. Eight fit one op under
 * a key that uses all three, or two ops under a refined key (seven each), and
 * leave one for curve tables and LUTs.
 */
export const DETAIL_RUN_SCRATCH_FRAMES = 8;

/** The op for sampled settings, or null when they change nothing. */
export function midtoneDetailOp(
  settings: MidtoneDetail,
): SpatialGradeOp | null {
  if (settings.amount === 0) return null;
  return {
    id: "grade.midtone-detail",
    spatial: { settings, kernel: matteKernel(settings.size) },
    glsl: (u, { slope, intercept }) => {
      const plane = (i: number) =>
        `gBits(texelFetch(input${i},ivec2(gl_FragCoord.xy),0))`;
      return {
        declare: `uniform sampler2D input${slope};uniform sampler2D input${intercept};uniform vec3 ${u("Detail")};`,
        call: `v=gDetail(v,${plane(slope)},${plane(intercept)},${u("Detail")});`,
        uniforms: {
          [u("Detail")]: [
            settings.amount,
            settings.shadowEnd,
            settings.highlightStart,
          ],
        },
      };
    },
  };
}

/** The op over a whole frame of straight values (3 floats per pixel). */
export function applyDetailFrame(
  { spatial: { settings, kernel } }: SpatialGradeOp,
  value: Float64Array,
  alpha: ArrayLike<number>,
  width: number,
  height: number,
): Float64Array {
  const base = midtoneDetailBase(value, alpha, width, height, settings, kernel);
  const out = new Float64Array(value);
  for (let i = 0; i < width * height; i++) {
    if (!alpha[i]) continue;
    const v: Rgb = [value[i * 3]!, value[i * 3 + 1]!, value[i * 3 + 2]!];
    out.set(
      applyMidtoneDetail(v, base.slope[i]!, base.intercept[i]!, settings),
      i * 3,
    );
  }
  return out;
}

// --- GLSL ---------------------------------------------------------------------------

/** `applyMidtoneDetail` for the fused shader. */
export const DETAIL_GLSL = `
vec3 gDetail(vec3 v,float slope,float intercept,vec3 k){
  float y=clamp(dot(v,LUMA),0.0,1.0);
  float base=slope*y+intercept;
  float w=gSmooth(0.0,k.y,base)*(1.0-gSmooth(k.z,1.0,base));
  return gLimit3(v+k.x*w*(y-base));
}`;

/** GLSL text of DETAIL_UNCOVERED (a transparent pixel's plane value). */
export const UNCOVERED_GLSL = "1.0e30";
if (Number(UNCOVERED_GLSL) !== DETAIL_UNCOVERED)
  throw Error("The shader's uncovered value differs from the reference's");

const HEADER = `${FINESSE_HEADER}
const float UNCOVERED=${UNCOVERED_GLSL};
bool dCovered(float v){return v<UNCOVERED*0.5;}
float dAt(sampler2D t,ivec2 p){return kBits(texelFetch(t,p,0));}`;

/** How each blur reads its first plane (`source`), and what else it needs. */
const SAMPLES = {
  plane: "return dAt(source,p);",
  square: "float y=dAt(source,p);return dCovered(y)?y*y:UNCOVERED;",
  /** `source` is the slope, `backdrop` the mean: m·(1 − a). */
  intercept:
    "float a=dAt(source,p);return dCovered(a)?dAt(backdrop,p)*(1.0-a):UNCOVERED;",
} as const;
/**
 * One blur axis. The weights are constants of the shader: they change only
 * at whole box widths (at most 60 kernels over the `size` range), and a tap
 * then costs one texture read.
 */
const blurShader = (
  sample: keyof typeof SAMPLES,
  weights: readonly number[],
) => `${HEADER}
uniform vec4 dBlur;
const float W[${weights.length}]=float[${weights.length}](${weights.map((w) => w.toFixed(1)).join(",")});
float dSample(ivec2 p){${SAMPLES[sample]}}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy),step_=dBlur.x>0.5?ivec2(0,1):ivec2(1,0);
  ivec2 last=textureSize(source,0)-1;
  float sum=0.0,total=0.0;
  for(int i=0;i<${weights.length};i++){
    float v=dSample(clamp(p+step_*(i-${(weights.length - 1) / 2}),ivec2(0),last));
    if(!dCovered(v))continue;
    sum+=W[i]*v;total+=W[i];
  }
  pixel=kPack(total>0.0?sum/total:UNCOVERED);
}`;
/** `source` the mean, `backdrop` the mean square, `coverage` the frame. */
const SLOPE = `${HEADER}
uniform vec4 dEdge;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  if(texelFetch(coverage,p,0).a<=0.0){pixel=kPack(UNCOVERED);return;}
  float m=dAt(source,p),variance=max(0.0,dAt(backdrop,p)-m*m);
  pixel=kPack(variance/(variance+dEdge.x*dEdge.x));
}`;

/**
 * The base's two planes on the GPU from `luma` (float bits, uncovered where
 * transparent), which it releases. `frame` supplies coverage. At most three
 * full-size surfaces are alive at once, including `luma`; the order below
 * keeps it so. With the stage's input copy that is the whole scratch budget
 * of a lone effect at 4K, so a run states `DETAIL_RUN_SCRATCH_FRAMES`.
 */
export function detailPlanesGpu<S extends { width: number; height: number }>(
  context: FinesseContext<S>,
  luma: S,
  frame: S,
  { spatial: { settings, kernel } }: SpatialGradeOp,
): { slope: S; intercept: S } {
  const { weights } = kernel;
  const draw = (
    fragment: string,
    inputs: S[],
    uniforms: Record<string, number[]>,
  ) => {
    const out = context.createSurface(frame.width, frame.height);
    context.pass(fragment, out, inputs, uniforms);
    return out;
  };
  /** Both axes; `spent` are released once the first axis has read them. */
  const blur = (sample: keyof typeof SAMPLES, inputs: S[], spent: S[]) => {
    const row = draw(blurShader(sample, weights), inputs, {
      dBlur: [0, 0, 0, 0],
    });
    for (const surface of spent) context.releaseSurface(surface);
    const out = draw(blurShader("plane", weights), [row], {
      dBlur: [1, 0, 0, 0],
    });
    context.releaseSurface(row);
    return out;
  };
  const mean = blur("plane", [luma], []);
  const square = blur("square", [luma], [luma]);
  const slope = draw(SLOPE, [mean, square, frame], {
    dEdge: [settings.edge, 0, 0, 0],
  });
  context.releaseSurface(square);
  const intercept = blur("intercept", [slope, mean], [mean]);
  return { slope: blur("plane", [slope], [slope]), intercept };
}
