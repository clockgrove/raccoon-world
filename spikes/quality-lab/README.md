# Quality lab (issue 45)

The page and scripts behind [the report](../../docs/design/quality-lab.md). The page is the #34 ceiling's yard at dusk and night in rain, with Stevie (approved look-dev pick: c1 of #107 with the cleaner face of #114, Assetgrove f7f31c0) walking a loop. Every effect has its own switch, there are four presets, and two buttons run the measurements: **Run the sweep** and **Find the ceiling**. It uses Clockgrove's stack at the root `package.json`'s pinned version (three.js WebGPU with the WebGL2 fallback, three's own TSL add-ons only). Nothing here ships.

- `index.html`, `src/main.ts`: the renderer, the scene (reused from `spikes/ceiling-3d/src`), the effects' scene-side switches, measurement (frame intervals, plus WebGPU timestamp queries), screenshots, and `globalThis.lab`.
- `src/config.ts`: the knobs and their levels, the presets, the sweep's steps, the ceiling's step-down, the frame budget fitted to the display's measured refresh (`frameBudget`), the device tier rule (`deviceTier`), and the `LabHandle` type.
- **Device tier:** a device is placed in the phone or desktop tier by what it is and can do, not its user agent. `?platform=` wins; a device whose primary pointer hovers is desktop; a touch-first device under 600 CSS px on its short side is a phone; a touch-first tablet is desktop when it reports at least 8 cores and 8 GB, else phone (an iPad's WebKit reports no memory and caps its cores, so an iPad is phone tier unless `?platform=desktop`). The full rule is in [the report](../../docs/design/quality-lab.md#device-tier-143).
- `src/pipeline.ts`: the post graph, rebuilt per config: MSAA, GTAO, haze, god rays, TRAA, TAAU, FSR 1, bloom, tone mapping and grade.
- `src/stevie.ts`: the approved looked-dev model with its six clips (`idle`, `walk`, `sniff`, `eat`, `play`, `shelter`), plus fur shells (0, 4, 8 or 16) and fins. `walk` moves Stevie at `speedMps` round the loop; every other motion plays in place, repeating, on him and the cast. `?motion=<family>` (default `walk`) or the panel's **Stevie's motion** control picks it (an unknown name in the URL is walk), and `lab.setMotion(family)` switches without a rebuild. The status reports the motion, the clip playing, its length and Stevie's position.
- `src/runner.ts`, `src/ui.ts`: the sweep and the ceiling search (which, when Ultra misses, probes each effect one level down on this device and trims the most expensive first), and the panel (a side panel on desktop, a bottom sheet that starts folded on a phone): live fps; switches and presets edit a draft that **Apply** rebuilds once (the panel stays usable, and a still of the yard holds the screen meanwhile); a slow-device banner, the results table, Copy results (every number, compact, for pasting back) and Download JSON.
- Loading: `index.html` and `main.ts` show a checklist (graphics, the model downloads against `media/manifest.json`, shaders and first frame), each step timed, with a note and Try again after a stall.
- `src/detail.ts`: Geometry detail, the triangle stress tier. The set and its props are drawn at 1, 4, 16 or 64 times their triangles (each step splits every triangle into four at its edge midpoints, so shapes, normals and UVs hold), plus the scene's triangle count. **Triangle budget** (`findTriangleBudget` in `src/runner.ts`) keeps the current effects and raises detail until the p95 frame time misses 60 fps. With GPU timestamps it also estimates the triangle count at which the GPU would use 80% of a 60 fps frame. The sweep stops at 16×; only this run goes to 64×, and only after 16× holds.
- **Run everything** (Results) runs, holding a screen wake lock so a phone doesn't suspend the page:
  - the sweep, in the yard view and then the four presets again at the close-up zoom;
  - the ceiling;
  - the triangle budget;
  - the **cast budget**: the ceiling's effects with 1, 3, 10 and 20 raccoons walking (clones of Stevie's rig, each with his fur), giving GPU and main-thread milliseconds per raccoon and how many fit at 60 fps;
  - the paired **fur comparison**, at every preset and through both cast-budget curves;
  - a 90 s **soak** at the ceiling, in 10 s windows, whose last-to-first ratio shows a device slowing as it heats.

  Every step records frame time (p50, p95, p99 and the share of dropped frames), GPU time, main-thread time in the render call, draw calls, triangles, the shader-compile stall and the JS heap. Every report records the display's refresh, cores, memory, screen and load times.

**Copy results** copies every number as a slim table (`slimJson`: one row per step, device fields once) to paste back. A step whose page went into the background (no frames drawn) is measured again once the page is in front, and after three tries is an error, never blank times.

- `scripts/serve.mjs`: `serve` (a dev server) and `build` (the static site with its media; relative URLs, so it works under GitHub Pages' sub-path).
- `scripts/picture.mjs`: the journey's region-wise picture checks (same picture, not blank, clearly different), tile by tile so a small broken prop can't average away.
- `tests/*.node.test.mjs`: node tests the journey runs first: the shipped media, the picture checks, the frame budget, the ceiling's cost order and the device tier.
- `scripts/lab.mjs`: `journey` (the CI check, run by `pnpm slice`), `motions` (the focused proof of Stevie's six motions), `shot`, and `shots` (the report's images).
- `scripts/report.mjs`: writes the report's tables from the results JSON saved under `results/`.
- `pages/pages.yml`: the GitHub Pages workflow, which the owner session installs as `.github/workflows/pages.yml` after this lands (publishing approved by Kirk, 2026-11-11).

Nothing is installed here. Three, Vite and Playwright come from the root install (`pnpm install` at the repository root).

## Stevie's groom comparison (issue 81)

The yard and close-up share `assets/models/stevie/stevie.glb`, compressed with the lab's web-media pipeline. The shipped manifest retains source provenance and selects the base colour, eyes mask, and each coat's length, direction and density maps. Summer is the default; **Coat → Winter** selects its own maps and tip-weighted winter tint. **Fur material → Uniform shells** draws the earlier 12 mm shell material on the same model for comparison. These choices are independent of quality presets and are retained by the sweep and ceiling search.

**Compare fur** runs uniform and groomed shells at each of the four unchanged presets, using the selected coat and current camera/time of day. It records GPU and main-thread milliseconds per step and groomed-minus-uniform deltas. It then runs both cast budgets with the same current effects and the same 1, 3, 10 and 20 raccoon counts, including steps beyond the first budget miss so the curves are comparable. Results, cost deltas and per-raccoon slopes are included in Copy results and Download JSON. Run everything includes this comparison. Software GPUs render the steps but keep every timing and cost delta null; real-device measurements are still an owner run.

Focused browser proof: `node spikes/quality-lab/scripts/lab.mjs groom --backend both`. It builds the static site under a sub-path, checks the approved model and both rendered coats, drives the panel controls, and exercises short paired preset/cast runs and exported results on WebGPU and WebGL2. The full existing `journey` remains the broader effects check.
