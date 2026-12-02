# MYBI Digital performance

## Visual regression correction

Reference was commit 7c58ea9, with the earlier checkpoint at 418d200. The complete working tree diff and all untracked deliverables were backed up before editing in the adjacent mybi-visual-checkpoint-20261203-003628 directory. The baseline and corrected screenshots used foreground Chrome on the same AMD Radeon integrated GPU, at 1280×800 CSS pixels and 1.5 device DPR. Reduced-motion captures held the studio camera and model pose steady.

| Primary buffer at the matched CSS viewport | 7c58ea9 | Before correction | Restored Balanced |
| --- | ---: | ---: | ---: |
| Drawing-buffer size | 1919×1199 | 1216×760 on Low | 1919×1199 |
| Profile DPR cap | 1.50 on the reference high tier | 0.95 on Low | 1.50 on Balanced |

- **Lens.** Both GLBs contain the same 28 animation tracks and key values. The mesh optimization that disabled automatic matrices for meshes outside the iris also froze the animated front grip. The 11 blade tracks and the grip, optical zoom rotation and zoom translation now use the original two clips. The normalized GLB clips each span 0.8 seconds and rotate the grip from 0° to +30° and back to 0°. The idle loop uses the historical 1.45× opening and 1.4× closing rates, and always reaches closed, even while an optional preview is unready. A preview swaps on a cycle boundary. Explore can start from the current sampled pose.
- **Studio clarity.** Reduced primary DPR and pixel budgets undersampled the entire scene. The pinned WebGL layer also inherited a 5 px scroll blur and a CSS scale. Reduced bloom buffers used the same kernel radius in texels and were reused across moving scene frames. Removed the scene-wide blur and scale, restored primary sampling, preserved the apparent blur radius of the intentional floor reflection, and rebuild bloom from the current color buffer on every visible render. Silent room warmups invalidate their cached reflection before the next visible frame. The globe land mask uses anisotropic filtering. The foreground asset geometry, texture sources, materials and authored lights are retained. The post-transition output and primary pipeline use the active canvas dimensions.
- **Model movement and readiness.** Ready room meshes previously used two stacked 50 ms delta clamps and the per-room update gate froze outgoing models during a camera turn. Visible models now use the foreground frame interval, including both sides of a camera turn. The motion is independent of reflection refresh. The previous room stays visible while its successor's model and shader preparation completes. A newer room request supersedes an older one. Low now retains the three optional model sets within an estimated 80 MiB budget. Lite has a 72 MiB budget, with active, recently used and in-flight models protected. No asset codecs or geometry were reverted.
- **Reverse.** The persistent Home camera could still contain its last forward position near the aperture and the full-frame pass dropped out whenever the optical envelope reached zero. Reverse now begins from the rendered studio camera, uses the original resting Home camera as its endpoint, and continues through the full-frame aperture composite from the first pullback through the return. The radial envelope follows reverse elapsed progress and uses studio and lens camera travel. The authored close clip ends at the closed pose and the next idle cycle starts there. The accepted forward timing and optical preset remain in place.

| Profile | Current DPR cap | Pixel budget |
| --- | ---: | ---: |
| Ultra | 1.50 | 4.50 M |
| Balanced | 1.50 | 4.00 M |
| Low | 1.15 | 3.20 M |
| Lite | 1.00 | 2.75 M |

Quality drops require two consecutive windows with at least 45% of samples over budget, a minimum 1.1 seconds and 24 samples per window, and a 2.8-second change interval. Recovery still needs seven healthy windows. Adaptive changes are suspended during optical transitions and studio camera turns. Floor reflections still use tier-specific refresh intervals and render sizes. The measurements further down cover the original performance baseline and first optimization pass.


### Measured visual and motion checks

One matched instrumentation run per build at 1280×800, native 1× CSS sampling. Browser screenshot capture and cold shader work can contribute to individual frame spikes. These are frame times, in milliseconds.

| Phase | Before median / P95 / P99 / max | Corrected median / P95 / P99 / max |
| --- | --- | --- |
| Idle lens | 13.9 / 27.9 / 55.6 / 90.9 | 13.9 / 28.1 / 55.5 / 187.2 |
| Forward | 14.0 / 48.6 / 951.6 / 1118.2 | 20.2 / 69.5 / 340.4 / 381.7 |
| Steady destination | 7.1 / 14.4 / 20.9 / 21.0 | 13.6 / 20.9 / 55.4 / 96.8 |
| Reverse | 13.5 / 27.3 / 271.3 / 312.7 | 14.0 / 28.2 / 313.0 / 313.0 |

The fresh bloom pass and restored sampling carry a render cost. Steady destination P95 rose to 20.9 ms in this run, and occasional stalls remain. The corrected reverse render recorded full-frame Steven compositing 205 ms after reverse start, with a peak radial strength of 0.92. In a separate route run, three forward and reverse cycles kept one renderer and the same document time origin. Browser Back completed the third return. All five cold direct studio routes returned Home using the reverse full-frame compositor, with no lens request before the Home action. Reduced motion and WebGL-disabled navigation passed. The offscreen studio sample recorded zero draw calls.

The corrected room-preparation run reached all five models. The measured request-to-turn intervals for the first Brand Films and Weddings visits were 7.84 s and 5.34 s, including wait for resources and shader preparation. Brand Films turned in 113 ms on revisit. Cold direct model latency varied across the instrumented runs, so there is no claim of reduced cold loading latency. The current room remains visible during the wait. Physical mobile GPU performance, cross-browser parity, and smoothness on other hardware remain unverified.

TypeScript and the final production build passed. Captures are available as **MYBI_Studio_Visual_Comparison.png** and **MYBI_Lens_and_Reverse_Comparison.png**.

## Production benchmark (initial optimization)

Baseline is local commit **7c58ea9**, with checkpoint **checkpoint/pre-entry-optimization** at **418d200**. Chrome ran in the foreground on an AMD Radeon integrated GPU through ANGLE/D3D11. Both desktop runs used a 1280×800 viewport and a cold website cache. Chrome DevTools Protocol (CDP) served the unmodified Vite production files through request interception because direct loopback connections were restricted. Local file delivery, shader driver caches, browser scheduling and the probe affect absolute timings. The throttled run used 4× CPU throttling and an emulated 100 ms plus 750 kB/s response delay per resource. It represents a repeatable synthetic run.

Homepage visibility means the first RAF with its ready class and after the intro exits. Interactivity means Explore is enabled and the shell is no longer inert. Asset fetch durations from Resource Timing include the complete request. Internal fetch marks can start after preload has begun. GPU time is sampled from disjoint timer queries where supported. Pass counts use framebuffer draw groups. Upload totals measure time inside texture-related WebGL calls. They exclude driver work that happens asynchronously. Frame percentiles include actual RAF intervals, including stalls.

| Startup or response metric, ms | Baseline | Final | Throttled portrait |
| --- | ---: | ---: | ---: |
| Document response end | 8 | 11 | 115 |
| DOMContentLoaded | 132 | 137 | 1,034 |
| First contentful paint | 1,880 | 508 | 1,744 |
| First submitted lens frame | 3,528 | 1,750 | 10,483 |
| First visible homepage | 4,295 | 2,480 | 11,241 |
| First interactive homepage | 6,059 | 4,258 | 13,234 |
| Lens GLB request duration | 211 | 102 | 5,926 |
| Lens GLB parse and image decode | 308 | 236 | 442 |
| Lens shader compilation | 507 | 390 | 262 |
| Runtime environment generation | 217 | — | — |
| Baked environment fetch and unpack | — | 138 | 1,462 |
| Paced lens texture uploads, elapsed | — | 541 | 555 |
| Marketing portal shader compile | — | 860 | 396 |
| First offscreen marketing portal render, CPU | — | 190 | 152 |
| Initial destination pipeline prewarm | 1,094 | 206 | 647 |
| First prepared Explore to visibly changed frame | 70 | 44 | 45 |
| First destination mount to ready | 26 | 10 | 106 |
| First reverse effect duration | 1,574 | 1,654 | 1,664 |
| Startup WebGL texture calls, total / longest | 231 / 118 | 249 / 81 | 350 / 93 |

The baseline requested the destination HTML, ran PMREM synchronously and started 14 studio image requests before Home was visible. The initial PMREM measurement was 217 ms on the comparison run and reached 1,606 ms on a separate baseline run. The new critical path contains the lens and baked environment as its only 3D assets. The remaining cold-start cost comes from lens decoding, texture upload, shader compilation and the existing intro. The first portal render still produced a 190 ms CPU task in the final desktop run. Optional-room preparation did not start in that run because the adaptive profile settled on Low.

| Phase | Build | FPS | Median ms | P95 ms | P99 ms | Max ms | GPU median / P95 ms | Draws median / P95 | Passes median / P95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Startup and intro | Baseline | 50.5 | 7.0 | 34.8 | 354.1 | 542.0 | 7.8 / 17.2 | 36 / 68 | 1 / 9 |
| Startup and intro | Final | 54.1 | 7.0 | 69.2 | 173.6 | 229.5 | 12.9 / 19.3 | 36 / 37 | 1 / 1 |
| Post-ready background window | Baseline | 131.5 | 7.0 | 13.8 | 14.1 | 111.3 | 4.0 / 6.7 | 37 / 68 | 1 / 9 |
| Post-ready background window | Final | 97.4 | 7.2 | 15.0 | 21.1 | 27.8 | 7.8 / 11.7 | 37 / 68 | 1 / 9 |
| Idle homepage | Baseline | 142.4 | 6.9 | 7.3 | 7.6 | 13.9 | 3.6 / 4.6 | 37 / 72 | 1 / 9 |
| Idle homepage | Final | 110.0 | 7.1 | 14.1 | 21.1 | 21.2 | 6.7 / 8.7 | 37 / 72 | 1 / 9 |
| Explore | Baseline | 47.7 | 13.9 | 55.5 | 159.4 | 222.0 | 9.2 / 14.0 | 65 / 74 | 8 / 10 |
| Explore | Final | 99.4 | 7.1 | 14.1 | 27.5 | 90.3 | 8.6 / 11.4 | 66 / 83 | 7 / 10 |
| Steady destination | Baseline | 131.9 | 7.0 | 13.8 | 14.7 | 20.9 | 3.7 / 4.5 | 37 / 37 | 8 / 8 |
| Steady destination | Final | 136.4 | 6.9 | 7.2 | 14.0 | 48.3 | 3.1 / 5.6 | 28 / 45 | 5 / 8 |
| Reverse | Baseline | 61.8 | 13.8 | 21.2 | 117.9 | 298.6 | 7.5 / 12.5 | 65 / 75 | 7 / 10 |
| Reverse | Final | 122.2 | 7.0 | 13.9 | 20.8 | 569.2 | 5.5 / 7.3 | 65 / 81 | 6 / 10 |

The baseline used one navigation cycle and the final run used ten. The final reverse maximum includes the single browser Back sample after scrolling off the hero and returning to it. Median and tail frame rates diverge in some phases. Idle Home gained render headroom through fewer passes on lower tiers, but its measured median GPU time and P99 increased on this sample. A single cold run can also vary considerably, so the numbers characterize this setup without promising a device-wide FPS floor.

## Graphics and navigation

| Profile | DPR cap | Pixel budget | Live portal | Reflection refresh | Bloom refresh | Radial blur taps |
| --- | ---: | ---: | --- | --- | --- | ---: |
| Ultra | 1.50 | 4.50 M | 512 px at up to 30 Hz | Every frame | Every frame | 12 |
| Balanced | 1.25 | 2.75 M | 384 px at up to 30 Hz | Every 2 frames | Every frame | 8 |
| Low | 0.95 | 1.35 M | 256 px at up to 20 Hz | Every 3 frames | Every 2 frames | 6 |
| Lite | 0.75 | 0.85 M | 192 px at up to 15 Hz | Every 5 frames | Every 3 frames | 4 |

DPR is further limited by native DPR, the existing studio viewport cap and the pixel budget. The portal has a 384 px mobile ceiling. The renderer initially picks Balanced or Low. A sustained slow window can lower quality, and recovery requires seven healthy windows and at least seven seconds. During optical navigation, quality and viewport target dimensions are held. Reflection and bloom keep their original intensity. Smaller buffers and lower refresh cadence reduce GPU work. A camera turn refreshes those buffers, and an isolated foreground outside the camera frustum skips its render pass. The studio has no shadow-casting lights in the active pipeline, and the render pass no longer enables shadow-map processing.

The renderer keeps one canvas and RAF loop. It stops drawing while the active hero is offscreen or the document is hidden. The offscreen desktop sample recorded zero draws after the hero had fully left the viewport. Home stays available across studio navigation and renders only while active. The existing reverse effect takes its starting pose from the visible destination camera. While a direct-entry return prepares the lens, the destination remains visible. Reduced motion uses the existing immediate handover. The WebGL-disabled run reached the destination, Home and Explore with zero WebGL canvases.

Optional rooms share a single idle queue. It checks visibility, input and transition state before decode, uploads each distinct texture in a separate idle slot and yields before shader warming. Explicit room navigation can promote queued decoding. Low and Lite retain an estimated **72 MiB** and **48 MiB** of optional model resources respectively, protecting the active room and in-flight preparation. The budget covers optional models and is separate from device VRAM usage. Uncompressed in-flight binary responses are released after loading. Original assets remain available.

| Post-return memory proxy | Baseline cycle 1 | Final cycle 1 | Final cycle 10 |
| --- | ---: | ---: | ---: |
| Live WebGL textures | 55.0 | 55.0 | 58.0 |
| Live WebGL buffers | 220.0 | 219.0 | 219.0 |
| Live WebGL framebuffers | 21.0 | 20.0 | 20.0 |
| Estimated texture and buffer MiB | 138.3 | 135.8 | 149.7 |

Final counts plateaued by cycle 5. Texture growth in earlier cycles reflects lazy upload of additional textures, with no further growth in this run. The estimates exclude driver-private allocations, antialiasing and some native depth storage. Active canvas count and document time origin stayed constant during all ten cycles.

The acceptance matrix used the production build on the same integrated GPU. Desktop, ultrawide 2560×1080, 390×844 portrait, 844×390 landscape, a two-core hint and throttled portrait passed forward and reverse navigation. Reduced motion and no-WebGL navigation passed. Direct requests to /services/, /brand-films/, /weddings-events/, /work/ and /about/ all returned Home through the reverse effect without a pre-click lens request in the route matrix. Physical Android/iOS, a discrete high-end GPU and the full mixed-room cache eviction sequence were unavailable for verification. Ultrawide had isolated frame spikes. Throttled portrait got a prepared first visible Explore response in 45 ms and its homepage became interactive in roughly 13.2 s. Visual identity was validated for lossless asset data and the environment sample. Full cross-device visual parity remains unverified.

## Asset delivery

| Candidate | Raw file before → after | Simulated gzip before → after | Geometry decode test |
| --- | --- | --- | --- |
| Home lens | 6.061 → 4.306 MB | 3.246 → 2.526 MB | 6.3 ms |
| Wedding sculpture | 4.486 → 3.979 MB | 3.983 → 3.679 MB | 2.9 ms |
| Director chair | 2.249 → 1.513 MB | 0.918 → 0.762 MB | 3.1 ms |
| Headphones candidate | 6.805 → 5.240 MB | 4.359 → 4.675 MB | 6.3 ms |

The adopted GLBs save **3.00 MB** of raw transfer. The compressed geometry decoded byte-for-byte to the original geometry. The runtime image samples, shaders, transforms, animations and material settings are kept. Meshopt reduces transfer, with decoded geometry sizes substantially the same. The headphone candidate was omitted because simulated gzip grew. Lens image deduplication redirects two identical 1024² payloads to one source, which can avoid up to **5.33 MiB** when both slots share the same GPU upload settings. Resource Timing and the WebGL counters above provide the end-to-end evidence. Retired GLBs still copied through Vite's public folder are listed below and are excluded from the live route cost.

The **768×1024** half-float CubeUV environment is **904 kB** on disk with gzip packing. It replaces runtime generation on supported browsers. The baked map and live PMREM produced identical pixels in a Three.js test using three roughness values. Older browsers or a failed fetch use the existing runtime generation. The Our Work cube uses three InstancedMeshes for the twelve repeated frame edges, removing nine edge submissions per full draw where all edges would otherwise render. The six gallery photographs retain their original live textures and independent face meshes.

Steven's agency documents optimized delivery and lazy loading. An independent breakdown reports its KTX2 atlases. MYBI's three Brand Films WebPs total **243 kB** on the wire, with **13.95 MiB** estimated as mipmapped RGBA8. A hypothetical 8-bpp block-compressed GPU representation is about **3.49 MiB**, excluding padding. This estimate does not establish KTX2 transfer size, decode time, upload time or visual equivalence. The workspace contained a Basis transcoder and no encoder, so the WebP set was retained. A gallery atlas could sometimes reduce texture binding and draw calls, with a tradeoff in maximum texture dimensions, mixed aspect ratios and mip seams. No atlas or lossy conversion was adopted. [Steven.com](https://steven.com/) · [OFF+BRAND case study](https://www.itsoffbrand.com/our-work/steven-com) · [Independent breakdown](https://rickcreates.com/r/2026-06-04-steven-com) · [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)

### Production GLB inventory

Image memory estimates use four bytes per texel plus a full mip chain, before format sharing or driver compression. Dimensions show source images. Repeated image entries are counted as exported. Geometry MiB measures referenced attribute and index buffer views. File bytes are raw local production response bodies.

| GLB | Bytes | Vertices | Triangles | Primitives / materials | Geometry MiB | Embedded image dimensions | Image MiB |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| cinema-camera.glb | 4,678,756 | 31,164 | 35,915 | 42 / 4 | 1.84 | 6 at 1024×1024, 2 at 128×128, 4 at 2048×2048 | 117.50 |
| MYBI_Director_Chair.glb | 2,248,936 | 59,536 | 70,824 | 52 / 5 | 2.10 | — | 0.00 |
| MYBI_Director_Chair.meshopt.glb | 1,512,512 | 59,536 | 70,824 | 52 / 5 | 2.10 | — | 0.00 |
| MYBI_Headphones_Final.glb | 6,805,384 | 140,325 | 92,335 | 23 / 6 | 4.82 | 1 at 2048×2048 | 21.33 |
| mybi-idle-character.glb | 3,723,152 | 33,097 | 50,266 | 7 / 2 | 1.93 | 3 at 1024×1024, 1 at 2048×2048, 1 at 512×512 | 38.67 |
| simple_studio_light.glb | 5,691,776 | 4,524 | 4,396 | 5 / 1 | 0.26 | 4 at 2048×2048 | 85.33 |
| MYBI_Wedding_Burgundy.glb | 4,354,876 | 47,045 | 81,874 | 8 / 8 | 1.90 | 2 at 2048×2048 | 42.67 |
| MYBI_Wedding_Final.glb | 4,486,356 | 50,357 | 85,982 | 9 / 8 | 2.03 | 2 at 2048×2048 | 42.67 |
| MYBI_Wedding_Final.meshopt.glb | 3,979,096 | 50,357 | 85,982 | 9 / 8 | 2.03 | 2 at 2048×2048 | 42.67 |
| MYBI_Cinema_Lens_Black_Grip_Final.glb | 18,508,372 | 88,462 | 141,326 | 38 / 21 | 3.73 | 13 at 2048×2048 | 277.33 |
| MYBI_Cinema_Lens_Final.glb | 18,512,720 | 89,902 | 139,022 | 39 / 23 | 3.73 | 13 at 2048×2048 | 277.33 |
| MYBI_Cinema_Lens_Graphite_Final.glb | 18,354,408 | 82,702 | 139,022 | 36 / 19 | 3.58 | 13 at 2048×2048 | 277.33 |
| MYBI_Cinema_Lens_Solid_Black_Final.glb | 18,395,960 | 83,854 | 141,326 | 36 / 19 | 3.62 | 13 at 2048×2048 | 277.33 |
| MYBI_Cinema_Lens_Solid_Black_Optimized.glb | 6,061,012 | 83,854 | 141,326 | 36 / 19 | 3.62 | 7 at 1024×1024, 3 at 2048×2048 | 101.33 |
| MYBI_Cinema_Lens_Solid_Black_Optimized.meshopt.glb | 4,305,804 | 83,854 | 141,326 | 36 / 19 | 3.62 | 7 at 1024×1024, 3 at 2048×2048 | 101.33 |
| MYBI_Cinema_Lens_V8_Final.glb | 18,512,280 | 89,902 | 139,022 | 39 / 23 | 3.73 | 13 at 2048×2048 | 277.33 |
| MYBI_Interactive_Lens_Animated.glb | 18,297,740 | 85,600 | 119,112 | 39 / 18 | 3.53 | 13 at 2048×2048 | 277.33 |
| MYBI_Interactive_Lens_Final.glb | 18,096,516 | 85,600 | 119,112 | 39 / 18 | 3.53 | 13 at 2048×2048 | 277.33 |
| tripod.glb | 174,896 | 4,818 | 5,436 | 1 / 1 | 0.10 | 3 at 512×512 | 4.00 |

Exact embedded-image hash groups repeated across exported GLBs **21**. Most repetitions occur in retained variants of the lens. The texture inventory excludes dynamically generated procedural canvas textures.

### Production image inventory

| Asset under dist | Bytes | Dimensions | RGBA8 mip MiB |
| --- | ---: | --- | ---: |
| assets/digital-marketing/background/cinematic-burgundy-halo-studio.png | 1,485,162 | 1672×941 | 8.00 |
| assets/digital-marketing/background/cinematic-burgundy-halo-studio.webp | 42,344 | 1672×941 | 8.00 |
| assets/digital-marketing/brand-films/brand-films-empty-studio.png | 1,579,382 | 1672×941 | 8.00 |
| assets/digital-marketing/brand-films/brand-films-lens-hero.png | 1,453,256 | 1254×1254 | 8.00 |
| assets/digital-marketing/brand-films/screen-coastal-drive.webp | 113,092 | 1280×714 | 4.65 |
| assets/digital-marketing/brand-films/screen-fragrance-macro.webp | 96,606 | 1280×714 | 4.65 |
| assets/digital-marketing/brand-films/screen-portrait-silk.webp | 33,060 | 1280×714 | 4.65 |
| assets/digital-marketing/equipment/stage-platform.webp | 55,444 | 1600×257 | 2.09 |
| assets/digital-marketing/equipment/suspended-ring-light.webp | 132,140 | 1600×533 | 4.34 |
| assets/digital-marketing/globe/earth-land-mask-1024x512.png | 8,303 | 1024×512 | 2.67 |
| assets/digital-marketing/reference/digital-marketing-final-visual-v1.png | 1,941,153 | 1672×941 | 8.00 |
| assets/digital-marketing/reference/digital-marketing-final-visual-v1.webp | 116,558 | 1672×941 | 8.00 |
| assets/digital-marketing/reference/mybi-empty-studio-reference.png | 1,702,900 | 1672×941 | 8.00 |
| assets/digital-marketing/screens/screen-01-camera-side.webp | 23,688 | 1000×820 | 4.17 |
| assets/digital-marketing/screens/screen-02-camera-three-quarter.webp | 24,396 | 1000×820 | 4.17 |
| assets/digital-marketing/screens/screen-03-studio-background.webp | 27,298 | 1672×941 | 8.00 |
| assets/digital-marketing/screens/screen-05-camera-cutout-onyx.webp | 44,392 | 1600×900 | 7.32 |
| assets/digital-marketing/screens/screen-06-camera-cutout-slate.webp | 47,030 | 1600×900 | 7.32 |
| assets/digital-marketing/screens/screen-07-mybi-logo.webp | 23,880 | 1600×900 | 7.32 |
| assets/digital-marketing/screens/screen-08-mybi-titanium.webp | 22,190 | 1600×900 | 7.32 |
| assets/digital-marketing/screens/screen-marketing-strategy.jpg | 35,831 | 736×414 | 1.55 |
| assets/digital-marketing/screens/screen-product-serum.jpg | 28,753 | 1200×675 | 4.12 |
| assets/digital-marketing/screens/screen-social-media-management.jpg | 87,642 | 1199×654 | 3.99 |
| assets/digital-marketing/screens/screen-sunscreen-campaign.jpg | 38,213 | 700×394 | 1.40 |
| assets/digital-marketing/work/automotive-film.jpg | 148,699 | 1254×1254 | 8.00 |
| assets/digital-marketing/work/automotive-film.webp | 80,450 | 1024×1024 | 5.33 |
| assets/digital-marketing/work/beauty-editorial.jpg | 53,964 | 896×1280 | 5.83 |
| assets/digital-marketing/work/brand-identity.png | 1,645,556 | 1672×941 | 8.00 |
| assets/digital-marketing/work/brand-identity.webp | 23,520 | 1024×1024 | 5.33 |
| assets/digital-marketing/work/commercial-campaign.jpg | 91,898 | 1024×1024 | 5.33 |
| assets/digital-marketing/work/commercial-campaign.webp | 69,754 | 1024×1024 | 5.33 |
| assets/digital-marketing/work/fashion-campaign.webp | 40,082 | 1024×1024 | 5.33 |
| assets/digital-marketing/work/product-film.jpg | 46,318 | 750×750 | 2.86 |
| assets/digital-marketing/work/product-film.webp | 111,772 | 1024×1024 | 5.33 |
| assets/digital-marketing/work/wedding-film.jpg | 95,094 | 900×1366 | 6.25 |
| assets/digital-marketing/work/wedding-film.webp | 57,948 | 1024×1024 | 5.33 |
| assets/studio-background.png | 1,533,667 | 1672×941 | 8.00 |
| assets/studio-background.webp | 43,936 | 1672×941 | 8.00 |
| mybi-logo.png | 131,191 | 480×297 | 0.73 |
| mybi-titanium.png | 130,650 | 512×341 | 0.89 |

## Build status

TypeScript and the Vite production build passed. The comparison and verification ran against local build output. No commits or deployment changes were made.
