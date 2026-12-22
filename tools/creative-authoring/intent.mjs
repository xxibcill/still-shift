// Read a brief as structured intent. Deterministic, offline and independent of
// any library. Quoted speech is content, not direction. Prohibitions are hard.
export const effects = {
  motion:
    /เคลื่อนไหว|แอนิเมชัน|อนิเมชัน|ขยับ|\b(motion|animat\w*|movement|moving)\b/i,
  text: /ตัวหนังสือ|ตัวอักษร|ข้อความ|ซับไตเติล|คำบรรยาย|\b(text|words? on screen|on-screen words|typography|captions?|lettering|titles?)\b/i,
  image:
    /ภาพถ่าย|รูปถ่าย|รูปภาพ|ภาพประกอบ|(ใช้|มี|ใส่|เอา)(ภาพ(?!รวม|กว้าง|นิ่ง|เคลื่อนไหว|ใหญ่)|รูป(?!แบบ|ทรง|ร่าง))|\b(photo\w*|images?|pictures?)\b/i,
  video: /วิดีโอ|วีดีโอ|ฟุตเทจ|\b(videos?|footage)\b/i,
  label: /ป้าย|ลูกศร|เส้นโยง|\b(labels?|arrows?|callouts?|annotations?)\b/i,
  bounce: /เด้ง|กระดอน|\b(bounc\w*|elastic|springy)\b/i,
  shake: /สั่น|เขย่า|\b(shak\w*|jitter\w*|wobbl\w*|trembl\w*)\b/i,
  spin: /หมุน|\b(spin\w*|rotat\w*|twirl\w*)\b/i,
  flash: /กะพริบ|กระพริบ|แฟลช|\b(flash\w*|strob\w*|blink\w*|flicker\w*)\b/i,
  scale:
    /ขยาย(?!ความ)|ตัวใหญ่ขึ้น|ย่อ|\b(scal(e|es|ed|ing)|enlarg\w*|grow\w*|shrink\w*|bigger|pop)\b/i,
  shout: /ตะโกน|ตะเบ็ง|แผดเสียง|\b(shout\w*|yell\w*|scream\w*)\b/i,
  emphasis: /เน้น|ย้ำ|\b(emphas\w*|stress\w*|accent\w*|highlight\w*)\b/i,
  repeat: /ซ้ำ|\b(repeat\w*|repetition)\b/i,
  pause: /หยุด|ค้าง|เว้นจังหวะ|\b(paus\w*|hold\w*|stop\w*|freez\w*)\b/i,
  zoom: /ซูม|\b(zoom\w*|push[ -]?in|pull[ -]?back)\b/i,
  camera: /กล้อง(ขยับ|เคลื่อน|หมุน)|\bcamera (mov\w*|shak\w*|drift\w*)\b/i,
  split: /แบ่งจอ|แบ่งครึ่งจอ|\bsplit[ -]?screen\b/i,
  color: /สี(?![่้หข])|\b(colou?r\w*|tint\w*|hue)\b/i,
};
const negator =
  /ห้าม|อย่า(?!ง)|ไม่(?:ต้อง|ใช้|เอา|อยากได้|อยากให้|ควร|ให้|มี)|งด|เลี่ยง|ปราศจาก|\b(?:do not|don['’]?t|never|avoid\w*|without|no|not|skip)\b/i;
// Some negations name their effect first ("scaling isn't allowed"), or belong to
// the direction only next to an effect ("ไม่เด้ง"). A description such as "why
// can't it pass" is not a prohibition, so the open forms stay out.
const decorative = [
  "bounce",
  "shake",
  "spin",
  "flash",
  "scale",
  "shout",
  "zoom",
];
const sources = decorative.map((name) => effects[name].source).join("|");
const opened = new RegExp(
  negator.source +
    "|ต้องไม่|ไม่(?=" +
    sources +
    "|เน้น|ย้ำ)|\\b(?:nothing|none of \\w+(?: \\w+)?) (?:should|must|may|can|is to)\\b" +
    "|\\b(?:shouldn|mustn|can)['’]?t\\b(?=\\s+(?:" +
    sources +
    "))|\\bcannot\\b(?=\\s+(?:" +
    sources +
    "))",
  "i",
);
const closed =
  /\b(?:is|are)(?:n['’]?t| not| never) (?:allowed|permitted|wanted|welcome|ok|okay|acceptable)\b|\b(?:is|are) (?:forbidden|banned|prohibited|off[ -]limits|out of the question)\b/i;
const contrast =
  /แต่(?!ละ|ง)|\b(?:but|while|instead|except|rather|yet|just|only)\b/i;
const joiner = /และ|หรือ|รวมถึง|การ|\b(?:or|and|nor|any|the|a)\b/giu;
// A clause made only of effect names continues the list that was prohibited.
function listItem(clause) {
  let rest = clause.replace(joiner, " ");
  for (const re of Object.values(effects))
    rest = rest.replace(new RegExp(re.source, "giu"), " ");
  return rest.replace(/[^\p{L}\p{N}]/gu, "").length <= 2;
}
const quotes =
  /“[^”]*”|"[^"]*"|«[^»]*»|「[^」]*」|(?<![\p{L}\p{N}])[‘'][^’']+[’'](?![\p{L}\p{N}])/gu;

const thai = (s) => /\p{Script=Thai}/u.test(s);
function clauses(text) {
  const out = [];
  // Thai separates phrases with spaces instead of punctuation.
  for (const sentence of text.split(/[!?;\n()]+|[.,](?!\d)/u))
    for (const part of thai(sentence)
      ? sentence.split(/(?<=\p{Script=Thai}|ๆ)\s+/u)
      : [sentence])
      if (part.trim()) out.push(part.trim());
  return out;
}
const found = (text) =>
  Object.keys(effects).filter((name) => effects[name].test(text));

const wholeStill =
  /นิ่ง.{0,12}(?:ตลอด|ทั้ง(?:คลิป|ช็อต|ฉาก|เรื่อง|ช่วง))|ภาพนิ่ง(?:ตลอด|อย่างเดียว)|\b(?:still|static|frozen|motionless)\b.{0,30}\b(?:throughout|entire|whole|all the way|always|the time)\b|\b(?:entirely|completely|fully) (?:still|static)\b|\b(?:static|still) (?:text|type|caption|title|frame|image)\b/i;
const flatVoice =
  /น้ำเสียง(?:เรียบ|ราบ)(?:ตลอด|ทั้ง)?|\b(?:flat|even|neutral|monotone) (?:tone|delivery|voice)\b/i;

export function readIntent(brief) {
  const text = brief.normalize("NFC").replace(/\s+/gu, " ").trim();
  const speech = (text.match(quotes) ?? []).map((q) => q.slice(1, -1));
  const direction = text.replace(quotes, " ").replace(/\s+/gu, " ").trim();
  const forbid = new Set(),
    wanted = [];
  let inList = false;
  for (const whole of clauses(direction)) {
    let clause = whole;
    const end = clause.match(closed);
    if (end) {
      // The ban reaches back to the last contrast, then direction resumes.
      const before = clause.slice(0, end.index);
      const turns = [...before.matchAll(new RegExp(contrast.source, "gi"))];
      const from = turns.length ? turns.at(-1).index : 0;
      found(before.slice(from)).forEach((x) => forbid.add(x));
      if (from) wanted.push(before.slice(0, from));
      clause = clause.slice(end.index + end[0].length);
      if (!clause.trim()) {
        inList = false;
        continue;
      }
    }
    const at = clause.search(opened);
    if (at < 0 && inList && found(clause).length && listItem(clause)) {
      found(clause).forEach((x) => forbid.add(x));
      continue;
    }
    inList = false;
    if (at < 0) {
      wanted.push(clause);
      continue;
    }
    if (clause.slice(0, at).trim()) wanted.push(clause.slice(0, at));
    const rest = clause.slice(at);
    const turn = rest.slice(1).search(contrast);
    const scope = turn < 0 ? rest : rest.slice(0, turn + 1);
    found(scope).forEach((x) => forbid.add(x));
    inList = turn < 0;
    // Direction may resume after a contrast inside the same clause.
    if (turn >= 0) wanted.push(rest.slice(turn + 1));
  }
  const positive = wanted.join(" | ");
  // "Do not shout, but accent the last word" keeps the requested accent.
  const asked = found(positive);
  const still = wholeStill.test(direction);
  const typeOnly =
    /ตัวหนังสือ|ตัวอักษร|ข้อความ|คำ|\b(?:text|type|captions?|titles?|words?|lettering)\b/i;
  const stillAt = direction.search(wholeStill);
  const near =
    stillAt < 0 ? "" : direction.slice(Math.max(0, stillAt - 30), stillAt + 40);
  if (still) forbid.add(typeOnly.test(near) ? "text-motion" : "motion");
  if (flatVoice.test(direction) && !asked.includes("emphasis"))
    forbid.add("emphasis");
  return {
    language: thai(text) ? "th" : "en",
    text,
    direction,
    positive,
    speech,
    forbid: [...forbid].sort(),
    asked,
  };
}

// Adjacent repeated words or short phrases, spoken or directed.
export function repetition(text) {
  const words = Array.from(
    new Intl.Segmenter("th", { granularity: "word" }).segment(
      text.toLowerCase(),
    ),
  )
    .filter((s) => s.isWordLike)
    .map((s) => s.segment);
  for (let i = 0; i < words.length; i++)
    for (let n = 1; n <= 4 && i + 2 * n <= words.length; n++) {
      const group = words.slice(i, i + n);
      if (
        group.join("").length >= 2 &&
        /\p{Letter}/u.test(group.join("")) &&
        group.every((w, k) => w === words[i + n + k])
      )
        return true;
    }
  return false;
}
// Amounts sharing one unit or currency. Two make a comparison possible. Counts
// of different things, dates and bare numbers do not.
export function sharedAmounts(text) {
  const units = new Map();
  for (const [, sign, unit] of text.matchAll(
    /([$€£¥฿])\s?\d[\d,.]*|\d[\d,.]*\s?(%|[\p{L}\p{M}]+)/gu,
  )) {
    const key = (sign ?? unit).toLowerCase();
    if (/^(and|or|to|in|of|the|with|for|at|x|และ|หรือ|ถึง)$/.test(key))
      continue;
    units.set(key, (units.get(key) ?? 0) + 1);
  }
  return Math.max(0, ...units.values());
}
