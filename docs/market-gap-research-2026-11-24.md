# Market gap research: open-source landscape and an engine-fit gap

**Recorded:** 2026-11-24
**Status:** Research and recommendation only. No source changed, nothing
rendered, no comparison run. Scheduling is an owner decision: the
[active roadmap](../ROADMAP.md) orders MS0 → MS1 → MS1N → MS2 → MS3 and admits
new work only for a named production problem.

## Question

Which need do faceless-video creators have that open-source tools leave
unmet, and that the existing Still Shift engine is well placed to fill?

## Landscape (GitHub API, 2026-11-24)

| Group                      | Projects (stars, license)                                                                                                                                       | What they lack relative to Still Shift                                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Programmatic video engines | Remotion (75k, source-available), Motion Canvas (20k, MIT), Revideo (4k, MIT), HyperFrames (89k, Apache-2.0), MotionRender / Headless Motion (new, MIT)         | Web/CSS/canvas rendering; no depth camera, layered planes, puppet/mesh warp or still-image treatment selection. One Remotion tutorial notes it "has no sort of camera settings". |
| Still-image animation      | DepthFlow (1.6k, AGPL-3.0), parallax-maker (113, AGPL-3.0), Parallax Anything (2, Apache-2.0), 3d-ken-burns (research), AnimatedDrawings (12.8k, MIT, archived) | Single-purpose tools. No narration timing, no shot planning, no variety across a video. DepthFlow uses displacement only.                                                        |
| Faceless pipelines         | MoneyPrinterTurbo (145k, MIT), OpenMontage (83k, AGPL-3.0), Automated-Video-Generator (MIT), faceless-video-pipeline (MIT)                                      | Stills get a 2D Ken Burns move or are replaced by stock footage. No layered parallax and no content-aware motion choice.                                                         |

AGPL code (DepthFlow, OpenMontage, parallax-maker) cannot be incorporated into
the GPL-3.0-only package without licensing consequences. Use these projects as
comparison baselines only.

## Demand signals

1. **Monetization pressure against templated slideshows.** YouTube renamed
   "repetitious content" to "inauthentic content" on 2025-07-15. The new name
   covers mass-produced, templated content with "little to no variation across
   videos". Secondary sources report renewed enforcement in January 2026 and
   reported a restructured spam policy in mid-2026. These are creator-tool
   blogs; YouTube's own documentation was not checked. The policy wording they
   quote allows monetization when viewers "can clearly tell that content on
   your channel differs from video to video".
2. **Sameness is the top-reacted open issue in an 83k-star agentic video
   project.** OpenMontage #202 is titled "Every AI-generated video looks the
   same". It describes how stock scene catalogs make unrelated videos
   indistinguishable.
3. **Static stills read as generated video.** A September 2026 feature request
   in a faceless pipeline calls unanimated stills "the most recognisable tell".
   It calls animating stills the biggest perceived-quality gain per hour of
   work, and asks for varied motion rather than one repeated move. Source:
   rlatksk/faceless#16.
4. **AI video is used selectively because of its cost.** Cost guides recommend
   buying AI B-roll by the month (Kling, Veo 3.1 Lite or Flow) for limited
   seconds per finished minute. Stills and graphics carry the rest of the
   video. This matches the Still Shift
   [product positioning](./product-positioning.md).
5. **Agent-first engines are the growth area.** HyperFrames, MotionRender,
   Headless Motion and Valle all target AI agents. OpenMontage has open
   requests for an MCP server and an explainer mode.

## Where Still Shift stands

- **Already built:** nine cinematic camera moves (Layered Parallax, Threshold
  Push, Lateral Track, Foreground Reveal, Rising Vista, Curved Approach, Detail
  to World, Focus Handoff, Dolly-Zoom Tension), with coverage, framing and
  plane-separation safety checks. Also built: native 2.5D cameras, depth of
  field, lighting, mesh warp and puppet pins, procedural motion, narration cue
  timing, beat plans, batch rendering and Depth Anything V2 Small depth
  preparation.
- **The gap inside the engine:** the cinematic moves need hand-prepared planes
  and subject geometry. The automatic route,
  `animate --preset auto`, picks one of three depth presets by checksum and
  seed. The editorial presets do not identify panels or objects. The
  [cinematic implementation notes](./cinematic-parallax-implementation.md) list
  arbitrary single-image segmentation and automatic background reconstruction
  as unsupported.

The strongest motion vocabulary therefore cannot run unattended on a flat
image, and unattended operation is what the market and the product goal need.

## Recommended gap: automatic shot director for flat stills

The director takes a flat image and a narration beat. It prepares layered
planes, chooses a fitting move from the existing vocabulary, and keeps
variation across the whole video. Its output is ordinary cinematic scene or
`composition-1` JSON, so rendering, safety checks, caching, export and Lab
inspection stay unchanged.

| Slice                      | Scope                                                                                                                                                                                                                                                         | Evidence of done                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G0 Baseline                | 20–30 representative owner stills. Render each with `animate --preset auto`, DepthFlow and Parallax Anything (as external baselines, not dependencies).                                                                                                       | Defect tally (edge stretch, holes, subject warping) and timing per tool. The positioning doc requires this comparison before any superiority claim.                           |
| G1 Plane preparation       | A worker beside `services/depth-worker`: subject/foreground masks, background inpainting behind removed subjects, per-plane depth. It emits a cinematic scene accepted by the existing adapter, using the same content-addressed cache and manifest contract. | G0 images prepare unattended. The existing coverage and plane-separation checks pass or reject with located causes. Every rejection falls back to a valid 2D or depth render. |
| G2 Move selection          | Replace checksum `auto` with measured features: subject size and position, depth range, free travel space, safety-check results and the beat's intent and intensity.                                                                                          | The choice and its reasons are recorded in the result JSON. The selection is deterministic for the same inputs.                                                               |
| G3 Variety budget          | Across a shot list or passage: no adjacent repeat of a move or direction, limited reuse per video, and a report of the move and direction distribution, comparable across videos.                                                                             | Batch and passage accept a director preset. The report flags templated runs.                                                                                                  |
| G4 (optional) Local motion | Procedural or mesh-warp motion on segmented regions such as sky, water or fabric, using existing procedural fields and CE14 mesh warp.                                                                                                                        | Only if G0–G3 review shows camera-only motion is insufficient.                                                                                                                |

**Model licensing to verify before G1:** candidate models are SAM 2
(Apache-2.0), BiRefNet (MIT) and LaMa (Apache-2.0). Depth Anything V2 Small is
Apache-2.0, but the larger Depth Anything V2 checkpoints carry non-commercial
terms. Follow the depth worker's pattern: download weights at runtime and ship
no weights in the npm archive.

**Acceptance:** software checks establish technical validity only. Human visual
review of the G0 set decides whether the director's output is better, as
required by the repository rules.

## Other gaps considered

| Gap                                                              | Fit                                                             | Why not first                                                                                           |
| ---------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| MCP/agent interface (validate, preview frame, render, lint)      | High; JSON schema and lint exist.                               | Distribution rather than a capability gap. It becomes more valuable once the director exists to expose. |
| AI-clip look matching (Flow, Kling and Veo clips next to stills) | High; already planned as [CGA](./color-grading-engine-plan.md). | Already awaiting owner approval. Complements the director.                                              |
| Script-to-video automation (topic → script → TTS → stock)        | Low; crowded and commodity.                                     | MoneyPrinterTurbo and OpenMontage own this space; the market criticizes their visual sameness.          |

## Sources

- YouTube policy summaries: [Medium](https://mateostarcevicfilipovic.medium.com/youtube-quietly-demonetizes-faceless-ai-channels-since-july-2025-30b3d2daaf2e), [ytgrowth](https://ytgrowth.io/blog/youtube-ai-policy), [channelterminated](https://channelterminated.com/demonetized/inauthentic-content/), [nofacetube](https://nofacetube.com/guides/youtube-inauthentic-content-policy/)
- [OpenMontage #202](https://github.com/OpenMontageInc/OpenMontage/issues/202)
- [rlatksk/faceless#16](https://github.com/rlatksk/faceless/issues/16)
- Cost: [aliteq](https://aliteq.com/best-ai-video-generator-for-faceless-youtube), [higgsfield](https://higgsfield.ai/blog/ai-video-generators-faceless-youtube-2026)
- Remotion camera limit: [sozai transcript](https://sozai.app/transcript/full-remotion-tutorial-motion-graphics/)
- Repositories: [DepthFlow](https://github.com/BrokenSource/DepthFlow), [Parallax Anything](https://github.com/working-codes-demo/parallax-anything), [MoneyPrinterTurbo](https://github.com/harry0703/MoneyPrinterTurbo), [OpenMontage](https://github.com/OpenMontageInc/OpenMontage), [HyperFrames](https://github.com/heygen-com/hyperframes), [MotionRender](https://github.com/hameedsk381/motionrender), [Headless Motion](https://github.com/richardsondx/headless-motion)
