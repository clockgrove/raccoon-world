// World-owned matting check. It measures each frame's soft edge against the known flat background (the evidence),
// then asks a decision model, through the write step's relay (halo.mjs), whether a halo of that colour is visible.
// The measurement decides nothing; the recorded answer does.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cropRgba, decodePng, encodePng } from "../../spikes/stevie-3d/scripts/png.mjs";

// RADIUS, OWN, BLEND, MIN_BG and MIN_SEP only define the measured fringe share given to the halo decision as evidence.
// None of them decides whether a frame is judged: every partly transparent pixel is a soft edge pixel.
// Px within which a soft edge pixel finds the figure colours it fades from (as Assetgrove's halo).
const RADIUS = 3;
// RGB distance from a nearby opaque colour within which a soft pixel keeps the figure's own colour (not fringe).
const OWN = 12;
// Largest RGB residual from the figure-background line for a pixel to count as a blend of the two.
const BLEND = 10;
// Smallest background share (1 - t) of a blend for it to count as fringe rather than a faint tint.
const MIN_BG = 0.2;
// Smallest figure-background RGB distance at which the blend direction is measurable.
const MIN_SEP = 12;

const here = dirname(fileURLToPath(import.meta.url));
const dist = (d, i, c) => Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]);

export function hex(s) {
  const m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (!m) throw new Error(`not a #rrggbb colour: ${s}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const toHex = (c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
export { toHex };

function neighbours(frame, x, y) {
  const { width, height, data } = frame;
  const out = [];
  for (let dy = -RADIUS; dy <= RADIUS; dy++)
    for (let dx = -RADIUS; dx <= RADIUS; dx++) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
      const j = (yy * width + xx) * 4;
      if (data[j + 3] === 255) out.push(j);
    }
  return out;
}

/**
 * Soft edge pixels (every partly transparent pixel), and of those the ones that are a blend of a nearby figure colour
 * and the background. A soft pixel with no opaque pixel within RADIUS still counts as soft; it just cannot be a blend.
 */
export function frameFringe(frame, background) {
  const { width, height, data } = frame;
  let edgePixels = 0;
  let fringePixels = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = data[i + 3];
      if (a === 0 || a === 255) continue;
      edgePixels++;
      const near = neighbours(frame, x, y);
      if (near.length === 0) continue;
      const c = [data[i], data[i + 1], data[i + 2]];
      let blend = false;
      let own = false;
      for (const j of near) {
        if (dist(data, j, c) <= OWN) {
          own = true;
          break;
        }
        const F = [data[j], data[j + 1], data[j + 2]];
        const fb = F.map((v, k) => v - background[k]);
        const len2 = fb[0] ** 2 + fb[1] ** 2 + fb[2] ** 2;
        if (Math.sqrt(len2) < MIN_SEP) continue;
        const t = Math.min(1, Math.max(0, c.reduce((s, v, k) => s + (v - background[k]) * fb[k], 0) / len2));
        const residual = Math.hypot(...c.map((v, k) => v - (background[k] + t * fb[k])));
        if (residual <= BLEND && 1 - t >= MIN_BG) blend = true;
      }
      if (!own && blend) fringePixels++;
    }
  return { edgePixels, fringePixels };
}

export const fringeShare = (h) => (h.edgePixels === 0 ? 0 : h.fringePixels / h.edgePixels);

/** Splits a horizontal strip into `count` equal frames. */
export function stripFrames(image, count) {
  const w = Math.floor(image.width / count);
  return Array.from({ length: count }, (_, k) => cropRgba(image, k * w, 0, w, image.height));
}

const pct = (v) => `${(v * 100).toFixed(1)}%`;

export const HALO_OPERATION = "matting-halo";

/** The frame over an opaque ground colour. */
export function composite(frame, ground) {
  const data = new Uint8Array(frame.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = frame.data[i + 3] / 255;
    for (let k = 0; k < 3; k++) data[i + k] = Math.round(a * frame.data[i + k] + (1 - a) * ground[k]);
    data[i + 3] = 255;
  }
  return { width: frame.width, height: frame.height, data };
}

export const compositePng = (frame, ground) => new Uint8Array(encodePng(composite(frame, ground)));

/** Soft edge pixels and the share of them that blend with the matte background: evidence, with no limit. */
export function haloEvidence(frame, matte) {
  const h = frameFringe(frame, matte);
  return { softEdgePixels: h.edgePixels, fringePixels: h.fringePixels, fringeShare: fringeShare(h) };
}

export function haloQuestion(matte) {
  const colour = toHex(matte);
  return {
    type: "boolean",
    instructions: `Is a halo or fringe of the matte colour ${colour} visible around the figure's edge in the images?`,
    whenTrue: `A rim of the matte colour ${colour} is visible around the figure's edge, on either ground.`,
    whenFalse: `The edge shows no rim of the matte colour ${colour}: it is clean, or only the figure's own colour fades out.`,
  };
}

export function haloPrompt({ frame, matte, fringeShare: share, grounds }) {
  return [
    `Frame ${frame} of a sprite strip was matted from a flat ${toHex(matte)} background.`,
    `Image 1 shows the frame on the dark ground ${grounds.dark}; image 2 shows it on the light ground ${grounds.light}.`,
    `Measured evidence: ${pct(share)} of the frame's soft edge pixels are a blend of the figure and ${toHex(matte)}.`,
    `Soft translucent edges that keep the figure's own colour, and deliberate fades, are not a halo.`,
    `Only a rim of ${toHex(matte)} left around the figure is a halo.`,
  ].join("\n");
}

/**
 * Judges each frame: one `decide` per frame with a soft edge, none otherwise.
 * `mattes` is one [r,g,b] per frame, or null where no matte background is recorded.
 */
export async function judgeStrip(frames, mattes, { grounds, decide }) {
  const g = { dark: hex(grounds.dark), light: hex(grounds.light) };
  const out = [];
  for (let i = 0; i < frames.length; i++) {
    const matte = mattes[i];
    const frame = i + 1;
    if (!matte) {
      out.push({ frame, matte: null, softEdgePixels: 0, call: null, halo: false, reason: "no matte background recorded" });
      continue;
    }
    const ev = haloEvidence(frames[i], matte);
    const base = { frame, matte: toHex(matte), softEdgePixels: ev.softEdgePixels };
    if (ev.softEdgePixels === 0) {
      out.push({ ...base, fringeShare: 0, call: null, halo: false });
      continue;
    }
    const share = Number(ev.fringeShare.toFixed(4));
    try {
      const r = await decide({
        operation: HALO_OPERATION,
        prompt: haloPrompt({ frame, matte, fringeShare: ev.fringeShare, grounds }),
        question: haloQuestion(matte),
        images: [
          { mediaType: "image/png", bytes: compositePng(frames[i], g.dark) },
          { mediaType: "image/png", bytes: compositePng(frames[i], g.light) },
        ],
      });
      if (r.answer?.type !== "boolean" || typeof r.answer.probability !== "number")
        throw new Error(`the halo decision answered ${JSON.stringify(r.answer)}, not a boolean probability`);
      const probability = r.answer.probability;
      out.push({
        ...base,
        fringeShare: share,
        halo: probability >= 0.5,
        probability,
        ...(r.confidence !== undefined && { confidence: r.confidence }),
        call: { operation: HALO_OPERATION, model: r.model, route: r.route, requestId: r.requestId, costUsd: r.costUsd },
      });
    } catch (e) {
      out.push({ ...base, fringeShare: share, call: null, halo: null, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/**
 * Each frame's known flat background, from a written strip's provenance sidecar: the `background` of the last `matte`
 * transform Assetgrove recorded for that frame (the import's per-frame background). Null for a frame with none.
 */
export function stripBackgrounds(provenance, count) {
  const out = Array.from({ length: count }, () => null);
  for (const f of provenance?.frames ?? []) {
    const matte = (f.transforms ?? []).filter((t) => t?.op === "matte" && typeof t.background === "string").at(-1);
    if (Number.isInteger(f.index) && f.index >= 0 && f.index < count && matte) out[f.index] = hex(matte.background);
  }
  return out;
}

/** The validator's decide: a POST to the write step's relay, whose URL carries the token. */
function relayDecide() {
  const url = process.env.RACCOON_HALO_DECIDE;
  return async (request) => {
    if (!url) throw new Error("no halo judge: write through node art/tools/halo.mjs");
    const body = { ...request, images: request.images.map((im) => ({ mediaType: im.mediaType, base64: Buffer.from(im.bytes).toString("base64") })) };
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) throw new Error(json.error ?? `halo judge answered ${res.status}`);
    return json;
  };
}

const line = (r) => {
  const where = `frame ${r.frame}`;
  if (r.halo === false)
    return `matting-halo: passed: ${where}: ${r.call ? `no halo visible (probability ${r.probability}, fringe share ${pct(r.fringeShare)} of ${r.softEdgePixels} soft edge pixels)` : r.reason ?? "no soft edge pixel, not judged"}`;
  if (r.halo === true)
    return `matting-halo: FAILED: ${where}: a halo of ${r.matte} is visible (probability ${r.probability}, fringe share ${pct(r.fringeShare)} of ${r.softEdgePixels} soft edge pixels)`;
  return `matting-halo: FAILED: ${where}: not judged: ${r.error}`;
};

export async function validate(manifestPath, profile, decide = relayDecide()) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const strip = resolve(here, "../..", manifest.source.path);
  const sidecar = `${strip}.provenance.json`;
  const count = manifest.frames?.count ?? 1;
  const provenance = existsSync(sidecar) ? JSON.parse(readFileSync(sidecar, "utf8")) : undefined;
  const mattes = stripBackgrounds(provenance, count);
  if (!mattes.some(Boolean)) return { lines: [`matting-halo: passed: ${manifest.source.path}: no matte background recorded in its provenance, nothing to check`], ok: true };
  const grounds = profile.animation.matting.grounds;
  const frames = await judgeStrip(stripFrames(decodePng(readFileSync(strip)), count), mattes, { grounds, decide });
  provenance.matting = { halo: { check: "art/tools/fringe.mjs", grounds, frames } };
  writeFileSync(sidecar, `${JSON.stringify(provenance, null, 2)}\n`);
  return { lines: frames.map(line), ok: frames.every((f) => f.halo === false) };
}

async function cli(argv) {
  const args = argv.slice(2);
  const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const manifest = opt("--manifest");
  if (manifest !== undefined) {
    const profile = JSON.parse(readFileSync(resolve(here, "../target-profile.json"), "utf8"));
    const { lines, ok } = await validate(resolve(manifest), profile);
    for (const l of lines) console.log(l);
    return ok ? 0 : 1;
  }
  const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--background" && args[args.indexOf(a) - 1] !== "--frames");
  const bg = opt("--background");
  const count = opt("--frames") === undefined ? 1 : Number(opt("--frames"));
  if (!file || !bg || !/^#[0-9a-f]{6}$/i.test(bg) || !Number.isInteger(count) || count < 1) {
    console.error("usage: node art/tools/fringe.mjs --manifest <manifest.json>\n       node art/tools/fringe.mjs <png> --background #rrggbb [--frames N]");
    return 2;
  }
  const evidence = stripFrames(decodePng(readFileSync(file)), count).map((f) => {
    const e = haloEvidence(f, hex(bg));
    return { softEdgePixels: e.softEdgePixels, fringeShare: Number(e.fringeShare.toFixed(4)) };
  });
  console.log(JSON.stringify({ evidence }, null, 2));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await cli(process.argv);
