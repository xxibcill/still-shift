import test from "node:test";
import assert from "node:assert/strict";
import {
  checkStack,
  checkEdit,
  checkPressureGap,
  pressureRows,
} from "./checks.mjs";

test("job 189: full-frame background cannot cover text", () => {
  const text = { id: "stress-2", type: "text" },
    panel = { id: "bg", type: "solid" };
  checkStack([text, panel], [text]);
  assert.throws(() => checkStack([panel, text], [text]), /above cue/);
  assert.throws(() => checkStack([text], [{ id: "missing" }]));
});
test("an edit must reach its peak without changing independent frames", () => {
  const frames = Array(50).fill("a");
  const edit = frames.slice();
  assert.throws(() => checkEdit("color", frames, edit, 132), /any pixels/);
  edit[21] = "b";
  assert.deepEqual(checkEdit("timing", frames, edit, 132), [153]);
  edit[30] = "c";
  assert.throws(() => checkEdit("timing", frames, edit, 132), /leaked/);
  assert.deepEqual(checkEdit("color", frames, edit, 132), [153, 162]);
  edit[43] = "d";
  assert.throws(() => checkEdit("color", frames, edit, 132), /leaked/);
});

test("pressure bars leave the measured glyphs clear at maximum extension", () => {
  const measurement = {
    layers: [{ layer: "pressure", states: [{ ink: { top: 0, height: 426 } }] }],
  };
  const title = {
    id: "pressure",
    inPoint: 0,
    transform: { position: [960, 540], anchor: [0, 213], scale: [1, 1] },
  };
  const background = {
    type: "solid",
    inPoint: 0,
    transform: { position: [0, 0] },
  };
  const stack = (dy) => [
    title,
    background,
    ...Array.from({ length: 14 }, (_, i) => {
      const sign = i % 2 === 0 ? 1 : -1;
      const start = 540 + sign * 644;
      return {
        type: "solid",
        inPoint: 0,
        size: [142, 368],
        transform: {
          anchor: [0, 184],
          position: {
            keys: [{ value: [0, start] }, { value: [0, start - sign * dy] }],
          },
        },
      };
    }),
  ];
  assert.throws(() => checkPressureGap(stack(258), measurement), /too close/);
  assert.equal(checkPressureGap(stack(198), measurement), 49);
});
test("decoded pressure clearance needs both bars and a visible title", () => {
  const rows = (values) =>
    pressureRows(
      Uint8Array.from(values.flatMap((v) => [0, v])),
      2,
      values.length,
    );
  assert.equal(rows([200, 0, 0, 0, 224, 224, 0, 0, 200, 200]), 2);
  assert.equal(rows([200, 0, 0, 0, 224, 224, 224, 224, 200, 200]), 0);
  assert.equal(rows([200, 0, 0, 0, 0, 0, 0, 0, 0, 200]), 0);
  assert.equal(rows([0, 0, 0, 0, 224, 224, 0, 0, 0, 200]), 0);
});
