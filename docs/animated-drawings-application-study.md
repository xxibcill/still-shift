# Applying Animated Drawings ideas to Still Shift

**Reviewed:** 2026-10-09. **Checkout:** `main` at `bd0197cd`, with existing release edits preserved. This is an application study and recommendation, not an implementation commitment. No code changed or animation was rendered in this session.

## Current foundation

CE14 is merged. Native `composition-1` already supports textured alpha-outline meshes, animated puppet pins, stiff regions, local overlap ordering, expressions/drivers, and Canvas/WebGL rendering. The delivered examples bend an arm, squash a house and attach a hand to a moving prop. Our solver is deterministic rigid moving least squares; Animated Drawings uses ARAP. Reuse the existing solver and export pipeline for an initial application. [Puppet authoring](./story-acting.md#native-composition-puppet-acting), [working examples](../examples/composition/12-puppet-acting/README.md), [CE14 decisions and evidence](./composition-ce14-plan.md).

Animated Drawings separates a textured mesh, skeleton, deformation solver and motion retargeter. It transfers projected bone directions while retaining drawing bone lengths. These separations are useful above our existing puppet effect. [Upstream animation object and rig](https://github.com/facebookresearch/AnimatedDrawings/blob/b859684857519c7424da51a0b0862fbd1fd258f4/animated_drawings/model/animated_drawing.py#L47-L258).

## Recommended applications

| Application                             | What Still Shift has                                                 | Useful addition or authoring practice                                                                                                                                             |
| --------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Continuous character gestures           | Animated pins and textured deformation                               | Use one prepared cutout for bounded bends and gestures; retain alternate pose artwork for major silhouette or view changes.                                                       |
| Reusable character rigs                 | Indexed rest/target pins                                             | Add named joints, parent relationships, original bone lengths and a mapping to pin indices in an authoring layer.                                                                 |
| Actions transferable between characters | Pin keys, drivers, expressions and existing pose-based story actions | Define bounded skeletal gesture recipes, then produce pin tracks using each character's proportions and cue timing.                                                               |
| Stable face and torso                   | Starch regions and support pins                                      | Declare protected regions in each prepared character rig and evaluate their appearance during motion.                                                                             |
| Hands interacting with objects          | Attach-constrained helper and pin drivers                            | Reuse the existing prop-follow pattern; coordinate conversion must follow the puppet's local space.                                                                               |
| Automatic preparation                   | Supplied alpha artwork and manually authored rest pins               | Consider optional joint suggestions and correction only after measuring repeated rigging effort. Automatic image segmentation and pose inference are additional preparation work. |

The highest-value new layer is the reusable **rig plus action authoring**. It should lower into existing `composition-1` pin tracks, retaining deterministic evaluation and the established renderer. Existing story actions currently expand to named image poses; they do not already perform skeletal motion retargeting. [Pose-action implementation](../packages/renderer-core/src/character-actions.ts), [native puppet contract](../packages/scene-contract/src/composition/mesh-effects.ts).

## First proof to try

The rig should evaluate bone-angle and root tracks at the requested time, then compute joint positions. Retaining bone lengths at keyed endpoints alone is insufficient: interpolating joint coordinates directly can shorten a limb between those endpoints. Existing scalar expressions support trigonometry, so an authoring helper can compile angle-based motion into the existing evaluator. [Expression evaluator](../packages/renderer-core/src/composition/evaluate/evaluate.ts), [point authoring](./story-acting.md#native-composition-puppet-acting).

Start from the delivered arm/prop examples and supplied cutout artwork. Author one short explanatory gesture, such as raising a hand to indicate a labeled object and returning to rest. Try the same motion on a second character with different proportions using only its rig definition and timing adjustments.

Assess whether the action reads clearly, the face remains stable, the hand reaches its intended object, and the reuse reduces authoring/repair effort. When implementing that proof, preserve exact pin targeting, triangle-flip diagnostics, reverse-seek behavior and the affected preview/export checks. Current CE14 evidence establishes the foundation; this session establishes no new visual or productivity result.

## Later motion transfer

BVH import and mixed front/side projections become useful if a named production shot requires full-body movement. Animated Drawings chooses frontal or sagittal projection separately for configured body groups. A Still Shift importer would also need skeleton mapping, source-clock sampling, root/foot placement, and overlap handling. [Upstream motion retargeter](https://github.com/facebookresearch/AnimatedDrawings/blob/b859684857519c7424da51a0b0862fbd1fd258f4/animated_drawings/model/retargeter.py).

Our overlap effect uses bounded circular source regions, whereas the upstream character assigns triangles to bones and depth-driven body groups. These are different ordering representations. A raw upstream skeleton also includes coincident root/hip nodes; Still Shift requires distinct rest pins, so import must map semantic joints to an appropriate distinct set of material handles. [Local region/pin rules](./story-acting.md#native-composition-puppet-acting), [upstream rig generation](https://github.com/facebookresearch/AnimatedDrawings/blob/b859684857519c7424da51a0b0862fbd1fd258f4/examples/image_to_annotations.py#L121-L137).

This recommendation leaves the active release and production priorities unchanged. Choose a required explanatory shot before scheduling additional rigging or motion-import work. [Active roadmap](../ROADMAP.md).
