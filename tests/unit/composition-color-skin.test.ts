/**
 * CGT T4 skin matching: the matte core, the feather, the core Lab mean, the
 * matte-aware exact prediction and the per-shot skin solver.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { encodeColorPng } from "../../packages/animation-engine/src/composition-color-png.ts";
import { applyGradeRun } from "../../packages/animation-engine/src/composition-color-engine.ts";
import { applyColorEffects } from "../../packages/animation-engine/src/composition-color-solve.ts";
import {
  deltaAb,
  featherMatte,
  iccProfileIsSrgb,
  loadSkinReference,
  meanCoreLab,
  skinCore,
  skinMatchKey,
  solveSkinShot,
  stillIccProfile,
  SKIN_MATCH_KEY_ID,
  SKIN_MATCH_LIMITS,
  type SkinReference,
} from "../../packages/animation-engine/src/composition-color-skin.ts";

const W = 96,
  H = 96;
/** A frame filled with `rgb`, a square of `skin` from `at` of side `side`. */
function frame(
  rgb: number[],
  skin: number[],
  at = 12,
  side = 72,
): { rgba: Uint8Array; matte: Uint8Array } {
  const rgba = new Uint8Array(W * H * 4);
  const matte = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const inside = x >= at && x < at + side && y >= at && y < at + side;
      rgba.set([...(inside ? skin : rgb), 255], i * 4);
      matte[i] = inside ? 255 : 0;
    }
  return { rgba, matte };
}
const reference = (lab: [number, number, number]): SkinReference => ({
  sha256: "sha256:" + "0".repeat(64),
  maskSha256: "sha256:" + "0".repeat(64),
  width: W,
  height: H,
  corePixels: 5000,
  lab,
});

describe("skin core and feather", () => {
  it("erodes the matte by the core radius as a square", () => {
    const { matte } = frame([0, 0, 0], [0, 0, 0], 20, 30);
    const core = skinCore(matte, W, H, 10);
    expect(core.reduce((a, b) => a + b, 0)).toBe(10 * 10);
    expect(core[30 * W + 30]).toBe(1);
    expect(core[29 * W + 30]).toBe(0);
    expect(core[30 * W + 40]).toBe(0);
  });

  it("feathers edges and keeps flat regions", () => {
    const { matte } = frame([0, 0, 0], [0, 0, 0]);
    const soft = featherMatte(matte, W, H, 3);
    expect(soft[48 * W + 48]).toBe(255);
    expect(soft[2 * W + 2]).toBe(0);
    // The edge is at x = 12: monotone across it, flat 10 px either side.
    const row = Array.from({ length: 21 }, (_, k) => soft[48 * W + 2 + k]!);
    for (let k = 1; k < row.length; k++)
      expect(row[k]!).toBeGreaterThanOrEqual(row[k - 1]!);
    expect(row[0]).toBeLessThan(8);
    expect(row[row.length - 1]).toBeGreaterThan(247);
    expect(row[10]).toBeGreaterThan(64);
    expect(row[10]).toBeLessThan(192);
  });
});

describe("matte-aware prediction", () => {
  it("applies the scoped grade where the matte is 255 and holds it where 0", () => {
    const { rgba, matte } = frame([90, 120, 160], [200, 150, 130]);
    for (let i = 0; i < W * 10; i++) matte[i] = 128; // a half-strength band
    const cdl = {
      id: "s",
      effect: "grade.cdl" as const,
      params: { slopeR: 0.9, slopeG: 1.1, slopeB: 1 },
    };
    const keyed = new Uint8Array(rgba);
    applyGradeRun(
      [skinMatchKey(), cdl],
      keyed,
      new Map([[SKIN_MATCH_KEY_ID, matte]]),
    );
    const plain = new Uint8Array(rgba);
    applyGradeRun([cdl], plain);
    for (let i = 0; i < W * H; i++) {
      const pixel = (a: Uint8Array) => [...a.subarray(i * 4, i * 4 + 3)];
      if (matte[i] === 255) expect(pixel(keyed)).toEqual(pixel(plain));
      else if (matte[i] === 0) expect(pixel(keyed)).toEqual(pixel(rgba));
    }
    // The 128 band mixes halfway (within one code of the mean).
    const mid = (a: Uint8Array) => a[2 * 4]!;
    expect(Math.abs(mid(keyed) - (mid(rgba) + mid(plain)) / 2)).toBeLessThan(1);
  });

  it("refuses a matte key that reads its matte's alpha", () => {
    const { rgba, matte } = frame([90, 120, 160], [200, 150, 130]);
    const alphaKey = { ...skinMatchKey(), params: { matteMode: 0 } };
    const cdl = {
      id: "s",
      effect: "grade.cdl" as const,
      params: { slopeR: 0.9 },
    };
    expect(() =>
      applyGradeRun(
        [alphaKey, cdl],
        rgba,
        new Map([[SKIN_MATCH_KEY_ID, matte]]),
      ),
    ).toThrow(/reads its matte's alpha/);
  });

  it("refuses a matte key whose plane it was not given", () => {
    const { rgba } = frame([90, 120, 160], [200, 150, 130]);
    const cdl = {
      id: "s",
      effect: "grade.cdl" as const,
      params: { slopeR: 0.9 },
    };
    expect(() => applyGradeRun([skinMatchKey(), cdl], rgba)).toThrow(
      /reads a matte the prediction was not given/,
    );
  });
});

describe("skin shot solver", () => {
  const room = [150, 160, 170],
    pink = [214, 160, 150];
  const shot = (skin: number[]) => {
    const { rgba, matte } = frame(room, skin);
    return {
      frames: [{ ordinal: 0, width: W, height: H, rgba }],
      mattes: new Map([[0, matte]]),
    };
  };
  const measured = (rgba: Uint8Array, matte: Uint8Array) =>
    meanCoreLab([{ rgba, core: skinCore(matte, W, H) }]).lab;

  it("moves skin a*b* to the reference and keeps L*", () => {
    const { frames, mattes } = shot(pink);
    const before = measured(frames[0]!.rgba, mattes.get(0)!);
    const target: [number, number, number] = [
      before[0] + 5, // L* is not matched
      before[1] - 3,
      before[2] + 1,
    ];
    const { effects, detail } = solveSkinShot(
      frames,
      mattes,
      W,
      H,
      reference(target),
      1,
    );
    expect(detail.status).toBe("matched");
    // Every corrected shot is feathered (owner, 2026-12-11).
    expect(detail.feathered).toBe(true);
    const after = applyColorEffects(
      [skinMatchKey(), ...effects],
      frames[0]!.rgba,
      new Map([[SKIN_MATCH_KEY_ID, mattes.get(0)!]]),
    );
    const lab = measured(after, mattes.get(0)!);
    expect(deltaAb(lab, target)).toBeLessThan(0.5);
    expect(Math.abs(lab[0] - before[0])).toBeLessThan(0.5);
    // Outside the matte every pixel is byte-identical.
    const matte = mattes.get(0)!;
    for (let i = 0; i < W * H; i++)
      if (!matte[i])
        expect([...after.subarray(i * 4, i * 4 + 4)]).toEqual([
          ...frames[0]!.rgba.subarray(i * 4, i * 4 + 4),
        ]);
    // Feathered, pixels more than the blur's reach from the matte are too.
    const soft = featherMatte(matte, W, H);
    const feathered = applyColorEffects(
      [skinMatchKey(), ...effects],
      frames[0]!.rgba,
      new Map([[SKIN_MATCH_KEY_ID, soft]]),
    );
    let far = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const outside = Math.max(12 - x, x - 83, 12 - y, y - 83);
        if (outside <= 10) continue;
        far++;
        const i = y * W + x;
        expect(soft[i]).toBe(0);
        expect([...feathered.subarray(i * 4, i * 4 + 4)]).toEqual([
          ...frames[0]!.rgba.subarray(i * 4, i * 4 + 4),
        ]);
      }
    expect(far).toBeGreaterThan(0);
  });

  it("moves a far shot by the bound, feathered, and reports it outside", () => {
    const { frames, mattes } = shot(pink);
    const before = measured(frames[0]!.rgba, mattes.get(0)!);
    const target: [number, number, number] = [
      before[0],
      before[1] - 10,
      before[2],
    ];
    const { effects, detail } = solveSkinShot(
      frames,
      mattes,
      W,
      H,
      reference(target),
      1,
    );
    expect(detail.status).toBe("outside");
    expect(detail.correction).toBe(SKIN_MATCH_LIMITS.maxCorrection);
    expect(detail.feathered).toBe(true);
    const after = applyColorEffects(
      [skinMatchKey(), ...effects],
      frames[0]!.rgba,
      new Map([[SKIN_MATCH_KEY_ID, mattes.get(0)!]]),
    );
    const moved = deltaAb(measured(after, mattes.get(0)!), before);
    expect(Math.abs(moved - SKIN_MATCH_LIMITS.maxCorrection)).toBeLessThan(0.5);
  });

  it("scales a move that clips too much of the core by 0.75 until it fits", () => {
    // Every 50th pixel diagonal sits near the top of red, so a full move
    // clips more than the 0.3 % budget and smaller moves clip none.
    const { rgba, matte } = frame(room, pink);
    for (let y = 12; y < 84; y++)
      for (let x = 12; x < 84; x++)
        if ((x + y) % 50 === 0) rgba[(y * W + x) * 4] = 252;
    const frames = [{ ordinal: 0, width: W, height: H, rgba }];
    const mattes = new Map([[0, matte]]);
    const before = measured(rgba, matte);
    const { effects, detail } = solveSkinShot(
      frames,
      mattes,
      W,
      H,
      reference([before[0], before[1] + 5, before[2]]),
      1,
    );
    expect(detail.status).toBe("matched");
    expect(detail.clipScale).toBeLessThan(1);
    expect(detail.correction).toBeCloseTo(5 * detail.clipScale, 6);
    expect(effects).toHaveLength(1);
    // The scaled move is what the prediction delivers.
    const after = applyColorEffects(
      [skinMatchKey(), ...effects],
      rgba,
      new Map([[SKIN_MATCH_KEY_ID, matte]]),
    );
    const moved = deltaAb(measured(after, matte), before);
    expect(Math.abs(moved - detail.correction)).toBeLessThan(0.5);
  });

  it("leaves a shot uncorrected and reports it clipped when every scale clips", () => {
    // Red at 254: any slope raising red clips the whole core.
    const { frames, mattes } = shot([254, 150, 140]);
    const before = measured(frames[0]!.rgba, mattes.get(0)!);
    const { effects, detail } = solveSkinShot(
      frames,
      mattes,
      W,
      H,
      reference([before[0], before[1] + 3, before[2]]),
      1,
    );
    expect(detail.status).toBe("clipped");
    expect(effects).toEqual([]);
    expect(detail.correction).toBe(0);
    expect(detail.clipScale).toBeCloseTo(0.75 ** SKIN_MATCH_LIMITS.clipRetries);
    expect(detail.slopes).toBeNull();
    expect(detail.feathered).toBe(false);
  });

  it("leaves a near shot alone and skips a shot without skin", () => {
    const { frames, mattes } = shot(pink);
    const before = measured(frames[0]!.rgba, mattes.get(0)!);
    const near = solveSkinShot(
      frames,
      mattes,
      W,
      H,
      // A brighter reference: lightness is not matched.
      reference([before[0] + 10, before[1] + 0.2, before[2]]),
      1,
    );
    expect(near.detail.status).toBe("within-dead-band");
    expect(near.effects).toEqual([]);
    // The target is the reference a*b* at the shot's own L*.
    expect(near.detail.target).toEqual([before[0], before[1] + 0.2, before[2]]);
    const empty = new Map([[0, new Uint8Array(W * H)]]);
    const none = solveSkinShot(frames, empty, W, H, reference(before), 1);
    expect(none.detail.status).toBe("no-skin");
    expect(none.effects).toEqual([]);
  });
});

describe("reference still colour profile", () => {
  type XYZ = [number, number, number];
  /** A minimal ICC profile: the header's colour space and three colorants. */
  const icc = (space: string, r: XYZ, g: XYZ, b: XYZ) => {
    const tags = [
      ["rXYZ", r],
      ["gXYZ", g],
      ["bXYZ", b],
    ] as const;
    const profile = Buffer.alloc(132 + tags.length * 12 + tags.length * 20);
    profile.write(space, 16, "latin1");
    profile.writeUInt32BE(tags.length, 128);
    tags.forEach(([signature, xyz], i) => {
      const offset = 132 + tags.length * 12 + i * 20;
      profile.write(signature, 132 + i * 12, "latin1");
      profile.writeUInt32BE(offset, 132 + i * 12 + 4);
      profile.writeUInt32BE(20, 132 + i * 12 + 8);
      profile.write("XYZ ", offset, "latin1");
      xyz.forEach((v, k) =>
        profile.writeInt32BE(Math.round(v * 65536), offset + 8 + k * 4),
      );
    });
    return profile;
  };
  const srgb = icc(
    "RGB ",
    [0.4361, 0.2225, 0.0139],
    [0.3851, 0.7169, 0.0971],
    [0.1431, 0.0606, 0.7141],
  );
  const p3 = icc(
    "RGB ",
    [0.5151, 0.2412, -0.001],
    [0.292, 0.6922, 0.0419],
    [0.1572, 0.0666, 0.7841],
  );
  const pngWith = (profile: Buffer | null) => {
    const png = Buffer.from(encodeColorPng(2, 2, new Uint8Array(16).fill(255)));
    if (!profile) return png;
    const data = Buffer.concat([
      Buffer.from("test\0\0", "latin1"),
      deflateSync(profile),
    ]);
    const chunk = Buffer.alloc(data.length + 12);
    chunk.writeUInt32BE(data.length);
    chunk.write("iCCP", 4, "latin1");
    data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  };
  /** A JPEG's marker segments only, the profile split over two APP2s. */
  const jpegWith = (profile: Buffer) => {
    const half = Math.floor(profile.length / 2);
    const app2 = (sequence: number, part: Buffer) => {
      const data = Buffer.concat([
        Buffer.from("ICC_PROFILE\0", "latin1"),
        Buffer.from([sequence, 2]),
        part,
      ]);
      const head = Buffer.from([0xff, 0xe2, 0, 0]);
      head.writeUInt16BE(data.length + 2, 2);
      return Buffer.concat([head, data]);
    };
    return Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      app2(2, profile.subarray(half)),
      app2(1, profile.subarray(0, half)),
      Buffer.from([0xff, 0xda, 0, 2, 0xff, 0xd9]),
    ]);
  };

  it("tells sRGB colorants from Display P3 and non-RGB profiles", () => {
    expect(iccProfileIsSrgb(srgb)).toBe(true);
    expect(iccProfileIsSrgb(p3)).toBe(false);
    expect(
      iccProfileIsSrgb(
        icc("GRAY", [0.4361, 0.2225, 0.0139], [0, 0, 0], [0, 0, 0]),
      ),
    ).toBe(false);
  });

  it("reads the profile a PNG or JPEG embeds and refuses other formats", () => {
    expect(stillIccProfile(pngWith(null), "a.png")).toBeNull();
    expect(stillIccProfile(pngWith(p3), "a.png")).toEqual(p3);
    expect(stillIccProfile(jpegWith(srgb), "a.jpg")).toEqual(srgb);
    expect(() =>
      stillIccProfile(Buffer.from("GIF89a\0\0\0\0", "latin1"), "a.gif"),
    ).toThrow(/must be a PNG or JPEG/);
  });

  it("refuses a reference still with a non-sRGB profile before decoding", async () => {
    const dir = await mkdtemp(join(tmpdir(), "skin-icc-"));
    try {
      const still = join(dir, "still.png");
      await writeFile(still, pngWith(p3));
      await expect(
        loadSkinReference(still, join(dir, "mask.png")),
      ).rejects.toThrow(/not sRGB/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
