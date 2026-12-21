import console from "node:console";
import process from "node:process";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { read, run, digest, load, checkPin } from "./runtime.mjs";
import { pathToFileURL } from "node:url";

const routes = [
  [
    "KT05",
    /เน้น|ตะโกน|stress|shout|emphasi[sz]e|accent/i,
    "move:mp/008",
    "Scale the complete stressed word",
    "Confirm the occurrence and peak",
    "expressive-scale-or-weight",
  ],
  [
    "KT01",
    /ทั้งวลี|พร้อมกัน|phrase|together|intact/i,
    "recipe:huashu/y5_kinetic_type",
    "Land the group as one layer",
    "Keep Thai clusters intact",
    "phrase-entrance",
  ],
  [
    "KT02",
    /ผู้พูด|โต้|ส่งต่อ|speaker|hand ?off|dialogue/i,
    "ex:ho-roles-shared-object-p07-v007",
    "Give each voice its own space",
    "Preserve simultaneous cues",
    "emphasis-shift",
  ],
  [
    "hold",
    /หยุด|เว้น|มุก|pause|hold|silence/i,
    "recipe:huashu/y5_kinetic_type",
    "Hold the answer still",
    "Keep original sound",
  ],
  [
    "KT06",
    /จำนวน|เปรียบเทียบ|หน่วย|compar|units?|rates?/i,
    "ex:ho-comparison-bread-p05-p07",
    "Keep value and unit together",
    "Shared-zero pilot requires two known counts with identical units",
    "number-and-unit",
  ],
];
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
  return {
    pin,
    ledger: digest(ledger),
    search({ brief, textFree = false, only, recent = [], expected = pin }) {
      checkPin(expected);
      if (textFree) return [];
      return routes
        .flatMap(([id, pattern, ref, reason, limit, file]) => {
          if (!pattern.test(brief) || (only && !only.includes(ref))) return [];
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
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { pin, search } = await connect(process.argv[2]);
  console.log(
    JSON.stringify({
      pin: pin.commit,
      options: search(JSON.parse(process.argv[3])),
    }),
  );
}
