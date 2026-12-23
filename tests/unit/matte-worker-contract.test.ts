import { describe, expect, it } from "vitest";
import {
  MATTE_WORKER_PROTOCOL_VERSION,
  parseMatteWorkerResponse,
} from "../../packages/scene-contract/src/matte-worker.ts";

const hash = "a".repeat(64);
const values = { seedConfidence: 0.9, agreement: null, lowestAgreement: null };
const written = {
  ...values,
  start: 0,
  endExclusive: 5,
  status: "written",
  seedFrame: 2,
  seedPixels: 144,
};
const rejected = {
  ...values,
  start: 5,
  endExclusive: 8,
  status: "rejected",
  reason: "seed-too-small",
  seedFrame: 6,
  seedPixels: 0,
};
const prepared = {
  protocolVersion: MATTE_WORKER_PROTOCOL_VERSION,
  status: "prepared",
  kind: "skin",
  sourceHash: `sha256:${hash}`,
  pipelineVersion: "matte-prep-2",
  cacheKey: hash,
  cacheStatus: "miss",
  cacheInvalidated: false,
  cacheDirectory: "/cache/a",
  adapter: "fake",
  models: [
    {
      id: "still-shift/fake-matte",
      revision: "1",
      license: "internal-test-fixture",
      weightsChecksum: `sha256:${hash}`,
    },
  ],
  device: "cpu",
  reproducible: true,
  sequence: {
    path: "/cache/a/frames/m.%06d.png",
    manifestPath: "/cache/a/sequence.json",
    sha256: `sha256:${hash}`,
    firstFrame: 0,
    width: 48,
    height: 32,
    frameCount: 8,
  },
  shots: [written, rejected],
  metrics: {
    inferenceMs: 1.5,
    totalPreparationMs: 3,
    requestMs: 4,
    peakCpuMemoryBytes: 4096,
    peakGpuMemoryBytes: null,
    hardwareDescription: "Local test CPU",
  },
};
const failure = {
  protocolVersion: MATTE_WORKER_PROTOCOL_VERSION,
  status: "failed",
  error: {
    code: "SHOTS_INVALID",
    message: "The shots cover 7 frames; the clip has 8.",
    context: { frameCount: 8 },
  },
};
const invalid = {
  protocolVersion: MATTE_WORKER_PROTOCOL_VERSION,
  status: "failed",
  error: {
    code: "PREPARATION_FAILED",
    message: "Matte worker returned an invalid response",
  },
};

describe("matte worker protocol", () => {
  it("passes valid results and failures through unchanged", () => {
    expect(parseMatteWorkerResponse(prepared)).toEqual(prepared);
    expect(parseMatteWorkerResponse(failure)).toEqual(failure);
  });

  it("passes a flicker measurement through unchanged", () => {
    const measured = {
      protocolVersion: MATTE_WORKER_PROTOCOL_VERSION,
      status: "measured",
      flagAbove: 0.5,
      flowModel: prepared.models[0],
      device: "cpu",
      shots: [
        {
          start: 0,
          endExclusive: 5,
          frames: 3,
          appliedCorrection: 4,
          addedFlicker: 1.2,
          typicalAddedFlicker: -0.1,
          worstFrame: 2,
          region: { x: 0, y: 4, width: 16, height: 16 },
          flagged: true,
          closeUp: "/review/shot-01.before-after.mp4",
        },
        {
          start: 5,
          endExclusive: 8,
          frames: 0,
          appliedCorrection: null,
          addedFlicker: null,
          typicalAddedFlicker: null,
          worstFrame: null,
          region: null,
          flagged: false,
          closeUp: null,
        },
      ],
    };
    expect(parseMatteWorkerResponse(measured)).toEqual(measured);
    expect(
      parseMatteWorkerResponse({ ...measured, flagAbove: undefined }),
    ).toEqual(invalid);
  });

  it.each([undefined, "matte-worker-2", "depth-worker-1", 1])(
    "rejects an unsupported protocol version: %s",
    (protocolVersion) => {
      for (const payload of [prepared, failure])
        expect(
          parseMatteWorkerResponse({ ...payload, protocolVersion }),
        ).toEqual(invalid);
    },
  );

  it.each([null, [], "invalid", {}, { status: "unknown" }])(
    "returns a stable failure for malformed payloads: %j",
    (payload) => {
      expect(parseMatteWorkerResponse(payload)).toEqual(invalid);
    },
  );

  it.each([
    ["no shots", []],
    ["a gap", [written, { ...rejected, start: 6 }]],
    ["an overlap", [written, { ...rejected, start: 4 }]],
    ["a late start", [{ ...rejected }]],
    ["missing frames at the end", [written]],
    ["an empty shot", [{ ...written, endExclusive: 0 }, written, rejected]],
    ["a seed outside its shot", [{ ...written, seedFrame: 5 }, rejected]],
    ["a rejection without a reason", [written, { ...rejected, reason: "" }]],
    ["a confidence above 1", [{ ...written, seedConfidence: 1.1 }, rejected]],
  ])("rejects shots with %s", (_name, shots) => {
    expect(parseMatteWorkerResponse({ ...prepared, shots })).toEqual(invalid);
  });

  it("rejects a sequence of another length than its shots", () => {
    const sequence = { ...prepared.sequence, frameCount: 9 };
    expect(parseMatteWorkerResponse({ ...prepared, sequence })).toEqual(
      invalid,
    );
  });
});
