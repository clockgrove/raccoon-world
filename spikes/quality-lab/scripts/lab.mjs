// Drives the quality lab (issue 45) in a real browser through `globalThis.lab` and `globalThis.labRunner`.
//
//   node spikes/quality-lab/scripts/lab.mjs journey [--backend webgpu|webgl2|both]
//       CI check on SwiftShader: runs tests/*.node.test.mjs (the shipped media, the picture checks), then builds the static site (the one GitHub Pages serves), serves it, and on each backend
//       checks the renderer is the software GPU and reports itself so, then applies every preset and every sweep
//       config and checks each one draws a frame without an error, that the walk moves Stevie, and that the runner's
//       sweep and ceiling search run and report no times. Pictures are compared tile by tile (scripts/picture.mjs), so a
//       small prop whose normals or UVs break fails the detail-4× check even at 2% of the frame. It ends with the `levels` proof below and a short `motions` proof on the same site.
//       Software-GPU times are never reported.
//   node spikes/quality-lab/scripts/lab.mjs groom [--backend webgpu|webgl2|both]
//       Focused proof of the groomed coat (#81): the approved Stevie, both coats, Compare fur and its export.
//   node spikes/quality-lab/scripts/lab.mjs levels [--backend webgpu|webgl2|both]
//       Focused proof of Stevie's detail levels (#113): ?platform=phone draws the 1024 px phone levels and switches
//       between them from the close-up to the yard, Compare levels runs and exports with no times, desktop draws level 0.
//   node spikes/quality-lab/scripts/lab.mjs motions [--backend webgpu|webgl2|both]
//       Focused proof of Stevie's motions (#112): on each backend every one of the six clip families plays under its
//       own name, draws with no page or console error, changes pose over time, and moves Stevie only for walk;
//       `?motion=eat` starts on eat, the panel's "Stevie's motion" control applies, and a phone level switch keeps the motion.
//   node spikes/quality-lab/scripts/lab.mjs shot <file> [--backend webgpu|webgl2] [--preset medium] [--view yard|close]
//       [--state dusk|night] [--width 1280] [--height 720] [--t 2]   one frame, for working on the look
//   node spikes/quality-lab/scripts/lab.mjs shots [--out references/quality-lab]   the report's images and provenance
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { buildSite, repo, SITE } from "./serve.mjs";
import { clearlyDifferent, notBlank, pictureDetail, pictureDiff, samePicture, worstTileOn } from "./picture.mjs";

const SWIFTSHADER_FLAGS = [
  "--enable-unsafe-webgpu",
  "--enable-unsafe-swiftshader",
  "--use-webgpu-adapter=swiftshader",
  "--use-angle=swiftshader",
  "--enable-features=Vulkan",
  "--use-vulkan=swiftshader",
];

const { chromium } = await import("playwright");
const { sweepSteps, PRESETS, MOTIONS } = await import(pathToFileURL(path.join(repo, "spikes/quality-lab/src/config.ts")).href);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const [k, inline] = arg.slice(2).split(/=(.*)/su);
      args[k] = inline ?? argv[++i];
    } else args._.push(arg);
  }
  return args;
}

function ensureChromium() {
  if (existsSync(chromium.executablePath())) return;
  console.log("lab: Playwright's Chromium is missing; installing it");
  const result = spawnSync(process.execPath, [path.join(path.dirname(createRequire(import.meta.url).resolve("playwright/package.json")), "cli.js"), "install", "chromium"], { stdio: "inherit" });
  if (result.status !== 0) throw new Error("could not install Playwright's Chromium (see output above)");
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".glb": "model/gltf-binary", ".wasm": "application/wasm", ".json": "application/json" };

/** A static server over the built site, as GitHub Pages serves it: under a sub-path, to prove the URLs are relative. */
async function staticServer(root, prefix = "/raccoon-world/quality-lab/") {
  const server = http.createServer(async (request, response) => {
    const url = decodeURIComponent((request.url ?? "/").split("?")[0]);
    if (!url.startsWith(prefix)) {
      response.statusCode = 404;
      response.end();
      return;
    }
    const rel = url.slice(prefix.length) || "index.html";
    const file = path.join(root, rel);
    if (!file.startsWith(root)) {
      response.statusCode = 403;
      response.end();
      return;
    }
    const bytes = await readFile(file).catch(() => null);
    if (!bytes) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("content-type", TYPES[path.extname(file)] ?? "application/octet-stream");
    response.end(bytes);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}${prefix}` };
}

async function open(browser, url, { backend, width, height, ui = false, extra = {} }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(300_000);
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(`lab: page error: ${error.message}`);
  });
  page.on("console", (m) => m.type() === "error" && console.error(`lab: console: ${m.text().slice(0, 300)}`));
  const q = new URLSearchParams({ backend, ui: ui ? "1" : "0", ...extra });
  await page.goto(`${url}?${q}`);
  await page.waitForFunction(() => globalThis.lab?.status().ready || globalThis.lab?.status().failure, undefined, { timeout: 300_000 });
  const status = await page.evaluate(() => globalThis.lab.status());
  check(!status.failure, `${backend}: the lab failed: ${status.failure}`);
  return { page, context, status, errors };
}

/** A frame's pixels, decoded in the page: { data (RGBA), width, height }. */
async function pixels(page, src) {
  const { base64, width, height } = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(0, 0, image.width, image.height).data;
    let binary = "";
    for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return { base64: btoa(binary), width: image.width, height: image.height };
  }, src);
  return { data: new Uint8ClampedArray(Buffer.from(base64, "base64")), width, height };
}

/** What a frame shows: its colours and the share of it that has detail. A blank or failed frame has few of either. */
async function detailOf(page, png) {
  return pictureDetail(await pixels(page, png));
}

function differing(page, a, b) {
  return page.evaluate(
    async ({ a, b }) => {
      const read = async (src) => {
        const image = new Image();
        image.src = src;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, image.width, image.height).data;
      };
      const [da, db] = [await read(a), await read(b)];
      let count = 0;
      for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 24) count++;
      return count;
    },
    { a, b },
  );
}

/**
 * One browser on one backend: opens the lab (with its panel when `runner` is set), applies each config and checks it
 * draws, then runs the optional extra checks. The page opens on the `start` preset (its first step's) so it compiles
 * that config once at load. Shards run concurrently, so the software GPU's shader compiles overlap.
 */
async function shard(siteUrl, { name, backend, start, steps, walk = false, runner = false }) {
  const browser = await chromium.launch({ headless: true, args: SWIFTSHADER_FLAGS });
  const log = (message) => console.log(`lab journey ${name} (${backend}): ${message}`);
  try {
    const { page, status, errors } = await open(browser, siteUrl, { backend, width: 320, height: 180, ui: runner || backend === "webgl2", extra: { t: "1", preset: start, idle: "1" } });
    check(status.backend === backend, `${name}: the lab ran on ${status.backend}`);
    check(/swiftshader/iu.test(status.adapter), `${name}: adapter "${status.adapter}" is not SwiftShader`);
    check(status.software === true, `${name}: the lab does not flag SwiftShader as software`);
    check(status.config.coat === "summer" && status.config.furMode === "groomed", `${name}: summer groom is not the default`);
    const stevie = await page.evaluate(() => globalThis.lab.stevie());
    check(stevie && stevie.joints === 30 && stevie.clip === "walk", `${name}: Stevie is not the approved model on the 30-joint rig with a walk: ${JSON.stringify(stevie)}`);
    check(Math.abs(stevie.speedMps - 0.267756) < 1e-6, `${name}: Stevie walks at ${stevie.speedMps} m/s, not 0.267756`);
    const frames = {};
    for (const step of steps) {
      const t0 = Date.now();
      await page.evaluate((config) => globalThis.lab.apply(config), step.config);
      const png = await page.evaluate(() => globalThis.lab.frame());
      const detail = await detailOf(page, png);
      const after = await page.evaluate(() => globalThis.lab.status());
      check(!after.failure, `${name}: ${step.id} failed: ${after.failure}`);
      check(notBlank(detail), `${name}: ${step.id} looks blank (${detail.colours} colours, ${(detail.detailedShare * 100).toFixed(1)}% of it with detail)`);
      check(errors.length === 0, `${name}: ${step.id} raised ${errors.join("; ")}`);
      frames[step.id] = png;
      log(`${step.id} renders (${detail.colours} colours, ${(detail.detailedShare * 100).toFixed(0)}% detailed, ${Math.round((Date.now() - t0) / 1000)} s)`);
    }
    const probeError = await page.evaluate(() => globalThis.lab.probeError());
    check(!probeError || !steps.some((step) => step.config.probes), `${name}: light probes could not bake, so the probe configs drew without them: ${probeError}`);
    if (frames["preset:ultra"] && frames["preset:low"]) {
      const diff = pictureDiff(await pixels(page, frames["preset:ultra"]), await pixels(page, frames["preset:low"]));
      check(clearlyDifferent(diff), `${name}: Ultra and Low look the same: ${diff.changedTiles} of ${diff.tiles} tiles differ, worst ${diff.worstTile.score.toFixed(1)}`);
    }
    if (walk) {
      // The walk: Stevie moves along his loop between two clock times in the close-up; night differs from dusk.
      await page.evaluate((c) => globalThis.lab.apply(c), PRESETS.low);
      await page.evaluate(() => globalThis.lab.setView("close"));
      await page.evaluate(() => globalThis.lab.freeze(1));
      const a = await page.evaluate(() => globalThis.lab.frame());
      await page.evaluate(() => globalThis.lab.freeze(1.3));
      const b = await page.evaluate(() => globalThis.lab.frame());
      const walked = await differing(page, a, b);
      check(walked > 50, `${name}: the walk changed only ${walked} px`);
      await page.evaluate(() => globalThis.lab.setState("night"));
      const night = await page.evaluate(() => globalThis.lab.frame());
      check((await differing(page, b, night)) > 200, `${name}: night looks like dusk`);
      log(`walk changes ${walked} px; night differs from dusk`);
    }
    if (runner) {
      // The runner through its panel: the sweep's first config and two ceiling steps, with no times on a software GPU.
      const sweep = await page.evaluate(() => globalThis.labRunner.runSweep({ warmupMs: 50, holdMs: 150, maxSteps: 1 }));
      check(sweep.software === true && sweep.steps.length === 1, `${name}: the sweep did not run: ${JSON.stringify(sweep).slice(0, 300)}`);
      check(sweep.steps.every((s) => s.measurement === null && !s.error && s.screenshot.startsWith("data:image/")), `${name}: the sweep reported times, errors or no screenshot on a software GPU`);
      const ceiling = await page.evaluate(() => globalThis.labRunner.findCeiling({ warmupMs: 50, holdMs: 150, maxSteps: 2 }));
      check(ceiling.software === true && ceiling.held === false && ceiling.steps.every((s) => s.measurement === null), `${name}: the ceiling search reported times on a software GPU`);
      const triangles = await page.evaluate(() => globalThis.labRunner.findTriangleBudget({ warmupMs: 50, holdMs: 150, maxSteps: 2 }));
      check(
        triangles.software === true && triangles.steps.length === 2 && triangles.held === null && triangles.estimatedTriangles === null && triangles.noLimitUpTo === null && triangles.steps.every((s) => s.measurement === null && !s.error),
        `${name}: the triangle budget run did not run cleanly on a software GPU: ${JSON.stringify(triangles).slice(0, 300)}`,
      );
      // The cast budget and the soak: two short steps each, no times on a software GPU, and three raccoons draw more.
      const cast = await page.evaluate(() => globalThis.labRunner.findCastBudget({ warmupMs: 50, holdMs: 150, maxSteps: 2 }));
      check(
        cast.software === true && cast.steps.length === 2 && cast.steps.every((s) => s.measurement === null && !s.error) && cast.steps[1].triangles > cast.steps[0].triangles,
        `${name}: the cast budget run did not run cleanly on a software GPU: ${JSON.stringify(cast).slice(0, 300)}`,
      );
      const soak = await page.evaluate(() => globalThis.labRunner.runSoak({ seconds: 2, windowS: 1, warmupMs: 50, holdMs: 150 }));
      check(soak.software === true && soak.steps.length === 2 && soak.steps.every((s) => s.measurement === null && !s.error), `${name}: the soak did not run cleanly on a software GPU: ${JSON.stringify(soak).slice(0, 300)}`);
      // Geometry detail must really add triangles, and draw the same yard: midpoint splits keep every shape. The
      // comparison is region by region, so it also catches a small prop whose normals or UVs break, and the same frames
      // with one prop deliberately spoiled prove the comparison sees that.
      const counts = await page.evaluate(async (medium) => {
        const lab = globalThis.lab;
        const base = lab.status().config;
        const shots = {};
        await lab.apply({ ...medium, coat: base.coat, furMode: base.furMode, detail: 1 });
        lab.freeze(4);
        shots.plain = lab.frame();
        const plain = lab.status().triangles;
        await lab.apply({ ...medium, coat: base.coat, furMode: base.furMode, detail: 4 });
        shots.four = lab.frame();
        const four = lab.status().triangles;
        const one = { ...medium, coat: base.coat, furMode: base.furMode, detail: 1 };
        await lab.apply(one);
        const broken = {};
        const tried = {};
        for (const kind of ["normals", "uvs"]) {
          broken[kind] = await lab.breakProp(kind);
          tried[kind] = lab.breakPropTried();
          // Each shot after a fresh apply of the same config: the spoil is in the attributes' own values, so it stays,
          // and whatever breakProp's own frames left behind does not (#143 review: a lamp drawn brighter after them).
          await lab.apply(one);
          shots[kind] = lab.frame();
          await lab.breakProp(null);
          await lab.apply(one);
          // The control: with the prop put back the picture must be plain's, so a caught break is the prop's and not
          // the scene drifting.
          shots[`${kind}Restored`] = lab.frame();
        }
        lab.freeze(null);
        await lab.apply(base);
        return { plain, four, shots, broken, tried };
      }, PRESETS.medium);
      if (process.env.LAB_FRAMES_DIR) {
        await mkdir(process.env.LAB_FRAMES_DIR, { recursive: true });
        for (const [key, url] of Object.entries(counts.shots)) await writeFile(path.join(process.env.LAB_FRAMES_DIR, `${backend}-${key}.png`), Buffer.from(url.split(",")[1], "base64"));
        await writeFile(path.join(process.env.LAB_FRAMES_DIR, `${backend}-broken.json`), JSON.stringify(counts.broken, null, 2));
      }
      check(counts.four > counts.plain, `${name}: Geometry detail 4× did not add triangles (${counts.plain} → ${counts.four})`);
      const plainPixels = await pixels(page, counts.shots.plain);
      const fourDiff = pictureDiff(plainPixels, await pixels(page, counts.shots.four));
      const where = (d) => `worst tile ${d.worstTile.score.toFixed(1)} of 255 at (${d.worstTile.x}, ${d.worstTile.y}), ${d.changedTiles} of ${d.tiles} tiles changed, whole-frame mean ${d.meanDiff.toFixed(2)}`;
      check(samePicture(fourDiff), `${name}: Geometry detail 4× changed the picture: ${where(fourDiff)}`);
      const spoiled = {};
      for (const kind of ["normals", "uvs"]) {
        check(counts.broken[kind], `${name}: no prop shows at least 0.5% of the frame with ${kind} whose break visibly changes 0.2% of it (lab.breakProp), so the picture check's own proof could not run; tried ${JSON.stringify(counts.tried[kind])}`);
        spoiled[kind] = pictureDiff(plainPixels, await pixels(page, counts.shots[kind]));
        check(!samePicture(spoiled[kind]), `${name}: the picture check missed a prop (${counts.broken[kind].name}, ${(counts.broken[kind].coverage * 100).toFixed(1)}% of the frame, the break moves ${(counts.broken[kind].changed * 100).toFixed(1)}% of the pixels) with broken ${kind}: ${where(spoiled[kind])}`);
        const restored = pictureDiff(plainPixels, await pixels(page, counts.shots[`${kind}Restored`]));
        check(samePicture(restored), `${name}: with ${counts.broken[kind].name}'s ${kind} put back the picture still differs from plain, so the broken-${kind} proof could be the scene drifting: ${where(restored)}`);
        check(worstTileOn(spoiled[kind], counts.broken[kind].box), `${name}: the worst tile with broken ${kind} is not on ${counts.broken[kind].name} (box ${JSON.stringify(counts.broken[kind].box)}): ${where(spoiled[kind])}`);
      }
      const brokenNote = ["normals", "uvs"].map((kind) => `broken ${kind} of ${counts.broken[kind].name} (${(counts.broken[kind].coverage * 100).toFixed(1)}% of the frame visible, box ${(counts.broken[kind].boxCoverage * 100).toFixed(1)}%, the break moves ${(counts.broken[kind].changed * 100).toFixed(1)}% of the pixels) caught, worst tile ${spoiled[kind].worstTile.score.toFixed(1)}, ${(spoiled[kind].changedShare * 100).toFixed(1)}% of tiles changed`).join("; ");
      const copy = await page.evaluate(() => {
        const button = [...document.querySelectorAll(".ql button")].find((b) => b.textContent === "Copy results");
        return { enabled: Boolean(button && !button.disabled), text: globalThis.labRunner.copied() };
      });
      check(copy.enabled, `${name}: no enabled "Copy results" button after the runs`);
      // No frame time of any kind, under any key, in what Copy results copies or in the reports Download JSON saves.
      const times = /"(frameMs\w*|gpuMs\w*|softwareMs|softwareFrameMs|p50|p95)":\s*[-0-9{]/u;
      const slim = JSON.parse(copy.text);
      const timeColumns = ["frameMsP50", "frameMsP95", "frameMsP99", "missedPct", "gpuMsP50", "gpuMsP95", "cpuMsP50", "cpuMsP95"].map((c) => slim.columns.indexOf(c));
      check(slim.reports.length === 5 && slim.reports.every((r) => r.steps.every((row) => timeColumns.every((i) => row[i] == null))), `${name}: Copy results carries software frame times`);
      check(!times.test(JSON.stringify([sweep, ceiling, triangles, cast, soak])), `${name}: the runner's reports carry software frame times`);
      check(errors.length === 0, `${name}: the runner raised ${errors.join("; ")}`);
      log(`runner: sweep ${sweep.steps.length} step, ceiling ${ceiling.steps.length} steps, triangle budget ${triangles.steps.length} steps, cast ${cast.steps.length} steps (${cast.steps[0].triangles} → ${cast.steps[1].triangles} triangles), soak ${soak.steps.length} windows, software, no times; detail 4× ${counts.plain} → ${counts.four} triangles, same picture (worst tile ${fourDiff.worstTile.score.toFixed(1)}, ${(fourDiff.changedShare * 100).toFixed(1)}% of tiles changed, whole-frame mean ${fourDiff.meanDiff.toFixed(2)}); ${brokenNote}; copied ${copy.text.length} chars`);
    }
    if (runner || backend === "webgl2") await checkGroom(page, backend, errors);
  } finally {
    await browser.close();
  }
}

// Kirk's approved Stevie (c1 of #107 with the cleaner face of #114, re-rigged with his six clips in #112): the source
// GLB's sha256, as its manifest's contentHash records it. Other candidates had the same triangle and joint counts, so
// the hash is what tells them apart.
const STEVIE_SHA256 = "47d649aa861bc965545de678c8413b06b7a43365f4470eb3bb90c5c1f535929b";

/** The sha256 of the model file the page loaded, fetched again from the URL Stevie reports. */
async function loadedSha256(page) {
  return page.evaluate(async () => {
    const bytes = await fetch(new URL(globalThis.lab.stevie().url, document.baseURI)).then((r) => r.arrayBuffer());
    return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
  });
}

const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance * Math.abs(b);

async function checkGroom(page, backend, errors, out) {
  if (await page.locator(".ql.collapsed").count()) await page.locator(".ql-head").click();
  const reportCount = await page.evaluate(() => globalThis.labRunner.reports().length);
  await page.getByRole("group", { name: "Preset", exact: true }).getByRole("button", { name: "Medium", exact: true }).click();
  const apply = page.getByRole("button", { name: /^Apply \d+ changes?$/ });
  if (await apply.isVisible()) {
    await apply.click();
    await page.waitForFunction(() => !document.querySelector(".ql.busy"));
  }
  await page.evaluate(async () => {
    await globalThis.lab.setView("yard");
    await globalThis.lab.setState("dusk");
    globalThis.lab.freeze(1);
  });
  const initial = await page.evaluate(() => globalThis.lab.stevie());
  check(initial.source === "assets/models/stevie/stevie.glb" && initial.triangles === 59847 && initial.joints === 30, `${backend}: wrong approved model: ${JSON.stringify(initial)}`);
  // The loaded file is the web media built from the approved model: its bytes match web-media.json, whose source hash is the approved model's.
  const webMedia = JSON.parse(await readFile(path.join(repo, "references/web-media/web-media.json"), "utf8")).files["stevie.glb"];
  const loaded = await loadedSha256(page);
  check(webMedia.sourceSha256 === STEVIE_SHA256 && loaded === webMedia.sha256 && initial.contentHash === STEVIE_SHA256, `${backend}: loaded model is not the approved model's web media: ${JSON.stringify({ url: initial.url, loaded, webMedia: webMedia.sha256, contentHash: initial.contentHash })}`);
  // The quantized media keeps its scale in the inverse bind matrices; the lab must find it, not assume metres.
  check(initial.metresPerUnit.every((m) => m > 0.2 && m < 0.6) && initial.metresPerUnit.every((m) => near(m, initial.metresPerUnit[0], 1e-3)), `${backend}: compressed media's bind scale not found: ${JSON.stringify(initial.metresPerUnit)}`);
  const download = await page.evaluate(async () => {
    const sizes = await fetch(new URL("media/manifest.json", document.baseURI)).then((r) => r.json());
    // The desktop page loads level 0 alone: the desktop levels (stevie.lodN.glb) and the phone set ship beside it, unloaded.
    const bytes = Object.entries(sizes).filter(([key]) => !key.startsWith("source/") && !/^stevie\.lod\d\.glb$/u.test(key) && !/(^|\/)stevie\.phone\./u.test(key) && /\.(glb|ktx2)$/u.test(key)).reduce((sum, [, size]) => sum + size, 0);
    return { expected: Math.round(bytes / 1e5) / 10, actual: globalThis.lab.status().device.modelMb };
  });
  check(download.actual === download.expected, `${backend}: groom downloads missing from load report: ${JSON.stringify(download)}`);
  check(notBlank(await detailOf(page, await page.evaluate(() => globalThis.lab.frame()))), `${backend}: yard is blank`);
  await page.evaluate(() => globalThis.lab.setView("close"));
  const frames = {};
  for (const [coat, furMode, maxLengthM] of [["summer", "groomed", 0.04], ["winter", "groomed", 0.08], ["summer", "uniform", 0.012]]) {
    await page.evaluate(async ({ coat, furMode }) => {
      await globalThis.lab.apply({ ...globalThis.lab.status().config, furShells: 8, furFins: true, coat, furMode });
      globalThis.lab.freeze(1);
    }, { coat, furMode });
    const metrics = await page.evaluate(() => globalThis.lab.stevie());
    check(metrics.coat === coat && metrics.furMode === furMode && metrics.maxLengthM === maxLengthM, `${backend}: wrong groom: ${JSON.stringify(metrics)}`);
    check(metrics.drawnMaxLengthM?.length === 3 && metrics.drawnMaxLengthM.every((m) => near(m, maxLengthM, 1e-6)), `${backend}: ${coat} ${furMode} fur is not drawn at ${maxLengthM} m: ${JSON.stringify(metrics.drawnMaxLengthM)}`);
    if (furMode === "groomed") {
      check(["length", "direction", "density"].every((kind) => metrics.groom?.[kind] === `assets/models/stevie/stevie.groom.${coat}.${kind}.ktx2`), `${backend}: wrong seasonal map paths: ${JSON.stringify(metrics.groom)}`);
      check(metrics.baseColor === "assets/models/stevie/stevie.baseColor.ktx2" && metrics.eyesMask === "assets/models/stevie/stevie.eyes.mask.ktx2", `${backend}: missing base colour or eye mask`);
      check(metrics.winterTint === (coat === "winter" ? "assets/models/stevie/stevie.tint.winter.ktx2" : null), `${backend}: wrong winter tint`);
    }
    frames[`${coat}:${furMode}`] = await page.evaluate(() => globalThis.lab.frame());
    if (out) {
      await mkdir(out, { recursive: true });
      await writeFile(path.join(out, `${backend}-${coat}-${furMode}.png`), Buffer.from(frames[`${coat}:${furMode}`].split(",")[1], "base64"));
    }
    console.log(`lab groom (${backend}): ${coat} ${furMode} renders, maxLengthM=${maxLengthM}`);
  }
  check((await differing(page, frames["summer:groomed"], frames["winter:groomed"])) > 50, `${backend}: winter does not change the coat`);
  check((await differing(page, frames["summer:groomed"], frames["summer:uniform"])) > 20, `${backend}: groomed shells look identical to uniform shells`);
  await page.evaluate(async () => {
    await globalThis.lab.apply({ ...globalThis.lab.status().config, coat: "winter", furMode: "groomed", antialias: "traa" });
    globalThis.lab.freeze(1.1);
  });
  check(notBlank(await detailOf(page, await page.evaluate(() => globalThis.lab.frame()))), `${backend}: temporal groom rendering is blank`);
  console.log(`lab groom (${backend}): winter fins and temporal antialiasing render`);
  // The controls edit the draft, Apply updates both the scene and its reported config.
  await page.getByRole("group", { name: "Coat", exact: true }).getByRole("button", { name: "Winter", exact: true }).click();
  await page.getByRole("group", { name: "Fur material", exact: true }).getByRole("button", { name: "Groomed", exact: true }).click();
  await page.getByRole("button", { name: /^Apply \d+ changes?$/ }).click();
  await page.waitForFunction(() => globalThis.lab.status().config.coat === "winter" && globalThis.lab.status().config.furMode === "groomed" && !document.querySelector(".ql.busy"));
  const comparison = await page.evaluate(() => globalThis.labRunner.compareFur({ presets: ["medium"], maxSteps: 2, warmupMs: 50, holdMs: 150 }));
  check(comparison.kind === "fur" && comparison.coat === "winter" && comparison.steps.length === 6, `${backend}: missing comparison steps`);
  check(comparison.steps.every((s) => !s.error && s.measurement === null), `${backend}: comparison errors or fabricated software times: ${JSON.stringify(comparison.steps.map(({id,error,measurement}) => ({id,error,measurement})))}`);
  check(comparison.costs.length === 1 && comparison.costs[0].gpuMsP50 === null && comparison.costs[0].cpuMsP50 === null, `${backend}: fabricated cost deltas`);
  const [uniform, groomed] = comparison.steps;
  check(uniform.config.furMode === "uniform" && groomed.config.furMode === "groomed", `${backend}: missing paired materials`);
  check(JSON.stringify({ ...uniform.config, furMode: "groomed" }) === JSON.stringify(groomed.config), `${backend}: preset pair has different settings`);
  check(comparison.castBudgets.length === 2 && comparison.castBudgets.every((r) => r.gpuMsPerRaccoon === null && r.cpuMsPerRaccoon === null && r.held === null), `${backend}: invalid software cast budgets`);
  const castSteps = comparison.steps.slice(2);
  check(castSteps.map((s) => s.config.cast).join(",") === "1,3,1,3", `${backend}: cast counts are not paired`);
  check(castSteps[1].triangles > castSteps[0].triangles && castSteps[3].triangles > castSteps[2].triangles, `${backend}: cast clones do not add groomed geometry`);
  check(JSON.stringify({ ...comparison.castBudgets[0].base, furMode: "groomed" }) === JSON.stringify(comparison.castBudgets[1].base), `${backend}: cast effects differ`);
  const copied = JSON.parse(await page.evaluate(() => globalThis.labRunner.copied()));
  const added = copied.reports.at(-1);
  check(copied.reports.length === reportCount + 1 && added.kind === "fur" && added.costs.length === 1 && added.costs[0].cpuMsP50 === null && added.castBudgets.length === 2, `${backend}: comparison missing from Copy results`);
  check(errors.length === 0, `${backend}: page errors: ${errors.join("; ")}`);
  console.log(`lab groom (${backend}): controls, paired preset/cast steps and exported results pass; software timings suppressed`);
  return initial;
}

/** The issue 81 path: shipped media, both coat renders and paired measurements through the real page. */
async function groomJourney(args) {
  ensureChromium();
  await buildSite(SITE);
  const site = await staticServer(SITE);
  const browser = await chromium.launch({ headless: true, args: SWIFTSHADER_FLAGS });
  try {
    let compressed;
    for (const backend of args.backend && args.backend !== "both" ? [args.backend] : ["webgpu", "webgl2"]) {
      console.log(`lab groom (${backend}): opening approved Stevie in the yard`);
      const { page, context, status, errors } = await open(browser, site.url, { backend, width: Number(args.width ?? 640), height: Number(args.height ?? 360), ui: true, extra: { t: "1", preset: "medium", idle: "1" } });
      check(status.backend === backend && status.software, `${backend}: expected software ${backend}`);
      check(status.config.coat === "summer" && status.config.furMode === "groomed", `${backend}: summer groom is not the default`);
      compressed = await checkGroom(page, backend, errors, args.out);
      await context.close();
    }
    console.log("lab groom: opening source media for compatibility");
    const source = await open(browser, site.url, { backend: args.backend === "webgl2" ? "webgl2" : "webgpu", width: Number(args.width ?? 640), height: Number(args.height ?? 360), extra: { t: "1", preset: "medium", idle: "1", media: "source" } });
    const sourceMetrics = await source.page.evaluate(() => globalThis.lab.stevie());
    check(sourceMetrics.triangles === 59847 && sourceMetrics.groom.length === "assets/models/stevie/stevie.groom.summer.length.png" && sourceMetrics.baseColor === "assets/models/stevie/stevie.baseColor.png", "source media did not retain the uncompressed model and maps");
    check(notBlank(await detailOf(source.page, await source.page.evaluate(() => globalThis.lab.frame()))) && source.errors.length === 0, "source media failed to render");
    check((await loadedSha256(source.page)) === STEVIE_SHA256, "source media did not load the approved GLB");
    // Both files are the same raccoon in metres: the source's units are metres, and the bind-pose sizes agree.
    check(sourceMetrics.metresPerUnit.every((m) => near(m, 1, 1e-3)), `source media is not in metres: ${JSON.stringify(sourceMetrics.metresPerUnit)}`);
    check(sourceMetrics.bindSizeM.every((m, i) => near(compressed.bindSizeM[i], m, 0.005)), `compressed and source bind sizes differ: ${JSON.stringify({ compressed: compressed.bindSizeM, source: sourceMetrics.bindSizeM })}`);
    check(sourceMetrics.drawnMaxLengthM?.every((m) => near(m, 0.04, 1e-6)), `source summer fur is not drawn at 0.04 m: ${JSON.stringify(sourceMetrics.drawnMaxLengthM)}`);
    await source.context.close();
    console.log(`lab groom: uncompressed source media renders; metres per unit ${compressed.metresPerUnit.map((m) => m.toFixed(4))} (web media) and ${sourceMetrics.metresPerUnit.map((m) => m.toFixed(4))} (source), bind size ${compressed.bindSizeM.map((m) => m.toFixed(3))} m and ${sourceMetrics.bindSizeM.map((m) => m.toFixed(3))} m`);
  } finally {
    await browser.close();
    site.server.close();
  }
}

/** What the drawn level must be, from the manifest: [file, triangles, minScreenHeight] for the phone tier, finest first. */
async function phoneChain() {
  const { model } = JSON.parse(await readFile(path.join(repo, "assets/models/stevie/manifest.json"), "utf8"));
  const heights = Object.fromEntries(model.chain.levels.map((l) => [l.level, l.minScreenHeight]));
  const phone = model.chain.tiers.find((t) => t.name === "phone").levels.map((level) => {
    const entry = Object.values(model.tiers.phone.levels).find((l) => l.level === level);
    return { file: path.basename(entry.path), level, triangles: entry.triangles, minScreenHeight: heights[level], sha256: entry.sha256, textureMaxPx: entry.textureMaxPx };
  });
  return { phone, mainTriangles: model.triangles };
}

/** The drawn level, once a frame has drawn it, from a view ("far" is the zoomed-out yard). */
const drawn = (page, view) =>
  page.evaluate(async (view) => {
    await globalThis.lab.setView(view);
    globalThis.lab.frame();
    return globalThis.lab.status().stevie;
  }, view);

/** Bytes, in MB as the page rounds them, of the web media files whose keys match. */
const mediaMb = (page, pattern) =>
  page.evaluate(async (source) => {
    const sizes = await fetch(new URL("media/manifest.json", document.baseURI)).then((r) => r.json());
    const match = new RegExp(source, "u");
    return Math.round(Object.entries(sizes).filter(([key]) => !key.startsWith("source/") && match.test(key)).reduce((sum, [, size]) => sum + size, 0) / 1e5) / 10;
  }, pattern.source);

async function checkLevels(browser, siteUrl, backend, chain) {
  const [near, far] = chain.phone;
  // ---- A phone: the phone levels, switched by Stevie's height on screen ----
  const phone = await open(browser, siteUrl, { backend, width: 640, height: 360, ui: true, extra: { t: "1", preset: "medium", idle: "1", platform: "phone" } });
  const { page, errors } = phone;
  check(phone.status.platform === "phone" && phone.status.software, `${backend}: expected a software phone page`);
  const web = JSON.parse(await readFile(path.join(repo, "references/web-media/web-media.json"), "utf8")).files;
  // Only the phone set loaded: neither stevie.glb nor its 2048 px maps were downloaded, and the load report is the
  // props and the phone files alone.
  const phoneSet = /^stevie\.phone\.|^assets\/models\/stevie\/stevie\.phone\./;
  const phoneLoad = await page.evaluate(() => globalThis.lab.status().device);
  const propsMb = await mediaMb(page, /^props\/.*\.glb$/);
  const phoneMb = await mediaMb(page, phoneSet);
  check(phoneLoad.levelsMb.single === null && phoneLoad.levelsMb.phone === phoneMb && Math.abs(phoneLoad.modelMb - (propsMb + phoneMb)) <= 0.2, `${backend}: the phone page did not load only the phone set: ${JSON.stringify({ device: phoneLoad, propsMb, phoneMb })}`);
  // Stevie is a third of the frame in the close-up and about 7% in the yard, both above the finest level's 5%; the
  // zoomed-out yard (the "far" view, in the panel as Zoomed out) puts him below it, so it draws the coarsest level.
  const close = await drawn(page, "close");
  const yard = await drawn(page, "far");
  const framed = await drawn(page, "yard");
  const expected = (h) => chain.phone.find((l) => h >= l.minScreenHeight) ?? far;
  check(framed.file === expected(framed.screenHeight).file, `${backend}: the yard as framed (height ${framed.screenHeight}) draws ${framed.file}, not ${expected(framed.screenHeight).file}`);
  for (const [view, seen, level] of [["close-up", close, near], ["zoomed-out yard", yard, far]]) {
    check(seen.mode === "phone" && seen.file === level.file && seen.level === level.level && seen.triangles === level.triangles, `${backend}: the ${view} draws ${JSON.stringify(seen)}, not ${level.file} with ${level.triangles} triangles`);
    check(seen.textureMaxPx === 1024, `${backend}: the ${view}'s level draws with ${seen.textureMaxPx} px textures, not 1024`);
  }
  check([19747, 5975].includes(close.triangles) && [19747, 5975].includes(yard.triangles) && close.triangles !== yard.triangles, `${backend}: the levels' triangle counts are not 19747 and 5975`);
  check(close.screenHeight >= near.minScreenHeight && yard.screenHeight < near.minScreenHeight, `${backend}: Stevie's screen heights ${close.screenHeight} (close-up) and ${yard.screenHeight} (zoomed out) do not straddle ${near.minScreenHeight}`);
  // The loaded bytes are the web media built from the manifest's file, not the 59,847-triangle model.
  for (const [view, level] of [["close", near], ["far", far]]) {
    await drawn(page, view);
    const entry = web[level.file];
    check(entry?.sourceSha256 === level.sha256 && (await loadedSha256(page)) === entry.sha256, `${backend}: the loaded ${view} file is not the web media of ${level.file}`);
  }
  await drawn(page, "close");
  const frame = await page.evaluate(() => globalThis.lab.frame());
  check(notBlank(await detailOf(page, frame)), `${backend}: the phone close-up is blank`);
  console.log(`lab levels (${backend}): phone draws ${near.file} (${close.triangles} triangles, height ${close.screenHeight}) in the close-up, ${framed.file} in the yard as framed (height ${framed.screenHeight}) and ${far.file} (${yard.triangles}, height ${yard.screenHeight}) zoomed out, ${close.textureMaxPx} px`);
  // The panel's control: level 0 only, then back to the phone levels.
  if (await page.locator(".ql.collapsed").count()) await page.locator(".ql-head").click();
  const levelsGroup = page.getByRole("group", { name: "Stevie's levels", exact: true });
  await levelsGroup.getByRole("button", { name: "Level 0 only", exact: true }).click();
  await page.getByRole("button", { name: /^Apply \d+ changes?$/ }).click();
  await page.waitForFunction(() => globalThis.lab.status().config.levels === "single" && !document.querySelector(".ql.busy"));
  const single = await drawn(page, "close");
  check(single.mode === "single" && single.file === "stevie.glb" && single.triangles === chain.mainTriangles, `${backend}: the panel's level 0 control draws ${JSON.stringify(single)}`);
  const singleMb = await mediaMb(page, /^stevie\.glb$|^assets\/models\/stevie\/stevie\.(?!phone\.)[^/]*\.ktx2$/);
  const both = await page.evaluate(() => globalThis.lab.status().device);
  check(both.levelsMb.single === singleMb && both.levelsMb.phone === phoneMb && both.modelMb === phoneLoad.modelMb, `${backend}: level 0 loaded on demand is not reported on its own: ${JSON.stringify({ device: both, singleMb, phoneMb })}`);
  // The panel's Zoomed out view draws the coarsest phone level.
  await levelsGroup.getByRole("button", { name: "Phone levels", exact: true }).click();
  await page.getByRole("button", { name: /^Apply \d+ changes?$/ }).click();
  await page.waitForFunction(() => globalThis.lab.status().config.levels === "phone" && !document.querySelector(".ql.busy"));
  await page.getByRole("group", { name: "Camera view", exact: true }).getByRole("button", { name: "Zoomed out", exact: true }).click();
  await page.waitForFunction(() => globalThis.lab.status().view === "far");
  check((await drawn(page, "far")).file === far.file, `${backend}: the panel's Zoomed out view does not draw ${far.file}`);
  await levelsGroup.getByRole("button", { name: "Level 0 only", exact: true }).click();
  await page.getByRole("button", { name: /^Apply \d+ changes?$/ }).click();
  await page.waitForFunction(() => globalThis.lab.status().config.levels === "single" && !document.querySelector(".ql.busy"));
  await levelsGroup.getByRole("button", { name: "Phone levels", exact: true }).click();
  await page.getByRole("button", { name: /^Apply \d+ changes?$/ }).click();
  await page.waitForFunction(() => globalThis.lab.status().config.levels === "phone" && !document.querySelector(".ql.busy"));
  check((await drawn(page, "close")).file === near.file, `${backend}: the panel did not return to the phone levels`);
  // Compare levels: each preset once on level 0 and once on the phone levels, as framed and zoomed out, no times on a software GPU.
  await drawn(page, "close");
  const reportCount = await page.evaluate(() => globalThis.labRunner.reports().length);
  const comparison = await page.evaluate(() => globalThis.labRunner.compareLevels({ presets: ["medium", "low"], warmupMs: 50, holdMs: 150 }));
  check(comparison.kind === "levels" && comparison.software === true && comparison.view === "close" && JSON.stringify(comparison.views) === JSON.stringify(["close", "far"]) && comparison.steps.length === 8, `${backend}: Compare levels did not run its eight steps: ${JSON.stringify(comparison).slice(0, 300)}`);
  check(comparison.downloadMb.single === singleMb && comparison.downloadMb.phone === phoneMb, `${backend}: Compare levels does not report each set's download: ${JSON.stringify(comparison.downloadMb)}`);
  check(comparison.steps.every((s) => !s.error && s.measurement === null && s.screenshot.startsWith("data:image/")), `${backend}: Compare levels errors, times or no screenshot on a software GPU: ${JSON.stringify(comparison.steps.map(({ id, error, measurement }) => ({ id, error, measurement })))}`);
  check(comparison.costs.length === 4 && comparison.costs.every((c) => Object.entries(c).every(([key, value]) => ["preset", "view", "level"].includes(key) || value === null)), `${backend}: Compare levels fabricated costs: ${JSON.stringify(comparison.costs)}`);
  check(JSON.stringify(comparison.costs.map((c) => [c.view, c.level])) === JSON.stringify([["close", near.level], ["close", near.level], ["far", far.level], ["far", far.level]]), `${backend}: Compare levels did not measure both phone levels: ${JSON.stringify(comparison.costs)}`);
  for (const [index, level] of [[0, near], [4, far]]) {
    const [level0, levelled] = comparison.steps.slice(index, index + 2);
    check(level0.config.levels === "single" && levelled.config.levels === "phone" && JSON.stringify({ ...level0.config, levels: "phone" }) === JSON.stringify(levelled.config), `${backend}: the comparison pair differs in more than the levels`);
    check(level0.stevie.file === "stevie.glb" && level0.stevie.triangles === chain.mainTriangles && levelled.stevie.file === level.file && levelled.stevie.triangles === level.triangles, `${backend}: the pair did not draw level 0 and ${level.file}: ${JSON.stringify([level0.stevie, levelled.stevie])}`);
  }
  check((await page.evaluate(() => globalThis.lab.status().config.levels)) === "phone", `${backend}: Compare levels did not restore the page's levels`);
  const copied = JSON.parse(await page.evaluate(() => globalThis.labRunner.copied()));
  const added = copied.reports.at(-1);
  check(copied.reports.length === reportCount + 1 && added.kind === "levels" && added.costs.length === 4 && added.costs.every((c) => c.gpuMsP50 === null && c.frameMsP95 === null), `${backend}: Compare levels missing from Copy results or carries times`);
  const timeColumns = ["frameMsP50", "frameMsP95", "frameMsP99", "gpuMsP50", "gpuMsP95", "cpuMsP50", "cpuMsP95"].map((c) => copied.columns.indexOf(c));
  check(added.steps.every((row) => timeColumns.every((i) => row[i] == null)), `${backend}: Copy results carries software frame times for Compare levels`);
  const downloaded = await page.evaluate(() => JSON.stringify(globalThis.labRunner.reports().at(-1).steps.map(({ screenshot, ...rest }) => rest)));
  check(!/"(frameMs\w*|gpuMs\w*|cpuMs\w*)":\s*[-0-9{]/u.test(downloaded), `${backend}: the downloaded Compare levels JSON carries software frame times`);
  check(errors.length === 0, `${backend}: page errors on the phone page: ${errors.join("; ")}`);
  console.log(`lab levels (${backend}): the phone page downloaded ${phoneLoad.modelMb} MB (props ${propsMb} MB, phone levels ${phoneMb} MB); level 0, loaded only when asked, is ${singleMb} MB`);
  console.log(`lab levels (${backend}): panel control, Compare levels (${comparison.steps.length} steps: level 0 against ${near.file} as framed and ${far.file} zoomed out) and exported results pass; software timings suppressed`);
  await phone.context.close();
  // ---- A desktop: today's single level 0 ----
  const desktop = await open(browser, siteUrl, { backend, width: 640, height: 360, extra: { t: "1", preset: "medium", idle: "1" } });
  const base = await drawn(desktop.page, "close");
  check(desktop.status.platform === "desktop" && base.mode === "single" && base.file === "stevie.glb" && base.level === 0 && base.triangles === chain.mainTriangles && base.textureMaxPx === 2048, `${backend}: desktop does not draw the 59847-triangle main file at 2048 px: ${JSON.stringify(base)}`);
  const farBase = await drawn(desktop.page, "yard");
  check(farBase.file === "stevie.glb", `${backend}: desktop switched level in the yard: ${JSON.stringify(farBase)}`);
  check(desktop.errors.length === 0, `${backend}: page errors on the desktop page: ${desktop.errors.join("; ")}`);
  console.log(`lab levels (${backend}): desktop draws ${base.file} (${base.triangles} triangles, ${base.textureMaxPx} px) in both views`);
  await desktop.context.close();
}

/** The issue 113 path: the phone levels, their switch, Compare levels and the desktop's level 0, through the real page. */
async function levelsJourney(args) {
  ensureChromium();
  await buildSite(SITE);
  const site = await staticServer(SITE);
  try {
    await checkLevelsOn(site.url, args);
  } finally {
    site.server.close();
  }
}

async function checkLevelsOn(url, args) {
  const chain = await phoneChain();
  const browser = await chromium.launch({ headless: true, args: SWIFTSHADER_FLAGS });
  try {
    for (const backend of args.backend && args.backend !== "both" ? [args.backend] : ["webgpu", "webgl2"]) await checkLevels(browser, url, backend, chain);
  } finally {
    await browser.close();
  }
}

const metresBetween = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * One frame at a frozen page time: the canvas, the clip playing, Stevie's place and his skeleton's pose (each joint's
 * local rotation). The rain moves with the same clock, so the pixels alone cannot tell that the pose changed; the
 * joints can.
 */
async function motionFrame(page, t) {
  return page.evaluate((t) => {
    globalThis.lab.freeze(t);
    const frame = globalThis.lab.frame();
    return { frame, ...globalThis.lab.status().stevie, pose: globalThis.lab.stevie().pose, config: globalThis.lab.status().config };
  }, t);
}

/** The largest change in any joint's rotation between two poses, in degrees. */
function poseChangeDegrees(a, b) {
  let worst = 0;
  for (let i = 0; i < a.length; i += 4) {
    const dot = Math.abs(a[i] * b[i] + a[i + 1] * b[i + 1] + a[i + 2] * b[i + 2] + a[i + 3] * b[i + 3]);
    worst = Math.max(worst, (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI);
  }
  return worst;
}

async function checkMotions(browser, siteUrl, backend, { full }) {
  // ---- ?motion=eat starts on eat; the six families one after another on the same page ----
  const desktop = await open(browser, siteUrl, { backend, width: 640, height: 360, ui: true, extra: { t: "1", preset: "medium", idle: "1", view: "close", motion: "eat" } });
  const { page, errors } = desktop;
  const start = await page.evaluate(() => ({ stevie: globalThis.lab.status().stevie, motion: globalThis.lab.status().config.motion }));
  check(start.motion === "eat" && start.stevie.clip === "eat" && start.stevie.motion === "eat", `${backend}: ?motion=eat did not start on eat: ${JSON.stringify(start)}`);
  const clipSeconds = {};
  for (const motion of MOTIONS) {
    await page.evaluate((m) => globalThis.lab.setMotion(m), motion);
    const a = await motionFrame(page, 1);
    const b = await motionFrame(page, 1.35);
    check(a.clip === motion && b.clip === motion && a.motion === motion && a.config.motion === motion, `${backend}: asking for ${motion} plays ${a.clip}`);
    check(a.clipSeconds > 0 && Number.isFinite(a.clipSeconds), `${backend}: ${motion} reports no clip length`);
    clipSeconds[motion] = a.clipSeconds;
    check(notBlank(await detailOf(page, a.frame)) && notBlank(await detailOf(page, b.frame)), `${backend}: ${motion} draws a blank frame`);
    check(Array.isArray(a.pose) && a.pose.length === 30 * 4 && b.pose?.length === a.pose.length, `${backend}: ${motion} reports no 30-joint pose`);
    // The pose is rounded to 1e-5 a component (about 0.002°), so 0.05° is the pose moving, not noise; the idle is the subtlest at about 0.4°.
    const turned = poseChangeDegrees(a.pose, b.pose);
    check(turned > 0.05,`${backend}: the pose does not change over time in ${motion} (largest joint change ${turned}°)`);
    const changed = await differing(page, a.frame, b.frame);
    const moved = metresBetween(a.position, b.position);
    if (motion === "walk") check(moved > 0.05, `${backend}: walk does not move Stevie (${moved} m)`);
    else check(moved === 0, `${backend}: ${motion} moved Stevie ${moved} m; it plays in place`);
    console.log(`lab motions (${backend}): ${motion} plays ${a.clip} (${a.clipSeconds} s), a joint turns up to ${turned.toFixed(1)}° and ${changed} pixels differ between two times, Stevie moved ${moved.toFixed(3)} m`);
  }
  // Walk, stop, walk on: he stands where he stopped and resumes from there.
  await page.evaluate(() => globalThis.lab.setMotion("walk"));
  const walking = await motionFrame(page, 20);
  await page.evaluate(() => globalThis.lab.setMotion("sniff"));
  const stopped = [await motionFrame(page, 20), await motionFrame(page, 23), await motionFrame(page, 27)];
  check(stopped.every((s) => metresBetween(s.position, walking.position) < 0.002), `${backend}: Stevie did not stay where he stopped: ${JSON.stringify([walking, ...stopped].map((s) => s.position))}`);
  await page.evaluate(() => globalThis.lab.setMotion("walk"));
  const resumed = await motionFrame(page, 27);
  const onwards = await motionFrame(page, 28);
  check(metresBetween(resumed.position, walking.position) < 0.002 && metresBetween(onwards.position, resumed.position) > 0.1, `${backend}: the walk did not resume from where Stevie stopped`);
  check(JSON.stringify(Object.keys(clipSeconds)) === JSON.stringify([...MOTIONS]), `${backend}: not every family was seen`);
  if (full) {
    // The panel's control: a draft, pending until Apply, then the clip plays.
    if (await page.locator(".ql.collapsed").count()) await page.locator(".ql-head").click();
    const group = page.getByRole("group", { name: "Stevie's motion", exact: true });
    await group.getByRole("button", { name: "Shelter", exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Stevie\'s motion"] button')].some((b) => b.textContent === "Shelter" && b.getAttribute("aria-pressed") === "true"));
    check((await page.evaluate(() => globalThis.lab.status().config.motion)) === "walk", `${backend}: the motion control applied before Apply`);
    await page.getByRole("button", { name: "Apply", exact: false }).first().click();
    await page.waitForFunction(() => globalThis.lab.status().config.motion === "shelter" && !document.querySelector(".ql.busy"));
    const applied = await motionFrame(page, 2);
    check(applied.clip === "shelter" && applied.config.motion === "shelter", `${backend}: the panel's Apply did not play shelter: ${applied.clip}`);
    console.log(`lab motions (${backend}): the panel's control applies shelter`);
  }
  check(errors.length === 0, `${backend}: page errors on the motions page: ${errors.join("; ")}`);
  await desktop.context.close();
  if (!full) return;
  // ---- A phone page switches level with the camera and keeps the motion ----
  const phone = await open(browser, siteUrl, { backend, width: 640, height: 360, extra: { t: "1", preset: "medium", idle: "1", platform: "phone", motion: "play" } });
  const files = new Set();
  for (const view of ["close", "far", "close"]) {
    const seen = await phone.page.evaluate(async (view) => {
      await globalThis.lab.setView(view);
      globalThis.lab.frame();
      return globalThis.lab.status().stevie;
    }, view);
    files.add(seen.file);
    check(seen.clip === "play" && seen.motion === "play", `${backend}: the phone ${view} view drew ${seen.file} playing ${seen.clip}, not play`);
  }
  check(files.size === 2, `${backend}: the phone page did not switch level (${[...files]})`);
  check(phone.errors.length === 0, `${backend}: page errors on the phone page: ${phone.errors.join("; ")}`);
  console.log(`lab motions (${backend}): a phone level switch (${[...files].join(", ")}) keeps play`);
  await phone.context.close();
}

async function checkMotionsOn(url, args, options) {
  const browser = await chromium.launch({ headless: true, args: SWIFTSHADER_FLAGS });
  try {
    for (const backend of args.backend && args.backend !== "both" ? [args.backend] : ["webgpu", "webgl2"]) await checkMotions(browser, url, backend, options);
  } finally {
    await browser.close();
  }
}

/** The issue 112 path: each motion's clip through the real page. */
async function motionsJourney(args) {
  ensureChromium();
  await buildSite(SITE);
  const site = await staticServer(SITE);
  try {
    await checkMotionsOn(site.url, args, { full: true });
  } finally {
    site.server.close();
  }
}

/** The quality lab's own node tests (tests/*.node.test.mjs): the shipped media (#81) and the picture checks. */
function mediaTests() {
  const dir = path.join(repo, "spikes/quality-lab/tests");
  const files = readdirSync(dir).filter((f) => f.endsWith(".node.test.mjs")).sort().map((f) => path.join(dir, f));
  const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit", env: process.env });
  if (result.status !== 0) throw new Error("the quality lab's node tests failed (see output above)");
}

async function journey(args) {
  mediaTests();
  ensureChromium();
  const started = Date.now();
  const { media } = await buildSite(SITE);
  console.log(`lab journey: built the static site (media: ${media.join(", ")})`);
  const site = await staticServer(SITE);
  const all = sweepSteps();
  const byId = (...ids) => ids.map((id) => all.find((s) => s.id === id));
  const effects = all.filter((s) => !s.id.startsWith("preset:"));
  // Every config on WebGPU (the backend the sweep's GPU times come from) and Ultra and Low on the WebGL2 fallback, in
  // three browsers: CI's runner has about two cores, and each extra browser compiles the same base shaders again on the
  // software GPU. Within a page the configs run cheapest first, so each compiles only the shaders it adds.
  const half = Math.ceil(effects.length / 2);
  const shards = [
    { name: "effects", backend: "webgpu", start: "medium", steps: [...byId("preset:medium"), ...effects.slice(0, half)], walk: true },
    { name: "presets", backend: "webgpu", start: "medium", steps: [...byId("preset:medium"), ...effects.slice(half), ...byId("preset:high", "preset:ultra", "preset:low")], runner: true },
    { name: "fallback", backend: "webgl2", start: "ultra", steps: byId("preset:ultra", "preset:low"), walk: true },
  ].filter((s) => !args.backend || args.backend === "both" || s.backend === args.backend);
  try {
    const running = shards.map((s) => shard(site.url, s));
    // Stevie's detail levels (#113: the phone levels, their switch, Compare levels and the desktop's level 0) and his
    // motions (#112, short: every clip family on the desktop page) run in a fourth browser that starts when the first
    // shard ends. At most three browsers draw at once, and the shards' long tail, when only one is still busy, is
    // not followed by the whole of both proofs. Run after the shards, they pushed CI's job past its 35 minutes.
    const firstDone = shards.length ? Promise.race(running.map((p) => p.then(() => {}, () => {}))) : Promise.resolve();
    const tail = firstDone.then(async () => {
      await checkLevelsOn(site.url, args);
      await checkMotionsOn(site.url, args, { full: false });
    });
    const results = await Promise.allSettled([...running, tail]);
    const failed = results.filter((r) => r.status === "rejected");
    for (const r of failed) console.error(`lab journey: ${r.reason?.stack ?? r.reason}`);
    if (failed.length) throw new Error(`${failed.length} of ${shards.length + 1} parts (the shards, then levels and motions) failed`);
  } finally {
    site.server.close();
  }
  console.log(`lab journey: every config renders (${Math.round((Date.now() - started) / 1000)} s, software GPU, not performance)`);
}

async function shotOne(browser, url, o) {
  const { page, context } = await open(browser, url, { backend: o.backend ?? "webgpu", width: Number(o.width ?? 1280), height: Number(o.height ?? 720), extra: { t: String(o.t ?? 2) } });
  await page.evaluate((c) => globalThis.lab.apply(c), PRESETS[o.preset ?? "high"]);
  await page.evaluate((v) => globalThis.lab.setView(v), o.view ?? "yard");
  await page.evaluate((s) => globalThis.lab.setState(s), o.state ?? "dusk");
  const png = Buffer.from((await page.evaluate(() => globalThis.lab.frame())).split(",")[1], "base64");
  const status = await page.evaluate(() => globalThis.lab.status());
  await context.close();
  return { png, status };
}

async function shot(args) {
  ensureChromium();
  await buildSite(SITE);
  const site = await staticServer(SITE);
  const browser = await chromium.launch({ headless: true, args: SWIFTSHADER_FLAGS });
  try {
    const { png, status } = await shotOne(browser, site.url, args);
    await writeFile(path.resolve(args._[1] ?? "shot.png"), png);
    console.log(JSON.stringify({ backend: status.backend, adapter: status.adapter, canvas: status.canvas }));
  } finally {
    await browser.close();
    site.server.close();
  }
}

/** The report's images: the lab at dusk and night, in the yard and the close-up (High preset, software GPU). */
async function shots(args) {
  ensureChromium();
  const outDir = path.resolve(args.out ?? path.join(repo, "references/quality-lab"));
  await mkdir(outDir, { recursive: true });
  await buildSite(SITE);
  const site = await staticServer(SITE);
  const browser = await chromium.launch({ headless: true, args: SWIFTSHADER_FLAGS });
  const records = [];
  try {
    for (const s of [
      { file: "yard-dusk.png", view: "yard", state: "dusk" },
      { file: "yard-night.png", view: "yard", state: "night" },
      { file: "close-dusk.png", view: "close", state: "dusk" },
    ]) {
      const { png, status } = await shotOne(browser, site.url, { ...s, preset: "high", width: 1280, height: 720, t: 2 });
      await writeFile(path.join(outDir, s.file), png);
      records.push({ file: s.file, sha256: createHash("sha256").update(png).digest("hex"), view: s.view, state: s.state, preset: "high", backend: status.backend, adapter: status.adapter, canvas: status.canvas, performance: false });
      console.log(`lab shots: ${s.file}`);
    }
  } finally {
    await browser.close();
    site.server.close();
  }
  const provenance = {
    what: "Screenshots of the quality lab page (spikes/quality-lab) for docs/design/quality-lab.md, drawn by `node spikes/quality-lab/scripts/lab.mjs shots` on SwiftShader (software GPU). Not performance.",
    digitalSourceType: "http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia",
    generationSpendUsd: 0,
    inputs: {
      stevie: "assets/models/stevie/stevie.glb (#107 c1, face #114; see stevie.glb.provenance.json)",
      props: "references/ceiling-3d/props (#34; CC BY 4.0, see references/ceiling-3d/provenance.json)",
    },
    records,
  };
  await writeFile(path.join(outDir, "provenance.json"), `${JSON.stringify(provenance, null, 2)}\n`);
}

const args = parseArgs(process.argv.slice(2));
const command = args._[0];
if (command === "groom") await groomJourney(args);
else if (command === "levels") await levelsJourney(args);
else if (command === "motions") await motionsJourney(args);
else if (command === "journey") await journey(args);
else if (command === "shot") await shot(args);
else if (command === "shots") await shots(args);
else {
  console.error("Usage: node spikes/quality-lab/scripts/lab.mjs groom | levels | motions | journey | shot <file> | shots");
  process.exit(2);
}
process.exit(0);
