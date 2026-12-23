/**
 * Owner review page for film grain 2.0.0 (film grain plan, slice G6).
 *
 *   node --import tsx scripts/composition/film-grain-review.ts [output folder]
 *
 * Writes lossless stills and short clips of 1.0.0 and 2.0.0 grain, plus
 * `index.html` to compare any two side by side. 2.0.0 uses the renderer's own
 * kernel. 1.0.0 is reproduced from the code it replaced (commit b1f6b5a2).
 * The motion clips blend eight moments per frame and then add grain, as an
 * adjustment layer over a motion-blurred shot does.
 *
 * The page only shows the choices. The look is accepted by a person.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from "node:worker_threads";
import { seededRandom } from "../../packages/renderer-core/src/commerce-effect-motion.ts";
import {
  applyFilmGrain,
  filmGrainPlan,
  type FilmGrainParams,
} from "../../packages/renderer-core/src/composition/render/film-grain.ts";

const root = resolve(import.meta.dirname, "../..");
const WIDTH = 960,
  HEIGHT = 540,
  FRAMES = 72,
  FPS = 24,
  SAMPLES = 8,
  PAN = 3;

type Look =
  | { version: 0 }
  | { version: 1; amount: number }
  | { version: 2; params: Partial<FilmGrainParams> };

const looks: { id: string; name: string; look: Look; motion?: true }[] = [
  { id: "none", name: "No grain", look: { version: 0 }, motion: true },
  {
    id: "old",
    name: "Old 1.0.0, amount 0.045",
    look: { version: 1, amount: 0.045 },
    motion: true,
  },
  {
    id: "new",
    name: "New 2.0.0, amount 0.045 (as built)",
    look: { version: 2, params: { amount: 0.045 } },
    motion: true,
  },
  {
    id: "x3",
    name: "New 2.0.0, boosted ×3 (0.135)",
    look: { version: 2, params: { amount: 0.135 } },
    motion: true,
  },
  {
    id: "fine",
    name: "×3, size 0.5",
    look: { version: 2, params: { amount: 0.135, size: 0.5 } },
    motion: true,
  },
  {
    id: "flat",
    name: "×3, flat curve",
    look: { version: 2, params: { amount: 0.135, response: 0 } },
  },
  {
    id: "print",
    name: "×3, print curve",
    look: { version: 2, params: { amount: 0.135, response: 2 } },
  },
  {
    id: "size2",
    name: "×3, size 2",
    look: { version: 2, params: { amount: 0.135, size: 2 } },
    motion: true,
  },
  {
    id: "size4",
    name: "×3, size 4",
    look: { version: 2, params: { amount: 0.135, size: 4 } },
  },
  {
    id: "band",
    name: "×3, size 2, band-pass 1",
    look: { version: 2, params: { amount: 0.135, size: 2, bandpass: 1 } },
  },
  {
    id: "chroma",
    name: "×3, chroma 0.5",
    look: { version: 2, params: { amount: 0.135, chroma: 0.5 } },
  },
  {
    id: "strong",
    name: "New 2.0.0, amount 0.4",
    look: { version: 2, params: { amount: 0.4 } },
  },
];
const scenes = [
  { id: "gradient", name: "Gradient" },
  {
    id: "dark",
    name: "Dark scene",
    file: "assets/generated/preset-demos/conservation-studio.png",
    filter: "lutrgb=r=val*0.34:g=val*0.34:b=val*0.38",
  },
  {
    id: "bright",
    name: "Bright scene",
    file: "assets/ecommerce-motion/beauty-editorial-v1.png",
    filter: "null",
  },
];
const MOTION_FILE = "assets/generated/preset-demos/highland-valley.png";

function decode(file: string, width: number, height: number, filter: string) {
  return new Uint8Array(
    execFileSync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-i",
        join(root, file),
        "-vf",
        `scale=${width}:${height}:force_original_aspect_ratio=increase:flags=lanczos,crop=${width}:${height},format=rgba,${filter}`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "pipe:1",
      ],
      { maxBuffer: 1 << 28 },
    ),
  );
}

function gradient() {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0, p = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++, p += 4) {
      const v = Math.round((255 * x) / (WIDTH - 1));
      const warm = y >= HEIGHT / 2;
      pixels[p] = v;
      pixels[p + 1] = warm ? Math.round(v * 0.8) : v;
      pixels[p + 2] = warm ? Math.round(v * 0.55) : v;
      pixels[p + 3] = 255;
    }
  return pixels;
}

/** 1.0.0: black or white specks at a random opacity, on a repeated tile. */
function applyOldGrain(pixels: Uint8Array, amount: number, frame: number) {
  const random = seededRandom(37 + frame * 7919);
  const tile = new Uint8Array(OLD_TILE * OLD_TILE * 2);
  for (let i = 0; i < tile.length; i += 2) {
    tile[i] = random() < 0.5 ? 0 : 255;
    tile[i + 1] = Math.round(random() * amount * 255);
  }
  for (let y = 0, p = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++, p += 4) {
      const t = ((y % OLD_TILE) * OLD_TILE + (x % OLD_TILE)) * 2,
        alpha = tile[t + 1]! / 255;
      for (let c = 0; c < 3; c++)
        pixels[p + c] = Math.round(
          pixels[p + c]! * (1 - alpha) + tile[t]! * alpha,
        );
    }
}
const OLD_TILE = 128;

function withLook(source: Uint8Array, look: Look, frame: number) {
  const pixels = source.slice();
  if (look.version === 1) applyOldGrain(pixels, look.amount, frame);
  if (look.version === 2)
    applyFilmGrain(
      filmGrainPlan({
        amount: 0,
        seed: 37,
        evolution: frame,
        size: 1,
        chroma: 0,
        response: 1,
        bandpass: 0,
        ...look.params,
      }),
      pixels,
      WIDTH,
      HEIGHT,
    );
  return pixels;
}

/** Eight moments of a sideways pan, averaged over a 180° shutter. */
function movingFrame(wide: Uint8Array, wideWidth: number, frame: number) {
  const sums = new Uint32Array(WIDTH * HEIGHT * 4);
  for (let s = 0; s < SAMPLES; s++) {
    const shift = Math.round((frame + (s + 0.5) / SAMPLES / 2) * PAN);
    for (let y = 0, p = 0; y < HEIGHT; y++) {
      let q = (y * wideWidth + shift) * 4;
      for (let i = 0; i < WIDTH * 4; i++) sums[p++]! += wide[q++]!;
    }
  }
  return Uint8Array.from(sums, (value) => Math.round(value / SAMPLES));
}

async function encode(
  args: string[],
  write: (end: NodeJS.WritableStream) => Promise<void>,
) {
  const child = spawn("ffmpeg", ["-v", "error", "-y", ...args], {
    stdio: ["pipe", "inherit", "inherit"],
  });
  const done = new Promise<void>((ok, fail) =>
    child
      .on("error", fail)
      .on("close", (code) =>
        code ? fail(Error(`ffmpeg exited with ${code}`)) : ok(),
      ),
  );
  await write(child.stdin);
  child.stdin.end();
  await done;
}
const put = (stream: NodeJS.WritableStream, bytes: Uint8Array) =>
  new Promise<void>((ok) =>
    stream.write(bytes) ? ok() : stream.once("drain", () => ok()),
  );
const raw = ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${WIDTH}x${HEIGHT}`];

type Job = { output: string; look: string; scene: string };
async function runJob({ output, look: id, scene: sceneId }: Job) {
  const { look } = looks.find((entry) => entry.id === id)!;
  if (sceneId === "motion") {
    const wideWidth = WIDTH + PAN * (FRAMES + 1);
    const wide = decode(MOTION_FILE, wideWidth, HEIGHT, "null");
    await encode(
      [
        ...raw,
        "-r",
        String(FPS),
        "-i",
        "pipe:0",
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-threads",
        "2",
        "-crf",
        "8",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        join(output, `motion-${id}.mp4`),
      ],
      async (stream) => {
        for (let frame = 0; frame < FRAMES; frame++)
          await put(
            stream,
            withLook(movingFrame(wide, wideWidth, frame), look, frame),
          );
      },
    );
    return;
  }
  const scene = scenes.find((entry) => entry.id === sceneId)!;
  const source = scene.file
    ? decode(scene.file, WIDTH, HEIGHT, scene.filter!)
    : gradient();
  await encode(
    [
      ...raw,
      "-i",
      "pipe:0",
      "-frames:v",
      "1",
      "-pix_fmt",
      "rgb24",
      join(output, `${sceneId}-${id}.png`),
    ],
    (stream) => put(stream, withLook(source, look, 12)),
  );
}

const page = () => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Film grain review</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;background:#161616;color:#eee;font:15px/1.5 system-ui,sans-serif}
main{max-width:1960px;margin:auto;padding:24px}h1{font-size:22px;margin:0 0 4px}p{margin:0 0 16px;color:#bbb;max-width:75ch}
.bar{display:flex;flex-wrap:wrap;gap:8px 20px;margin-bottom:16px;align-items:center}
.bar div{display:flex;gap:6px;align-items:center}
button,select{font:inherit;color:#eee;background:#2a2a2a;border:1px solid #555;border-radius:6px;padding:6px 12px;cursor:pointer}
button[aria-pressed=true]{background:#eee;color:#111}
:focus-visible{outline:2px solid #7bf;outline-offset:2px}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:16px}
figure{margin:0;min-width:0}figcaption{margin-bottom:8px}select{width:100%}
.view{overflow:auto;aspect-ratio:16/9;background:#000;max-width:960px}
.view>*{display:block;width:calc(960px*var(--zoom,1));max-width:none;image-rendering:pixelated}
</style>
<main><h1>Film grain review</h1>
<p>Pick a scene, then compare any two looks at actual pixel size. Both sides scroll together. Look at 100% first; grain disappears when a picture is shrunk.</p>
<div class="bar"><div id="scenes" role="group" aria-label="Scene"></div><div id="zoom" role="group" aria-label="Zoom"></div></div>
<div class="pair"><figure><figcaption><select aria-label="Left look"></select></figcaption><div class="view"></div></figure>
<figure><figcaption><select aria-label="Right look"></select></figcaption><div class="view"></div></figure></div></main>
<script>
const looks=${JSON.stringify(looks.map(({ id, name, motion }) => ({ id, name, motion: !!motion })))};
const scenes=${JSON.stringify([...scenes.map(({ id, name }) => ({ id, name })), { id: "motion", name: "Moving shot with motion blur" }])};
const state={scene:"dark",zoom:1,looks:["old","new"]};
const views=[...document.querySelectorAll(".view")],picks=[...document.querySelectorAll("select")];
const group=(id,items,key)=>{const box=document.getElementById(id);for(const [value,name] of items){const b=document.createElement("button");b.textContent=name;b.onclick=()=>{state[key]=value;draw()};b.dataset.value=value;box.append(b)}return()=>{for(const b of box.children)b.setAttribute("aria-pressed",b.dataset.value===String(state[key]))}};
const marks=[group("scenes",scenes.map(s=>[s.id,s.name]),"scene"),group("zoom",[[1,"100%"],[2,"200%"],[4,"400%"]],"zoom")];
function draw(){marks.forEach(f=>f());const motion=state.scene==="motion";
views.forEach((view,i)=>{const available=looks.filter(l=>!motion||l.motion);if(!available.some(l=>l.id===state.looks[i]))state.looks[i]=i?"x3":"old";
picks[i].replaceChildren(...available.map(l=>new Option(l.name,l.id,false,l.id===state.looks[i])));
const src=(motion?"motion-":state.scene+"-")+state.looks[i]+(motion?".mp4":".png");
view.style.setProperty("--zoom",state.zoom);
if(view.dataset.src!==src){view.dataset.src=src;const el=document.createElement(motion?"video":"img");el.src=src;if(motion){el.muted=el.loop=el.playsInline=true}else el.alt=state.scene+", "+state.looks[i];view.replaceChildren(el)}});
if(motion){const v=views.map(x=>x.firstChild);Promise.all(v.map(x=>x.readyState>2?0:new Promise(r=>x.oncanplay=r))).then(()=>v.forEach(x=>{x.currentTime=0;x.play()}))}}
picks.forEach((p,i)=>p.onchange=()=>{state.looks[i]=p.value;draw()});
views.forEach((v,i)=>v.onscroll=()=>{const o=views[1-i];if(o.scrollLeft!==v.scrollLeft)o.scrollLeft=v.scrollLeft;if(o.scrollTop!==v.scrollTop)o.scrollTop=v.scrollTop});
draw();
</script></html>
`;

if (isMainThread) {
  const output = resolve(
    process.argv[2] ?? join(root, "benchmarks/results/film-grain-2-review"),
  );
  await mkdir(output, { recursive: true });
  const jobs: Job[] = [
    ...looks
      .filter((l) => l.motion)
      .map((l) => ({ output, look: l.id, scene: "motion" })),
    ...scenes.flatMap((s) =>
      looks.map((l) => ({ output, look: l.id, scene: s.id })),
    ),
  ];
  // Five workers keep the run short without taking over the machine.
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift())
        await new Promise<void>((ok, fail) => {
          const worker = new Worker(new URL(import.meta.url), {
            workerData: job,
          });
          worker
            .on("error", fail)
            .on("exit", (code) =>
              code ? fail(Error(`review worker exited with ${code}`)) : ok(),
            );
        });
    }),
  );
  await writeFile(join(output, "index.html"), page());
  console.log(join(output, "index.html"));
} else if (parentPort) await runJob(workerData as Job);
