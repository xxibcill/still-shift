# Next Still Shift release

**Status:** notes for the release after `0.2.0`. The version is not chosen, and
nothing here is approved for publication. Each change that affects existing users
adds its note here; the release candidate moves them into its own notes file. Only
changes recorded so far are listed, so compare with `git log` before a release.

## Changes that affect existing work

### Film grain: `stylize.grain` 2.0.0

Film grain is new. It is shaped noise that follows the picture's brightness, leaves
transparent areas alone and does not repeat, with new `size`, `chroma`, `response`
and `bandpass` controls. It replaces 1.0.0; the old look is not available.

- **Every scene with grain looks different.** Existing documents still validate.
- **`amount` means something else.** In native compositions the same value is about
  three times weaker in the midtones, and weaker still in shadows and highlights.
  Multiply it by about 3 for a similar midtone strength.
- **Commerce, story and cinematic scenes** are adjusted for you: midtones keep about
  the old strength, shadows get about two thirds of it and near-white about a third.
- **Old captured exports are rejected** with `comp-effect-version`. Render them again.
- **Motion blur** no longer averages grain away: one pattern is held for the exposure.
  Grain on a 3D layer or inside a moving precomp still moves and blurs with it, so put
  grain on a full-frame adjustment layer.
- **Grain takes longer to render,** most of all on Canvas, with motion blur, or with a
  large `size` together with `bandpass`, `chroma` and a fractional `evolution`.

See [film grain](./composition-reference.md#film-grain-stylizegrain-200).
