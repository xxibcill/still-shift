import process from "node:process";
// Fixture adapter for one reviewed procedural score. Refuse any other source.
// Prepare PCM only. Encoding, mux and AV checks belong to the leased job.
import assert from "node:assert/strict";
import { copyFileSync, constants, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { digest, hash, run, read, write } from "./runtime.mjs";
const [folder, score, voice, radio] = process.argv.slice(2);
const root = resolve(folder);
const source = readFileSync(score, "utf8");
assert.equal(
  hash(source),
  "208f8fa7476c1851c819d81d54554afd45d5d062466f0e544db2b74f5cec7167",
);
assert.equal(
  digest(voice),
  "2d21ed8be9d372895be17dd97b025b6794d6dccd1f2b64e5a6d962e16a6c0739",
);
assert.equal(
  digest(radio),
  "f7ecb1565af87fa5fdd092de990617e580e3746364dfdb37de5a92f6c051196b",
);
copyFileSync(radio, join(root, "step.wav"), constants.COPYFILE_EXCL);
const mute = read(join(root, "turn/map.json")).mute;
assert.equal(mute.bus, "addedBeat");
const off = mute.start * 48,
  on = mute.resume * 48;
// Split percussion before the original nonlinear mix. Always advance the
// generators (including noise) so moving a sweep cannot change later notes.
const adapter =
  source
    .replace("'/tmp/kt3.f32'", "process.argv[2]")
    .replace("'/tmp/kt3mix.f32'", "process.argv[3]")
    .replace(
      "function put(",
      `const beat=new Float32Array(2*N),speech=new Float32Array(N);
function percussion(...args){put(...args,beat)}
function put(`,
    )
    .replace("pan,gen){", "pan,gen,bus=out){")
    .replaceAll("out[j*2", "bus[j*2")
    .replace(/(function (?:kick|hat|clap)\(.*?\{.*?)put\(/g, "$1percussion(")
    .replace(
      "sweep(a,.245,1.4)",
      "sweep(a===5.095?Number(process.argv[4])/sr:a,.245,1.4)",
    )
    .replace(
      "let rms=.02",
      `beat.fill(0,${off}*2,${on}*2)
for(let i=0;i<beat.length;i++)out[i]+=beat[i]
fs.writeFileSync(process.argv[3]+'.beat',Buffer.from(beat.buffer))
let rms=.02`,
    )
    .replace("for(let j=2*i;", "speech[i]=v;for(let j=2*i;") +
  "\nfs.writeFileSync(process.argv[3]+'.speech',Buffer.from(speech.buffer))\n";
assert.equal(adapter.match(/percussion\(a,/g)?.length, 3);
const script = join(root, "score-adapter.cjs");
writeFileSync(script, adapter, { flag: "wx" });
const receipts = {};
for (const id of ["loop", "timing"]) {
  const plan = read(join(root, id, "map.json"));
  const end = plan.map.find((c) => c.id === "stress-2").sfxEndSample;
  const file = join(root, id + ".f32");
  run(process.execPath, script, resolve(voice), file, String(end));
  const beat = readFileSync(file + ".beat");
  const active = (a, b) => beat.subarray(a * 8, b * 8).some((x) => x !== 0);
  assert.ok(
    active(off - 12000, off) && !active(off, on) && active(on, on + 400),
  );
  receipts[id] = {
    sha256: digest(file),
    speech: digest(file + ".speech"),
    beat: digest(file + ".beat"),
    sweepEnd: end,
  };
}
for (const field of ["speech", "beat"])
  assert.equal(receipts.loop[field], receipts.timing[field]);
const a = readFileSync(join(root, "loop.f32")),
  b = readFileSync(join(root, "timing.f32"));
assert.equal(a.length, 20 * 48000 * 8);
assert.notDeepEqual(a, b);
assert.ok(
  a
    .subarray(0, (receipts.loop.sweepEnd - 11760) * 8)
    .equals(b.subarray(0, (receipts.loop.sweepEnd - 11760) * 8)),
);
assert.ok(
  a
    .subarray(receipts.timing.sweepEnd * 8)
    .equals(b.subarray(receipts.timing.sweepEnd * 8)),
);
write(join(root, "audio.json"), {
  score: hash(source),
  voice: digest(voice),
  radio: digest(radio),
  mute,
  receipts,
});
