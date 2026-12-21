import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { pressureRows } from "./checks.mjs";

// Local frames 38 and 39 are the final two before the quiet cut.
// Scan the entire approach at phone scale and those two frames at 1:1.
export function checkTurnVideo(file) {
  function scan(width, height, start) {
    const bytes = width * height;
    const count = 40 - start;
    const gray = execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-xerror",
        "-i",
        file,
        "-vf",
        `trim=start_frame=${start}:end_frame=40,scale=${width}:${height},format=gray`,
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "-",
      ],
      { maxBuffer: bytes * count + 65536 },
    );
    assert.equal(gray.length, bytes * count);
    let minimum = height;
    for (let i = 0; i < count; i++) {
      const rows = pressureRows(
        gray.subarray(i * bytes, (i + 1) * bytes),
        width,
        height,
      );
      assert.ok(
        rows >= width / 60,
        `pressure clearance at ${width}px, frame ${i + start}: ${rows} rows`,
      );
      minimum = Math.min(minimum, rows);
    }
    return minimum;
  }
  return { native: scan(1920, 1080, 38), mobile: scan(360, 202, 0) };
}
