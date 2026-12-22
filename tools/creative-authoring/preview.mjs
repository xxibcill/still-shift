import assert from "node:assert/strict";
import { join } from "node:path";
import { run } from "./runtime.mjs";

export function probe(file) {
  return JSON.parse(
    run("ffprobe", "-v", "error", "-show_streams", "-of", "json", file),
  ).streams;
}

// The one sound format that every tool here reads and joins.
export const isPcm48 = ([stream, ...rest]) =>
  !rest.length &&
  stream?.codec_name === "pcm_s16le" &&
  stream.sample_rate === "48000" &&
  [1, 2].includes(stream.channels);

export function checkStreams(streams, { frames, fps, audio }) {
  assert.equal(streams.length, audio ? 2 : 1);
  const [video, sound] = streams;
  assert.equal(video.codec_name, "h264");
  assert.equal(+video.nb_frames, frames);
  assert.equal(video.r_frame_rate, fps + "/1");
  if (audio) {
    assert.equal(sound.codec_name, "aac");
    assert.equal(sound.sample_rate, "48000");
  }
  assert.ok(
    streams.every(
      (s) =>
        +s.start_time === 0 && Math.abs(+s.duration - frames / fps) <= 0.001,
    ),
    "delivery clock mismatch",
  );
}

// How a job's window of its WAV is cut and encoded. It lives here because the
// delivery key hashes this file, so a change also retires finished previews.
export const jobSound = (file, first, count) => ({
  file,
  bitrate: "192k",
  filter: `atrim=start_sample=${first}:end_sample=${first + count},asetpts=PTS-STARTPTS`,
});

export function encodePreview(dir, file, options) {
  const { fps, audio } = options;
  const audioArgs = audio
    ? [
        "-i",
        audio.file,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        ...(audio.filter ? ["-af", audio.filter] : []),
        "-c:a",
        "aac",
        "-b:a",
        audio.bitrate,
      ]
    : ["-an"];
  run(
    "ffmpeg",
    "-v",
    "error",
    "-nostdin",
    "-xerror",
    "-n",
    "-framerate",
    String(fps),
    "-i",
    join(dir, "frame_%06d.png"),
    ...audioArgs,
    "-vf",
    "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-c:v",
    "libx264",
    "-threads",
    "2",
    "-crf",
    "15",
    "-movflags",
    "+faststart",
    file,
  );
  checkStreams(probe(file), options);
  run(
    "ffmpeg",
    "-nostdin",
    "-v",
    "error",
    "-xerror",
    "-i",
    file,
    "-f",
    "null",
    "-",
  );
}
