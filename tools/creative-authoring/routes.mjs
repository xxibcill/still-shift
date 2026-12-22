// Viewer-task routes. Two points of evidence make a candidate. `literal`
// patterns read the whole direction, because phrases such as "never split" or
// "cannot pass" describe the task and are not prohibitions of an effect.
// MG and KT IDs follow the knowledge base, but matching works without it.
const has = (weight, re) => [weight, re];
export const evidence = {
  pilot: "native pilot approved for its own scope",
  method: "planning method, no approved output",
  reference: "reference only",
};
export const routes = [
  {
    id: "KT05",
    // Repeated speech in the brief is evidence for this route.
    repetition: true,
    task: "Which word changes meaning or feeling?",
    text: true,
    uses: ["emphasis"],
    treatments: { scale: "scale", color: "color", opacity: "motion" },
    signals: [
      has(
        2,
        /(คำ|เสียง).{0,20}เปลี่ยน(ความหมาย|อารมณ์)|\b(chang(e|es|ing)|shifts?) (the )?(meaning|feeling|prominence|mood) |\bwhich word\b/i,
      ),
      has(
        2,
        /เน้น|ตะโกน|ตะเบ็ง|กระซิบ|พูดอีกครั้ง|เปลี่ยนเสียง|ย้ำ|คำซ้ำ|พูดซ้ำ|คำเดิม|น้ำเสียง|เปลี่ยนโทน|เสียง(ดัง|เบา|เข้ม|แผ่ว)|(พูด)?เบา(ลง|มาก)|ดังขึ้น|คำ.{0,20}(เด่น|โดด|กระแทก)|\b(stress(ed)?|shout(ing|ed|s)?|yell(s|ed|ing)?|scream(s|ed)?|emphasis|emphasi[sz]e|accent|repeat(ed|s|ing)?|repetition|refrain|twice|louder|softer|whisper(s|ed)?|murmur(s|ed)?|mutter(s|ed)?|tone (shift|change)|change (the )?tone|second (time|mention|occurrence))\b/i,
      ),
      has(
        2,
        /\b(colou?r|highlight|tint|enlarge|weight) (just |only )?(the )?((last|first|final|key|one|second) )?(word|phrase|name)\b/i,
      ),
      has(1, /สำคัญ|หนักแน่น|\b(word|voice|loud|quiet)\b/i),
    ],
    ref: "move:mp/008",
    recipe: "expressive-scale-or-weight",
    reason: "Change one property of the complete stressed word",
    limit: "Confirm the occurrence and peak",
    needs: ["exact words", "stress time"],
    api: ["text"],
    evidence: "pilot",
  },
  {
    id: "KT01",
    task: "What is the whole statement?",
    text: true,
    uses: ["text-motion"],
    signals: [
      has(
        2,
        /ทั้งวลี|ทั้งประโยค|เต็มประโยค|ทั้งบรรทัด|คำติดกัน|ขึ้นครบ|จังหวะเดียว|ทีเดียว|รวดเดียว|พร้อมกัน(?!แข่ง)|\b(phrases?|together|intact|as (a )?(single )?unit|one (piece|block|line|group)|all at once|unbroken|(whole|entire|full|complete) (closing |opening |final )?(sentence|line|phrase|statement|title|quote))\b/i,
      ),
    ],
    literal: [
      has(
        2,
        /(ห้าม|ไม่|อย่า)แยก|\b(never|don['’]?t|do not) (split|break up)|keep .{1,35} whole\b/i,
      ),
    ],
    ref: "recipe:huashu/y5_kinetic_type",
    recipe: "phrase-entrance",
    reason: "Land the group as one layer",
    limit: "Keep Thai clusters intact",
    needs: ["exact words"],
    api: ["text"],
    evidence: "pilot",
  },
  {
    id: "KT02",
    task: "Whose turn or which part has attention now?",
    text: true,
    uses: ["text-motion"],
    signals: [
      has(
        2,
        /\bwhose turn\b|\b(shift|transfer|move|hand)(s|ing)? (the )?(attention|focus)\b|(ย้าย|ส่ง|เปลี่ยน)(ต่อ)?(ความสนใจ|จุดสนใจ|โฟกัส)/i,
      ),
      has(
        2,
        /ผู้พูด|โต้(ตอบ|กัน)?|ส่งต่อ(?!ของ|เงิน|สินค้า|พัสดุ)|สลับ(เสียง|คน|กันพูด)|เสียง.{1,35}สลับ|บทสนทนา|สองเสียง|ถามตอบ|พูดแทรก|รับช่วง|พูดต่อ|เถียง|อีกฝ่าย(ตอบ|พูด)?|คู่สนทนา|\b(speakers?|hand[ -]?off|dialogue|conversation|interview(er)?|two voices|voice change|interrupt(s|ing)?|back and forth|take turns|argu(e|es|ing|ment)|repl(y|ies)|talk(s|ing)? over|answers? (her|him|them|back|over)|cuts? (him|her|them) off)\b/i,
      ),
      has(
        1,
        /ตอบ|พิธีกร|แขก|สองคน|ฝ่าย(แรก|ซ้าย|หนึ่ง)|\b(answers?|asks?|guest|host|two people|the other (side|one|person)|overlap(s|ping)?)\b/i,
      ),
      has(
        1,
        /พูดจบ|เล่าจบ|ทันที|\b(finish(es)?( speaking)?|her last word|his last word|next voice)\b/i,
      ),
    ],
    ref: "ex:ho-roles-shared-object-p07-v007",
    recipe: "emphasis-shift",
    reason: "Give each voice its own space",
    limit: "Preserve simultaneous cues",
    needs: ["speaker per phrase", "overlap times"],
    api: ["text"],
    evidence: "pilot",
  },
  {
    id: "hold",
    // Moves nothing, so it survives a motion ban but not a request for text
    // that stays still from the first frame.
    still: true,
    task: "Where should the viewer wait?",
    text: "optional",
    uses: ["pause"],
    signals: [
      has(
        2,
        /หยุด|เว้น(วรรค|ช่วง|จังหวะ|ระยะ|เสียง)?|มุก|เงียบ|พัก(เสียง|หายใจ|จังหวะ)|ทิ้งช่วง|ค้างภาพ|เฉลย|\b(pauses?|hold(?!s? (?:the |a |an |his |her |their )?(?:hand|glass|cup|rope|bag|tool|box|phone|\d))|silence|silent|punchline|reveal(?!s)|gap(?! (?:between|obvious|clear))|hesitation|breathing room|dead air|wait (a |one )?beat|beat before|delay(ed)?)\b|\[\s*\d+(?:\.\d+)?\s*(?:s|sec|seconds?|วินาที)\s*\]/i,
      ),
    ],
    ref: "recipe:huashu/y5_kinetic_type",
    reason: "Hold the answer still",
    limit: "Keep original sound",
    needs: ["pause length"],
    api: ["text"],
    evidence: "pilot",
  },
  {
    id: "KT06",
    task: "What is the exact qualified value?",
    text: true,
    uses: ["text"],
    quantity: 1,
    signals: [
      has(
        2,
        /จำนวน|เปรียบเทียบ|หน่วย|กราฟ|ผลต่าง|ยอดรวม|ตัวเลข|มากกว่า|น้อยกว่า|\b(compar(e|ed|ing|ison|isons|ative)|units?|rates?|totals?|counts?|difference|percent(age)?|versus|vs|chart|ratio|quantit(y|ies))\b/i,
      ),
      has(1, /เท่าไร|กี่|ราคา|\b(how (much|many)|price|cost)\b/i),
    ],
    ref: "ex:ho-comparison-bread-p05-p07",
    recipe: "number-and-unit",
    reason: "Keep value and unit together",
    limit: "Shared-zero pilot requires two known counts with identical units",
    needs: ["values", "units", "source"],
    api: ["text"],
    evidence: "pilot",
  },
  {
    id: "MG-003",
    task: "How far apart are two values?",
    text: true,
    uses: ["text"],
    quantity: 2,
    signals: [
      has(
        2,
        /\b(two|both) (amounts?|values?|numbers?|quantities|prices?|conditions)\b|\bhow .{1,60} differs?\b|สอง(ค่า|จำนวน|ราคา)/i,
      ),
      has(
        2,
        /เปรียบเทียบ|เทียบกับ|ผลต่าง|ต่างกัน(เท่าไร|แค่ไหน|กี่)|(มาก|น้อย|แพง|ถูก|สูง|ต่ำ|เร็ว|ช้า|ใหญ่|เล็ก|ยาว|สั้น)กว่า|(แพง|สูง|เพิ่ม|ถูก|ลด)(ขึ้น|ลง).{0,8}(แค่ไหน|เท่าไร|กี่)|กราฟ|\b(compar(e|ed|ing|ison)|versus|vs|difference|how (far|much) (apart|more|less|bigger|cheaper)|(twice|half|times) (as|the)|(more|less|fewer|bigger|smaller|taller|cheaper|heavier|faster|slower|longer|shorter) than|chart|ratio)\b/i,
      ),
      has(1, /แค่ไหน|เท่าไร|\b(gap|apart|both|each|other)\b/i),
    ],
    pattern: "quantity-comparison",
    reason: "Grow both values from one shared baseline",
    limit: "Identical units and scope. Use words when the ratio is unknown",
    needs: ["two values", "one unit", "source"],
    api: ["solid", "text"],
    evidence: "pilot",
  },
  {
    id: "MG-001",
    task: "What moves from where to where?",
    text: "optional",
    uses: ["motion"],
    signals: [
      has(
        2,
        /\bwhere (does|do|did) .{1,40} (go|end up)\b|\bmovement of\b|(ย้าย|ไป)จากไหนไปไหน/i,
      ),
      has(
        2,
        /ไหล(?!่)|เดินทาง|เคลื่อน(ที่)?(ไป|จาก|ผ่าน)|โอน|ขนส่ง|ลำเลียง|กระจาย(ไป|สินค้า)|ออกจาก.{1,60}(ถึง|สู่|เข้า)|ต้นทาง|ปลายทาง|เส้นทาง|\b(flow(s|ing)?|travel(s|led|ling)?|journey|route|transfer(s|red)?|deliver(y|ed|s)?|shipped|passes? through|trace|follow the|source to|supply chain)\b/i,
      ),
      has(
        1,
        /จาก.{1,60}(ไป(?!ไม่)|ถึง|สู่|ยัง)|ผ่าน(?!ไม่ได้)|\bfrom\b.{1,60}\b(to|into|through|toward)\b/i,
      ),
      has(
        1,
        /ย้าย|ส่ง(ไป|ถึง|ต่อ)|\b(moves?|goes|sends?|reach(es)?|receives?)\b/i,
      ),
    ],
    pattern: "resource-transfer",
    reason: "Keep origin, intermediaries and destination visible together",
    limit: "Do not let decoration imply an unsupported amount",
    needs: ["origin", "intermediaries", "destination"],
    api: ["shape", "solid"],
    evidence: "method",
  },
  {
    id: "MG-002",
    task: "What condition stops the attempt?",
    text: "optional",
    uses: ["motion"],
    signals: [
      has(
        2,
        /\b(one|some) .{1,60} but not (the )?(another|other)|\b(permission|no access|not allowed|out of reach|over capacity)\b|สิทธิ์|ไม่อนุญาต|ความจุ/i,
      ),
      has(
        2,
        /ขวาง|กั้น|บล็อก|ข้อจำกัด|ถูกปฏิเสธ|ติดขัด|ไม่ผ่าน|\b(block(s|ed|ing)?|prevent(s|ed)?|barrier|obstacle|denied|rejected|locked out|restrict(s|ed|ion)?|limits?|bottleneck|what stops|stops (it|them|him|her|the))\b/i,
      ),
    ],
    literal: [
      has(
        2,
        /(ทำไม|เพราะอะไร|เหตุใด|สาเหตุ).{0,60}ไม่(ได้|ผ่าน|ถึง)|(ผ่าน|เข้า|ไป|ออก|เปิด)ไม่ได้|\bwhy\b.{0,30}\b(can(no|['’])t|won['’]t|doesn['’]t|isn['’]t|unable)\b|\b(can(no|['’])t|unable to) (get|pass|enter|fit|reach|open|move|cross)\b/i,
      ),
    ],
    pattern: "access-and-constraint",
    reason: "Show the condition before the attempt and its result",
    limit: "No route may cross the constraint",
    needs: ["the actual condition", "the attempted route"],
    api: ["shape", "solid"],
    evidence: "method",
  },
  {
    id: "MG-004",
    task: "How does a hidden part cause the result?",
    text: "optional",
    uses: ["motion"],
    signals: [
      has(2, /\b(hidden|inner|internal) (part|surface|mechanism)s?\b/i),
      has(
        2,
        /กลไก|เฟือง|ลูกสูบ|คันโยก|สปริง|เพลา|ผ่า(?!น)|ตัดขวาง|ชิ้นส่วน|ทำงาน(อย่างไร|ยังไง)|\b(gears?|levers?|pistons?|springs?|cutaway|cross[ -]section|mechanism|working parts?|interlock\w*|latch(es)?|valves?|crank\w*|camshaft|axles?|pulleys?|(slice|cut|crack|split) (it |the |this |a )?.{0,20}open|how .{1,40} works?)\b/i,
      ),
      has(
        1,
        /ข้างใน|ภายใน|ดัน|\b(inside|within|internal|pins?|lifts?|pushes|engages)\b/i,
      ),
    ],
    pattern: "cutaway-and-working-contact",
    reason: "Open the shell and keep the working contact in view",
    limit: "Needs supported geometry. Do not invent the contact",
    needs: ["geometry", "contact order"],
    api: ["shape", "image", "video"],
    evidence: "method",
  },
  {
    id: "MG-005",
    task: "Where does this detail belong?",
    text: "optional",
    uses: ["zoom"],
    signals: [
      has(
        2,
        /\bwhole .{1,40} to (a|one|the|its) (part|detail|piece|contact)\b|\brestore context\b|\bwhere .{1,30} (belongs|fits in)\b/i,
      ),
      has(
        2,
        /ซูม|ขยายเข้า|เจาะ(เข้า|ลง)|ภาพ(กว้าง|รวม).{0,40}(ใกล้|เล็ก|จุด)|ย่อส่วน|\b(zoom(s|ing)?|close[ -]?up|push in|scale bridge|bird['’]?s[ -]eye|from (the )?(whole|wide|entire).{1,60}(to|into|down)|(start|begin|open)(s)? (on|with|from) (the )?(whole|wide|entire).{1,60}(end|finish|land|arrive))\b/i,
      ),
      has(
        1,
        /อยู่ตรงไหน|แผนที่|ทั้ง(เมือง|ประเทศ|โลก|ตึก)|\b(map|overview|wide|where (it|this|that|we) (is|are|sits?|belongs?))\b/i,
      ),
    ],
    pattern: "scale-bridge",
    reason: "Carry one landmark from the wide view into the detail",
    limit: "Prepare both representations. A bare zoom loses place",
    needs: ["wide view", "detail view", "shared landmark"],
    api: ["image", "camera"],
    evidence: "method",
  },
  {
    id: "MG-006",
    task: "Why did the character change?",
    text: false,
    uses: ["motion"],
    signals: [
      has(
        2,
        /\b(discovery|motive|intention|change of heart)\b|เหตุ(ใด|ผล)ที่?.{0,10}เปลี่ยนใจ/i,
      ),
      has(
        2,
        /เปลี่ยนใจ|สีหน้า|ตกใจ|รู้(ตัว|ความจริง)|ตัดสินใจ|ลังเล|ปฏิกิริยา|เสียใจ|ผิดหวัง|\b(reali[sz]es?|changes? (her|his|their) mind|reacts?|reaction|decides?|decision|discovers?|hesitates?|facial expression|(her|his|their) face|regrets?|shocked|surprised|plan falls apart)\b/i,
      ),
    ],
    pattern: "choice-and-reaction",
    reason: "Separate intention, discovery and reaction",
    limit: "Needs distinct reaction states of the same character",
    needs: ["character artwork", "three states"],
    api: ["image", "video"],
    evidence: "method",
  },
  {
    id: "MG-007",
    task: "Who carries the load, and when?",
    text: false,
    uses: ["motion"],
    signals: [
      has(
        2,
        /\b(touch(es)?|holds?|loads?|releases?) (an?|the) object\b|\bwho (carries|holds|bears)\b/i,
      ),
      has(
        2,
        /รับน้ำหนัก|ปล่อยมือ|หยิบ|มือ(ซ้าย|ขวา).{0,30}(ส่ง|ถือ|จับ|รับ)|(ส่ง|ยื่น).{0,20}ให้.{0,10}มือ|กำแน่น|\b(grips?|grabs?|grasps?|picks? (it |the .{1,20})?up|hands? (it|over the|the .{1,20} to)|takes? the (weight|load)|lets? go|releases? (the|it)|carr(y|ies) the (load|weight))\b/i,
      ),
      has(
        1,
        /ถือ|จับ|ยก(?!เว้น|เลิก|ตัวอย่าง)|แบก|\b(hold(s|ing)?|lifts?|catch(es)?|weight|load|hands?)\b/i,
      ),
    ],
    pattern: "grip-and-contact",
    reason: "Show before contact, load taken and release",
    limit: "A label cannot replace visible contact",
    needs: ["pose artwork", "contact anchors"],
    api: ["image", "video"],
    evidence: "method",
  },
  {
    id: "MG-008",
    task: "What was hidden in this scene?",
    text: "optional",
    uses: ["motion"],
    signals: [
      has(2, /\binside (a|the) .{0,30}scene\b|\bspatial orientation\b/i),
      has(
        2,
        /เผยให้เห็น|เบื้องหลัง|ซ่อน(อยู่|ไว้)|หลังฉาก|เปิดมุม|ความลึก|ชั้น(หน้า|หลัง)|\b(hidden|behind the|parallax|depth|layers?|foreground|pulls? back to|reveals (what|the|a))\b/i,
      ),
    ],
    pattern: "layered-scene-reveal",
    reason: "Separate planes and uncover the hidden context",
    limit: "Needs artwork behind the cover, not a whole-image zoom",
    needs: ["separate planes", "covered artwork"],
    api: ["image", "camera"],
    evidence: "method",
  },
  {
    id: "MG-009",
    task: "How do two views or cases connect?",
    text: "optional",
    uses: ["motion"],
    signals: [
      has(
        2,
        /\b(connect|join|bridge)\w* (the )?(two|both) (views?|cases?|scenes?|shots?)\b|\btwo (views|cases|scenes|shots)\b.{0,20}\bconnect/i,
      ),
      has(2, /\b(into|to) the next .{0,12}(view|shot|scene|case)\b/i),
      has(
        2,
        /เปลี่ยนฉาก|ตัด(ไป|เข้า)(ฉาก|ช็อต|ภาพ)|เชื่อม(ฉาก|ช็อต|สองภาพ)|รอยต่อ|(ฉาก|ช็อต)(ถัดไป|ต่อไป)|ทรานซิชัน|\b(transitions?|match cut|next (scene|shot)|scene change|between (the )?(two )?(scenes|shots)|segue|cut (from|to) (the|a))\b/i,
      ),
    ],
    pattern: "motivated-transition",
    reason: "Bridge on one matching anchor or state",
    limit: "Say when the case changes",
    needs: ["matching anchor in both shots"],
    api: ["image", "solid"],
    evidence: "method",
  },
  {
    id: "MG-010",
    task: "Which part does the note mean?",
    text: true,
    uses: ["label"],
    signals: [
      has(2, /\bwhich part\b|\bleader\b|ข้อความชี้|ส่วนใด/i),
      has(
        2,
        /ลูกศร|ป้าย(?!รถ)|เส้นโยง|ชี้(ที่|ไป|ให้|ตรง)|ชื่อเรียก|วงกลมรอบ|\b(labels?|callouts?|annotat\w*|arrows?|leader line|(small |name )?tags?|pinned to|points? (at|to)|circle the)\b/i,
      ),
      has(
        1,
        /กล้อง|ตาม(ไป|ติด)|\b(camera|stays? (attached|pinned)|sticks?)\b/i,
      ),
    ],
    pattern: "attached-annotation-or-chart-reveal",
    reason: "Pin the note to its part through every move",
    limit: "Check the endpoint and what the label covers",
    needs: ["anchor position", "label text"],
    api: ["text", "shape", "group"],
    evidence: "method",
  },
  {
    id: "KT03",
    task: "What replaced what?",
    text: true,
    uses: ["text-motion"],
    signals: [
      has(
        2,
        /แทน(ที่|ด้วย|คำ)?(?!จะ)|เปลี่ยนเป็น|กลายเป็น|(คำ|ตำแหน่ง|ช่อง|ที่).{0,12}เดิม.{0,20}(แทน|เปลี่ยน)|\b(replac(e|es|ed|ing)|becomes?|turns? into|swap(s|ped)?|change(s|d)? (in)?to|morphs?|substitut\w+)\b/i,
      ),
      has(
        1,
        /(ที่|ตำแหน่ง|ช่อง)เดิม|หายไป|\b(same (place|spot|position|slot|sign)|disappears?|fades? out)\b/i,
      ),
      has(1, /คำ|ราคา|\b(words?|price|letters?)\b/i),
    ],
    recipe: "word-replacement",
    reason: "Substitute the new state in the registered slot",
    limit: "Avoid a mixed state that reads as both",
    needs: ["both states", "change time"],
    api: ["text"],
    evidence: "reference",
  },
  {
    id: "KT04",
    task: "How are two ideas related?",
    text: true,
    uses: ["text-motion"],
    signals: [
      has(2, /\bdirection between\b|\bhow .{1,40} (related|relate)\b/i),
      has(
        2,
        /ความสัมพันธ์|เชื่อมโยง|นำไปสู่|ส่งผลต่อ|โยงกัน|\b(relationship|leads? to|connects?|causes?|depends on|linked to)\b/i,
      ),
    ],
    recipe: "spatial-relationship",
    reason: "Place both terms and state the direction between them",
    limit: "The direction must be supported by the source",
    needs: ["two terms", "supported direction"],
    api: ["text", "shape"],
    evidence: "reference",
  },
];

// Compact vocabulary for an agent that already knows the task. Naming a task
// is more reliable than hoping the brief contains a known word.
export const catalog = () =>
  routes.map(({ id, task, needs, text }) => ({ id, task, needs, text }));
export const questions = () =>
  Object.fromEntries(routes.map(({ id, task }) => [id, task]));
