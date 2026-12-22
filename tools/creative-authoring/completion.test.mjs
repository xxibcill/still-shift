import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { stageKeys } from "./project.mjs";
import { digest, load, read, write } from "./runtime.mjs";

const vault = process.env.V;
const { motion: m, pin } = await load(vault);

// Both stages are seeded before the worker starts, so it draws and encodes
// nothing. It still runs every binding check up to the completion record.
for (const version of [1, 2])
  test(`the worker completes an unchanged version ${version} project`, (t) => {
    const root = mkdtempSync(join(tmpdir(), "completion-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const id = "still",
      at = (...names) => join(root, id, ...names);
    const runner = (action, ...rest) =>
      execFileSync(
        process.execPath,
        [join(import.meta.dirname, "runner.mjs"), action, vault, root, ...rest],
        {
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, RENDER_GUARD_YIELD_TOKEN: "no-picture-work" },
        },
      );
    mkdirSync(at());
    const size = { width: 64, height: 36 };
    write(
      at("composition.json"),
      m.comp({ id, ...size, fps: 30, frames: 1 }, (c) => {
        c.add(m.solid("square", { size: [8, 8], color: "#345678" }).at(4, 4));
      }),
    );
    const job = {
      id,
      composition: digest(at("composition.json")),
      first: 0,
      frames: 1,
      fps: 30,
      format: "png",
      audio: null,
      cues: [],
    };
    write(join(root, "project.json"), { version, pin, jobs: [job] });
    const { fingerprint } = JSON.parse(runner("check"));

    const { tools, ...spec } = read(join(root, "source-map.json"));
    const keys = stageKeys(spec, tools, id, fingerprint);
    const name = "frame_000000.png";
    for (const dir of ["frames", "proof"]) mkdirSync(at(dir));
    writeFileSync(at("frames", name), "seeded");
    write(at("frames/input.json"), {
      fingerprint: keys.frames,
      hash: job.composition,
      files: [[name, digest(at("frames", name))]],
    });
    writeFileSync(at("proof/preview.png"), "seeded");
    write(at("proof/verified.json"), {
      fingerprint: keys.proof,
      frames: digest(at("frames/input.json")),
      output: digest(at("proof/preview.png")),
    });

    assert.match(runner("render", fingerprint), /Verified project/);
    assert.ok(!existsSync(join(root, "diagnostic.json")));
    assert.equal(read(join(root, "complete.json")).fingerprint, fingerprint);
    assert.equal(JSON.parse(runner("check")).complete, true);
  });
