# PR 106 verification, 2026-12-22

[Review](https://github.com/xxibcill/still-shift/pull/106#pullrequestreview-6445272673)
against `0aa57c95`. The last code change is `a67b8138`. All verification
ran locally. Runtime and integration tests exercised the unchanged core
while the authoring changes were in progress.

## Authoring checks

- With the pinned vault and Node 22.23.1, all 58 tests in
  `node --test tools/creative-authoring/*.test.mjs` passed. The original
  review needed a rerun with `V` set. The isolated queue recovery test
  passed with Python 3.12.11 after the sandbox denied process inspection.
- A fresh copy of the three example inputs passed preflight. The historical
  project passed read-only audit. The comparison recovery test matched
  166 native frames and both deliveries and rejected three damaged copies.
- The first two guarded encode attempts returned BUSY. Once admitted,
  encoding from copied project and comparison frames and two existing
  benchmark sequences reproduced seven files byte for byte. A separate
  guarded passage check matched all five movies and five contact sheets,
  accepted reuse and rejected a replaced mobile sheet.
- Stream checks passed for 39 existing MP4s. The frozen benchmark verifier
  passed 36 clips, 4,860 frames and 24 edit ranges. New review imports used
  synthetic responses. No approved batch or review key changed. These
  checks do not establish viewer acceptance or listening quality.

## Repository checks

- `pnpm check:runtime` verified the pinned toolchain and passed 376 runtime
  tests. Integration stopped the aggregate gate with 415 of 449 passing.
  The separate soundtrack Python environment was missing for 31 failures.
  Three depth protocol tests reached their five-second limit.
- After `pnpm soundtrack:setup`, the two affected integration files passed
  all 38 tests with unchanged limits. The remaining stages ran separately.
  `pnpm test:depth` passed 14 tests and `pnpm test:browser:smoke` passed.
  This was a staged completion of the runtime tier.
- `pnpm check:fast` passed, including all 5,185 tests in 494 files.
  The release and full benchmark gates were outside this review.
