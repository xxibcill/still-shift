import assert from "node:assert/strict";
import console from "node:console";
import process from "node:process";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { read, run, digest, load, checkPin } from "./runtime.mjs";
import { pathToFileURL } from "node:url";

const routes = [
  [
    "KT05",
    /เน้น|ตะโกน|พูดอีกครั้ง|เปลี่ยนเสียง|ย้ำ|คำซ้ำ|พูดซ้ำ|คำเดิม|น้ำเสียง|เปลี่ยนโทน|เสียง(ดัง|เบา|เข้ม)ขึ้น|\b(stress(ed)?|shout(ing|ed)?|emphasis|emphasi[sz]e|accent|repeat(ed|s|ing)?|repetition|refrain|twice|louder|softer|whisper(ed)?|tone (shift|change)|change (the )?tone|second (time|mention|occurrence))\b/i,
    "move:mp/008",
    "Scale the complete stressed word",
    "Confirm the occurrence and peak",
    "expressive-scale-or-weight",
  ],
  [
    "KT01",
    /ทั้งวลี|พร้อมกัน|ทั้งประโยค|ห้ามแยก|ไม่แยก|อย่าแยก|คำติดกัน|ขึ้นครบ|จังหวะเดียว|\b(phrases?|together|intact|as (a )?(single )?unit|one (piece|block|line|group)|all at once|unbroken|never split|keep .{1,35} whole)\b/i,
    "recipe:huashu/y5_kinetic_type",
    "Land the group as one layer",
    "Keep Thai clusters intact",
    "phrase-entrance",
  ],
  [
    "KT02",
    /ผู้พูด|โต้(ตอบ|กัน)?|ส่งต่อ|สลับ(เสียง|คน|กันพูด)|เสียง.{1,35}สลับ|บทสนทนา|สองเสียง|ถามตอบ|พูดแทรก|\b(speakers?|hand[ -]?off|dialogue|conversation|interview(er)?|two voices|voice change|interrupt(s|ing)?|back and forth|take turns)\b/i,
    "ex:ho-roles-shared-object-p07-v007",
    "Give each voice its own space",
    "Preserve simultaneous cues",
    "emphasis-shift",
  ],
  [
    "hold",
    /หยุด|เว้น(วรรค|ช่วง|จังหวะ|ระยะ|เสียง)?|มุก|เงียบ|พัก(เสียง|หายใจ|จังหวะ)|ทิ้งช่วง|ค้างภาพ|เฉลย|\b(pauses?|hold|silence|silent|punchline|reveal|gap|hesitation|breathing room|dead air|wait (a |one )?beat|beat before|delay(ed)?)\b|\[\s*\d+(?:\.\d+)?\s*(?:s|sec|seconds?|วินาที)\s*\]/i,
    "recipe:huashu/y5_kinetic_type",
    "Hold the answer still",
    "Keep original sound",
  ],
  [
    "KT06",
    /จำนวน|เปรียบเทียบ|หน่วย|กราฟ|ผลต่าง|ยอดรวม|ตัวเลข|มากกว่า|น้อยกว่า|\b(compar(e|ed|ing|ison|isons|ative)|units?|rates?|totals?|counts?|difference|percent(age)?|versus|vs|chart|ratio|quantit(y|ies))\b/i,
    "ex:ho-comparison-bread-p05-p07",
    "Keep value and unit together",
    "Shared-zero pilot requires two known counts with identical units",
    "number-and-unit",
  ],
];
// Detect adjacent repeated words or short phrases even without a direction verb.
function repetition(text) {
  const words = Array.from(
    new Intl.Segmenter("th", { granularity: "word" }).segment(
      text.toLowerCase(),
    ),
  )
    .filter((s) => s.isWordLike)
    .map((s) => s.segment);
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= 4 && i + 2 * n <= words.length; n++) {
      const group = words.slice(i, i + n);
      if (
        group.join("").length >= 2 &&
        /\p{Letter}/u.test(group.join("")) &&
        group.every((w, k) => w === words[i + n + k])
      )
        return true;
    }
  }
  return false;
}
export async function connect(vault) {
  const { pin } = await load(vault);
  const root = join(vault, "Knowledge Base/Motion Graphics/library");
  const ledger = join(root, "ledger.json");
  const entries = new Map(read(ledger).items.map((i) => [i.id, i]));
  const cache = new Map();
  function lookup(id) {
    if (!cache.has(id)) {
      const hits = JSON.parse(
        run("python3", "-I", join(root, "tools/recall.py"), "--json", id),
      );
      cache.set(
        id,
        hits.find((h) => h.id === id),
      );
    }
    return cache.get(id);
  }
  const connector = {
    pin,
    ledger: digest(ledger),
    discover(request) {
      const options = connector.search(request);
      const manual = !options.length && !request.textFree && !request.only;
      return {
        options,
        manual: manual
          ? {
              index: join(root, "LEDGER.md"),
              guide: join(root, "READ-FIRST.md"),
            }
          : null,
      };
    },
    search({ brief, textFree = false, only, recent = [], expected = pin }) {
      checkPin(expected);
      if (textFree) return [];
      assert.ok(typeof brief === "string", "expected a brief");
      assert.ok(
        only === undefined || Array.isArray(only),
        "expected a reference list",
      );
      const text = brief.normalize("NFC").replace(/\s+/gu, " ").trim();
      const repeated = repetition(text);
      return routes
        .flatMap(([id, pattern, ref, reason, limit, file]) => {
          if (only && !only.includes(ref)) return [];
          if (!pattern.test(text) && !(id === "KT05" && repeated)) return [];
          const item = entries.get(ref);
          if (!item || item.status === "draft" || !lookup(ref)) return [];
          const source = join(root, item.path);
          const recipe = file
            ? resolve(root, "../typography/recipes", file + ".md")
            : null;
          if (!existsSync(source) || (recipe && !existsSync(recipe))) return [];
          return [
            {
              id,
              ref,
              referenceStatus: item.status,
              implementation: "native text primitives",
              reason,
              limit,
              api: "text",
              backend: "canvas2d",
              referenceHash: digest(source),
              recipe,
              board: item.boards?.[0] ? join(root, item.boards[0]) : null,
              alternative:
                "Use a static phrase or propose an original treatment",
              reviewed: false,
            },
          ];
        })
        .sort(
          (a, b) =>
            Number(recent.slice(-2).includes(a.id)) -
            Number(recent.slice(-2).includes(b.id)),
        )
        .slice(0, 3);
    },
  };
  return connector;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const connector = await connect(process.argv[2]);
  console.log(
    JSON.stringify({
      pin: connector.pin.commit,
      ...connector.discover(JSON.parse(process.argv[3])),
    }),
  );
}
