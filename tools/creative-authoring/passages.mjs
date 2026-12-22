// Audited edit-clock anchors in milliseconds, adapted from KT-003 README,
// type.js and KT-002 README. Phrase cues do not invent individual word times.
export const ink = "#191326",
  red = "#ff412d",
  cream = "#fff0ca",
  blue = "#4be4db",
  gold = "#ffda30";
const say = (id, text, ms, end, x, y, width, color, role, extra = {}) => ({
  id,
  text,
  ms,
  end,
  x,
  y,
  width,
  color,
  role,
  ...extra,
});
const group = { words: ["กิน", "เหล้า"], together: true };
export const passages = {
  loop: {
    from: 4400,
    to: 9800,
    locale: "th",
    cues: [
      say(
        "reply-1",
        "กินเหล้า",
        2105,
        4565,
        960,
        540,
        1170,
        cream,
        "reply",
        group,
      ),
      say("poor-2", "จน", 4565, 4967, 960, 530, 840, gold, "shout"),
      say("stress-2", "เครียด", 5095, 5840, 960, 544, 1410, cream, "shout", {
        pre: 4,
        tilt: -5,
        sweep: true,
      }),
      say(
        "reply-2",
        "กินเหล้า",
        5840,
        7840,
        960,
        526,
        1320,
        ink,
        "reply",
        group,
      ),
      say("poor-3", "จน", 7840, 9480, 495, 540, 668, gold, "shout"),
      say("aside", "อืม", 8370, 8660, 1340, 780, 295, ink, "reply"),
      say("stress-3", "เครียด", 8530, 9480, 1420, 440, 730, cream, "shout"),
      say("echo", "เครียด", 8660, 9480, 1390, 770, 435, blue, "reply"),
      say(
        "reply-3",
        "กินเหล้า",
        9480,
        10440,
        960,
        540,
        1170,
        ink,
        "reply",
        group,
      ),
    ],
  },
  turn: {
    from: 12200,
    to: 16500,
    locale: "th",
    mute: { bus: "addedBeat", start: 13530, resume: 16010 },
    cues: [
      say("pressure", "เครียด", 12205, 13530, 960, 540, 1440, cream, "shout"),
      say("then", "ก็", 13530, 14895, 424, 560, 144, ink, "reply"),
      say("stop", "เลิก", 13650, 14895, 958, 530, 720, "#d42c20", "reply"),
      say("particle", "สิ", 14230, 14895, 1480, 553, 123, ink, "reply"),
      say("answer", "เหล้าอะ", 14895, 16010, 960, 530, 780, ink, "reply"),
      say("again", "จน", 16010, 17020, 960, 535, 860, gold, "shout"),
    ],
  },
  step: {
    from: 4200,
    to: 6500,
    locale: "en",
    cues: [
      say("thats", "THAT'S", 4250, 6500, 282, 245, 261, cream, "radio"),
      say("one", "ONE", 4490, 6500, 582, 245, 199, gold, "radio"),
      say("small", "SMALL", 4830, 6500, 484, 615, 653, cream, "radio"),
      say("step", "STEP", 5440, 6500, 1260, 564, 806, gold, "radio"),
      say("for", "FOR", 5860, 6500, 1288, 922, 121, cream, "radio"),
      say("man", "MAN", 6080, 6500, 1535, 922, 218, cream, "radio"),
    ],
  },
};

// Compatibility data for the approved pilots only. New work declares its own
// edit map in a version 2 speech spec. Milliseconds on the pilot edit clocks.
export const pilotEditMaps = {
  th: [
    { id: "cut-a", sourceId: "th", edit: [0, 7400], source: [960, 8360] },
    {
      id: "cut-b",
      sourceId: "th",
      edit: [7400, 18402],
      source: [19000, 30002],
    },
  ],
  en: [{ id: "cut-a", sourceId: "en", edit: [0, 15000], source: [0, 15000] }],
};
// Express one pilot passage in the general contract. The caller supplies the
// recording hash and duration. Frames, samples and source spans stay the same.
export function pilotSpeech(name, source) {
  const { from, to, locale, cues, mute } = passages[name];
  const editMap = pilotEditMaps[locale].map((s) => ({
    ...s,
    sourceId: source.id,
  }));
  return {
    version: 2,
    ticksPerSecond: 1000,
    fps: 30,
    sampleRate: 48000,
    locale,
    visualEvent: "peak",
    duration: editMap.at(-1).edit[1],
    sources: [source],
    editMap,
    speakers: [...new Set(cues.map((c) => c.role))],
    passages: { [name]: [from, to] },
    ...(mute && {
      buses: { [mute.bus]: "music" },
      music: [
        { id: "drop", bus: mute.bus, drop: mute.start, resume: mute.resume },
      ],
    }),
    cues: cues.map((c) => {
      const { id, text, ms, end, role, color, pre, words, sweep, ...rest } = c;
      delete rest.together;
      return {
        id,
        text,
        edit: [ms, end],
        speaker: role,
        color,
        art: rest,
        ...(words && { parts: words }),
        ...(pre && { visual: { pre } }),
        // The pilot sweep lasts 0.245 s and ends on the beat.
        ...(sweep && {
          sfx: [
            { id: id + ".sweep", bind: "visual", samples: 11760, hit: 11760 },
          ],
        }),
      };
    }),
  };
}
