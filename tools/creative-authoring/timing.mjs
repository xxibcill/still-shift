import assert from "node:assert/strict";

// Integer ticks, nonnegative edit clock. Round once, including exact halves.
export function tickFrame(tick, rate, fps) {
  assert.ok(
    Number.isSafeInteger(tick) &&
      tick >= 0 &&
      Number.isSafeInteger(rate) &&
      rate > 0,
  );
  assert.ok([24, 30, 60].includes(fps), "unsupported clock");
  const n = 2 * tick * fps + rate;
  assert.ok(Number.isSafeInteger(n) && Number.isSafeInteger(2 * rate));
  return Math.floor(n / (2 * rate));
}
export function frameSample(frame, fps) {
  assert.ok([24, 30, 60].includes(fps), "unsupported clock");
  const value = frame * (48000 / fps);
  assert.ok(
    Number.isSafeInteger(frame) && frame >= 0 && Number.isSafeInteger(value),
  );
  return value;
}
