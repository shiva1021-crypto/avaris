# MYBI Digital Homepage Lens — Antigravity Handoff

**Handoff date:** 29 November 2026  
**Project directory:** `D:\Digital Marketing web\avaris`  
**Current Git HEAD:** `e6fe637 feat: add interactive lens component with 3D model and navigation features`

## 1. Objective

Redesign only the existing MYBI Digital homepage around a premium, straight-on camera-lens navigation interface.

The interaction concept is informed by Steven.com's circular navigation behaviour, but the visual design must remain an original MYBI camera lens. Do not reproduce Steven.com's ring design.

The finished homepage should feel cinematic and tactile:

- A realistic custom camera lens is the main object.
- Four physical bezel sections act as navigation buttons.
- The real aperture starts closed.
- Hovering a bezel button presses it inward and opens the aperture smoothly.
- The selected destination preview fills the optical centre behind the aperture.
- Leaving the lens fades the preview away and closes the aperture.
- Final navigation labels will sit on the wide outer brushed-metal bezel.
- The logo and hamburger menu remain; the full top navigation bar is removed.
- No page transitions should be implemented until the homepage visual and interaction are approved.

## 2. Approved visual direction

- Straight, front-facing lens view; do not tilt the camera lens.
- Lens is slightly right of the full-page composition in the final layout.
- Premium black metal, fine concentric machining, silver bevels, screws and realistic optical glass.
- MYBI accents:
  - Burgundy: `#7B1D36`
  - Focus/highlight burgundy: `#9B2946`
  - Blue Slate: `#536878`
  - Alabaster: `#E5E4E2`
  - Onyx/black: `#0A0A0A`
- Optical reflections must be subtle and must not hide the preview.
- Current environment is a black void. Do not add a new generated background without approval.
- Preserve the existing MYBI logo, hamburger menu and existing routes.

## 3. New animated GLB

### Source file

`D:\Digital Marketing web\avaris\MYBI_Interactive_Lens_Animated.glb`

### Runtime copy

`public/assets/models/MYBI_Interactive_Lens_Animated.glb`

### Runtime URL

`/assets/models/MYBI_Interactive_Lens_Animated.glb`

### Inspected GLB structure

- File size: approximately 18.3 MB
- 35 nodes
- 34 meshes
- 18 materials
- Master node: `MYBI_Lens_Master`
- Four authored navigation meshes:
  - `Nav_Business`
  - `Nav_Brand`
  - `Nav_Wedding`
  - `Nav_Work`
- Eleven authored aperture blades:
  - `Iris_Blade_01` through `Iris_Blade_11`
- Each blade includes these morph targets:
  - `Aperture_Close`
  - `Aperture_Shut`
- Animation clips:
  - `Lens_Open` — approximately 1.03 seconds after normalization
  - `Lens_Close` — approximately 1.07 seconds after normalization

The open clip begins from the shut blade state and finishes open. The close clip returns the lens to the shut state. The clips also include a small authored master movement and focus-ring motion.

## 4. Work completed

### Part 1 — Animated GLB integration and closed default state

Completed and visually approved by the user.

- Replaced the old final GLB with `MYBI_Interactive_Lens_Animated.glb`.
- Removed the old procedural aperture implementation.
- Added animation-clip time normalization because `Lens_Close` was exported with non-zero global keyframe times.
- Created a Three.js `AnimationMixer` for the GLB.
- Forced all 11 blades to the authored shut state on initial load.
- Kept the lens perfectly front-facing.
- Temporarily disabled generated preview and label layers during the geometry check.
- Verified that the real closed iris appeared correctly in the homepage.

### Part 2 — Real bezel-button interaction and aperture animation

Completed and visually approved by the user.

- Uses the four real `Nav_*` GLB meshes as raycast targets.
- Added a 180 ms hover-intent delay to prevent accidental triggering.
- Added a subtle physical press effect by moving the hovered mesh inward by `0.012` local units.
- Added a burgundy emissive response to the active button.
- Hover opens the real Blender aperture using `Lens_Open`.
- Pointer leave closes it using `Lens_Close`.
- Added an animation state machine:
  - `closed`
  - `opening`
  - `open`
  - `closing`
- Added queued open/close handling so fast pointer movement does not snap the blades.
- Reduced-motion mode accelerates the authored animation rather than removing it.

### Part 3 — Circular destination preview and optical layers

Code is complete and the production build passes. This part still needs final visual confirmation in the user's browser.

- Re-enabled only these generated optical layers:
  - circular preview disc
  - physical glass layer
  - blue-slate/burgundy coating layer
  - subtle glass highlight
- Generated navigation labels, generated selection arcs and generated hit sectors remain hidden.
- Corrected GLB measurements from world-scaled coordinates into the lens holder's local coordinates.
- Optical radius is calculated from the actual `Glass_Seat_Trim` dimensions.
- Preview depth is calculated from the backmost bounds of all 11 real iris blades.
- The preview is physically behind the blades and relies on depth testing for the reveal.
- Preview begins fading in only after the aperture reaches approximately 35% of `Lens_Open`.
- Leaving the button immediately fades the preview toward black before/during closing.
- Moving between destinations performs:
  1. Fade current preview down.
  2. Swap the texture close to black.
  3. Fade the new destination preview up through the open aperture.
- The preview fills the measured circular optical centre.
- No page transitions or route changes were added.

## 5. Preview mapping

| GLB button | Preview ID | Current preview asset | Destination route for later |
|---|---|---|---|
| `Nav_Business` | `business-marketing` | `/assets/digital-marketing/reference/digital-marketing-final-visual-v1.png` | `/services/` |
| `Nav_Brand` | `shop-brand-films` | `/assets/digital-marketing/brand-films/screen-coastal-drive.webp` | `/brand-films/` |
| `Nav_Wedding` | `weddings-events` | `/assets/digital-marketing/work/wedding-film.webp` | `/weddings-events/` |
| `Nav_Work` | `our-work` | `/assets/digital-marketing/work/product-film.webp` | `/work/` |

## 6. Main implementation files

### `src/homeLens/scene.ts`

Contains:

- GLB loading
- animation clip normalization
- default shut pose
- real `Nav_*` button mapping
- pointer raycasting
- button press and emissive response
- aperture animation state machine
- local-space GLB measurement
- preview texture loading and crossfade
- procedural optical glass/coating/highlight layers
- render loop and disposal

Important current constants:

```ts
const MODEL_URL = '/assets/models/MYBI_Interactive_Lens_Animated.glb';
const ENABLE_LENS_INTERACTION = true;
const HOVER_INTENT_MS = 180;
const BUTTON_PRESS_DEPTH = 0.012;
```

### `src/homeLens/config.ts`

Contains the current lens composition and route configuration.

Current desktop composition:

```ts
desktopX: 0,
y: 1.78,
z: -1.8,
desktopScale: 3.62,
```

The final approved composition requires the lens to move slightly right, but do this only after confirming Part 3 preview scale and depth.

### `src/homeLens/home-lens.css`

Homepage layout, logo/hamburger placement and responsive presentation.

### `src/HomeLensDial.tsx`

React wrapper that mounts and disposes the Three.js homepage scene.

### `src/App.tsx`

Existing route selection. Do not alter other pages.

## 7. Current working-tree state

At handoff time:

```text
 M src/homeLens/scene.ts
?? MYBI_Interactive_Lens_Animated.glb
?? public/assets/models/MYBI_Interactive_Lens_Animated.glb
```

The root GLB is the user's source model. Do not delete or overwrite it. The copy under `public/assets/models/` is required by the website.

There may be unrelated user changes elsewhere in the repository. Preserve them.

## 8. Verification completed

The following command passes:

```powershell
npm run build
```

Latest successful build result:

- TypeScript build passed.
- Vite production build passed.
- All seven page entry points were generated.

Part 1 and Part 2 were visually confirmed by the user. Part 3 compiled successfully, but automated browser screenshot verification was unavailable in the final Codex session. The first Antigravity action should therefore be a manual visual check in the running browser.

## 9. Immediate visual test checklist

Run:

```powershell
npm run dev
```

Then open `http://127.0.0.1:5173/` and verify:

1. Initial lens is fully closed.
2. No preview leaks through the shut aperture.
3. Hovering each physical bezel section presses only that section.
4. Aperture opens smoothly after the short hover delay.
5. Preview appears only after the aperture has started opening.
6. Preview fills the circular optical centre without spilling onto the retaining rings.
7. Iris blades remain visible in front of the preview during opening/closing.
8. Each of the four buttons displays its correct preview asset.
9. Blue and burgundy optical reflections remain subtle.
10. Pointer leave fades the image and closes the blades smoothly.
11. Rapidly moving between buttons does not cause blade snapping or a wrong texture.
12. Logo and hamburger remain visible and correctly positioned.

If preview depth or diameter is wrong, fix the local-space optical measurements in `src/homeLens/scene.ts`; do not remodel or replace the GLB.

## 10. Recommended next stages

Proceed one part at a time and obtain user approval after each part.

### Part 4 — Curved bezel labels

- Add the four curved navigation labels to the wide outer brushed-metal bezel.
- Calculate positions from actual GLB dimensions, particularly `Glass_Seat_Trim`, `Inner_Retaining_Rings` and `Outer_Rim_Trim`.
- Labels must not enter the central glass or retaining rings.
- Keep the labels crisp, restrained and aligned with their real `Nav_*` buttons.
- Highlight only the active label/arc in burgundy.
- Do not implement navigation yet.

### Part 5 — Optical and material polish

- Refine preview exposure, vignette and glass reflection strength.
- Preserve preview readability.
- Tune metallic highlights without flattening the authored brushed texture.
- Confirm screw, silver edge and concentric-ring visibility.
- Avoid heavy bloom or generic neon effects.

### Part 6 — Final composition and responsive layout

- Move the lens slightly right to match the approved reference composition.
- Confirm desktop, tablet and mobile scale.
- Keep the existing logo and hamburger only.
- Verify that the left-side copy and lens do not overlap.

### Part 7 — Click behaviour, only after visual approval

- Add click/tap selection.
- Keep the aperture/preview response first.
- Page transitions are explicitly postponed.
- Do not modify destination pages.

## 11. Non-negotiable constraints

- Do not redesign or replace the custom GLB.
- Do not add another procedural aperture.
- Do not hide the authored blades to fake the reveal.
- Do not place labels inside the central glass.
- Do not modify Business Marketing, Brand Films, Weddings & Events, Our Work, About or Contact pages.
- Do not implement page transitions yet.
- Do not optimize or compress the model yet.
- Do not copy Steven.com's visual ring design.
- Preserve existing routes, logo and hamburger menu.
- Preserve user files and unrelated working-tree changes.
- Work in small, reviewable parts and wait for visual approval between parts.

## 12. Steven.com implementation lesson

Steven.com was used only to understand the interaction architecture: a circular WebGL navigation object, animated selection, and a preview revealed inside the centre. Public evidence indicated a WebGL/Three.js-style 3D layer with GSAP/Rive used in the broader experience.

For MYBI, retain only the interaction principle. The lens mechanics, materials, four-button layout, aperture reveal, colours, typography and composition must remain original to MYBI Digital.

