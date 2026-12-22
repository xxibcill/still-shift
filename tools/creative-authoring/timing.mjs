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

export const fpsRates = [24, 30, 60];
// Explicit conversion policies. A peak lands on the nearest frame. Text that
// must not precede the voice becomes readable on the first frame at or after it.
export const visualEvents = ["peak", "first-readable"];
export function visualFrame(tick, rate, fps, event) {
  assert.ok(visualEvents.includes(event), "unknown visual event " + event);
  if (event === "peak") return tickFrame(tick, rate, fps);
  tickFrame(tick, rate, fps);
  return Math.ceil((tick * fps) / rate);
}
// Speech positions stay exact. Rates that do not divide the sample clock are
// refused instead of being rounded.
export function tickSample(tick, rate, sampleRate = 48000) {
  assert.equal(sampleRate, 48000, "unsupported sample rate");
  assert.ok(
    Number.isSafeInteger(rate) && rate > 0 && sampleRate % rate === 0,
    "unsupported timebase",
  );
  const value = tick * (sampleRate / rate);
  assert.ok(
    Number.isSafeInteger(tick) && tick >= 0 && Number.isSafeInteger(value),
  );
  return value;
}
