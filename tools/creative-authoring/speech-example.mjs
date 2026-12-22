// Two original spoken pieces authored from version 2 specs alone. macOS voices
// supply local test speech. Nothing is uploaded and no paid service is used.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { prepareSpeech } from "./speech-project.mjs";
import { probe } from "./preview.mjs";
import { digest, load, run } from "./runtime.mjs";

const [vault, output] = process.argv.slice(2);
const root = resolve(output);
const { motion: m, fontAsset } = await load(vault);
const font = await fontAsset(
  "display",
  join(
    vault,
    "tools/editorial-titles-runtime/fonts/ibm-plex-sans-thai-bold.ttf",
  ),
  { weight: "700" },
);
const voices = join(root, "voices");
mkdirSync(voices, { recursive: true });
function speak(id, voice, text, speed) {
  const raw = join(voices, id + ".aiff"),
    file = join(voices, id + ".wav");
  run("say", "-v", voice, "-r", String(speed), "-o", raw, text);
  run(
    "ffmpeg",
    ..."-v error -n -i".split(" "),
    raw,
    ..."-ar 48000 -ac 1 -c:a pcm_s16le".split(" "),
    file,
  );
  const ms = Math.floor(Number(probe(file)[0].duration_ts) / 48);
  assert.ok(ms > 200, "voice did not produce speech: " + voice);
  return { file, source: { id, sha256: digest(file), duration: ms } };
}
// Place whole recordings with measured silences. Each phrase owns its take, so
// its start and end are known without claiming word times.
function timeline(parts, lead, tail) {
  const editMap = [{ id: "lead", silence: true, edit: [0, lead] }];
  let at = lead;
  const windows = parts.map(({ take, rest = 0 }, i) => {
    const edit = [at, at + take.source.duration];
    editMap.push({
      id: "cut-" + i,
      sourceId: take.source.id,
      edit,
      source: [0, take.source.duration],
    });
    at = edit[1];
    if (rest || i === parts.length - 1) {
      const quiet = rest || tail;
      editMap.push({ id: "rest-" + i, silence: true, edit: [at, at + quiet] });
      at += quiet;
    }
    return edit;
  });
  return { editMap, windows, duration: at };
}
const doc = (id, plan, background, draw, textStyles) =>
  m.comp(
    {
      id,
      width: 960,
      height: 540,
      fps: plan.fps,
      frames: plan.frames,
      assets: [font],
      background,
      ...(textStyles && { textStyles }),
    },
    draw,
  );
const line = (spec, plan, id, size, x, y, style) => {
  const cue = spec.cues.find((c) => c.id === id),
    { local } = plan.map.find((c) => c.id === id);
  return m
    .text(cue.text, {
      id,
      fontAsset: font.id,
      fontSize: size,
      ...(style && { style }),
      locale: spec.locale,
      color: cue.color,
      inPoint: local[0],
      outPoint: local[1],
    })
    .at(x, y);
};
const keys = (...points) => ({
  keys: points.map(([frame, value]) => ({ frame, value })),
});
const base = { version: 2, ticksPerSecond: 1000, sampleRate: 48000 };

// This bold Thai font lets the mark of one word meet the vowel of the next, as
// in "ให้รีบ". Tracking is in thousandths of the font size.
const spaced = { spaced: { tracking: 50 } };

// Thai: the tide keeps rising under the first phrase. The instruction arrives
// as the water reaches the bucket line.
{
  const rise = speak("rise", "Kanya", "น้ำขึ้น", 150),
    scoop = speak("scoop", "Kanya", "ให้รีบตัก", 190);
  const { editMap, windows, duration } = timeline(
    [{ take: rise, rest: 350 }, { take: scoop }],
    300,
    900,
  );
  const spec = {
    ...base,
    fps: 30,
    locale: "th",
    visualEvent: "first-readable",
    duration,
    sources: [rise.source, scoop.source],
    editMap,
    passages: { tide: [0, duration] },
    pauses: [{ id: "swell", edit: [windows[0][1], windows[1][0]] }],
    cues: [
      { id: "rise", text: "น้ำขึ้น", edit: windows[0], color: "#F4F1DE" },
      {
        id: "scoop",
        text: "ให้รีบตัก",
        edit: [windows[1][0], windows[1][1]],
        parts: ["ให้", "รีบ", "ตัก"],
        color: "#0B2B3A",
      },
    ],
  };
  prepareSpeech({
    folder: join(root, "thai"),
    spec,
    files: { rise: rise.file, scoop: scoop.file },
    draw: (plan) =>
      doc(
        "tide",
        plan,
        "#0B2B3A",
        (c) => {
          const turn = plan.map.find((x) => x.id === "scoop").start;
          c.add(line(spec, plan, "rise", 150, 86, 74, "spaced"));
          c.add(line(spec, plan, "scoop", 150, 86, 250, "spaced"));
          // The bucket line is the level where scooping becomes possible.
          c.add(
            m.solid("mark", { size: [150, 6], color: "#F2A65A" }).at(748, 236),
          );
          const levels = [
            ["foam", "#D7F5EE", 14, -14],
            ["water", "#5CC8C2", 540, 0],
          ];
          for (const [id, color, height, dy] of levels)
            c.add(
              m
                .solid(id, { size: [960, height], color })
                .at(0, 520)
                .transform({
                  position: keys(
                    [0, [0, 520 + dy]],
                    [turn, [0, 236 + dy]],
                    [plan.frames - 1, [0, 196 + dy]],
                  ),
                }),
            );
        },
        spaced,
      ),
  });
}

// English: the same words asked twice. The platforms part while nobody speaks,
// and the second voice stands on the far side.
{
  const words = "Mind the gap.";
  const first = speak("notice", "Samantha", words, 175),
    second = speak("doubt", "Daniel", "Mind the gap?", 165);
  const { editMap, windows, duration } = timeline(
    [{ take: first, rest: 800 }, { take: second }],
    250,
    500,
  );
  const spec = {
    ...base,
    fps: 24,
    locale: "en",
    visualEvent: "first-readable",
    duration,
    sources: [first.source, second.source],
    editMap,
    speakers: ["announcer", "traveller"],
    passages: { platform: [0, duration] },
    pauses: [{ id: "parting", edit: [windows[0][1], windows[1][0]] }],
    cues: [
      {
        id: "notice",
        text: words,
        speaker: "announcer",
        edit: windows[0],
        color: "#FFF6E0",
      },
      {
        id: "doubt",
        text: "Mind the gap?",
        speaker: "traveller",
        edit: windows[1],
        color: "#2B1B3D",
      },
    ],
  };
  prepareSpeech({
    folder: join(root, "english"),
    spec,
    files: { notice: first.file, doubt: second.file },
    draw: (plan) =>
      doc("platform", plan, "#2B1B3D", (c) => {
        const { local } = plan.pauses[0];
        const end = plan.frames - 1;
        c.add(line(spec, plan, "notice", 88, 60, 96));
        c.add(line(spec, plan, "doubt", 88, 330, 346));
        const slab = (id, color, y, height, from, mid, to) =>
          c.add(
            m
              .solid(id, { size: [960, height], color })
              .at(from, y)
              .transform({
                position: keys(
                  [0, [from, y]],
                  [local[0], [from - 8, y]],
                  [local[1], [mid, y]],
                  [end, [to, y]],
                ),
              }),
          );
        slab("edge-near", "#FFC145", 252, 10, -40, -300, -330);
        slab("near", "#E4572E", 0, 252, -40, -300, -330);
        slab("edge-far", "#FFC145", 262, 10, 40, 260, 280);
        slab("far", "#A8D5BA", 272, 268, 40, 260, 280);
      }),
  });
}
