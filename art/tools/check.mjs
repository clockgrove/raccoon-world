#!/usr/bin/env node
// Raccoon World's art checks, run by `bash scripts/assetgrove.sh check`. No paid model call, no key:
// Assetgrove runs for real from its pinned checkout; only the model provider is
// scripted (art/proof/provider.mjs). Clockgrove's asset validator is not published, so no check here runs it.
//
// 1. bible:       art/style-bible.md, the one style bible every Assetgrove command reads, keeps its
//                 anchors and identity locks as decided. Every
//                 positive anchor is approved material: its bytes are an entry of references/approved.json,
//                 wherever it lives, so an unpicked candidate in any folder fails (art/tools/anchors.mjs).
// 2. style:       the target profile's style matches the Clockgrove style profile
//                 (reference/asset-style.json), and its palette value is the bible's palette.
// 3. inputs:      each of Stevie's six families has its spec, brief and run settings, and one run
//                 (up to 4 candidates) forecasts at no more than $5 in an offline dry run.
// 4. proof:       an offline Assetgrove run writes Stevie's shelter strip into a throwaway copy of
//                 this repository through the write step (art/tools/halo.mjs, scripted provider). The write is refused
//                 when the recorded halo answer says a halo is visible and accepted when it says none is, on the first
//                 try, with review pending and complete provenance and each soft-edged frame's answer recorded
//                 (matting.halo); a short sheet is refused, never padded. Two run-time strips (a pale figure within 12 RGB
//                 of the #e0e0e0 matte, a translucent lantern loop) are judged through the validator and relay, and a
//                 frame with no soft edge pixel gets no call (issue 262).
// 5. licences:    every committed manifest's licence is the licence REUSE.toml gives its source file,
//                 so a CC-BY-4.0 pick can't land under the `**` MIT annotation.
// 6. gracie:      Gracie's identity lock declares exactly the decided traits (a missing, extra, changed or moved
//                 trait fails, named; her prose description is not parsed), her photos and approved views
//                 are her subject's references, her approved turnaround is Kirk's pick (c1) with its
//                 hashes and output grant, her character-3d spec names her subject and gait and the
//                 pinned Assetgrove's character-3d reader accepts it, and her turnaround run forecasts within its $5 cap (issue 50).
// 7. model3d:     the 3D target profile's shape (art/tools/model3d.mjs profile) and the pinned Assetgrove
//                 reads it, its rig and walk; Stevie's and Gracie's character-3d specs; Stevie's 3D run
//                 forecasts within $5; a scripted stage and pick write a rigged .glb with a generated idle
//                 (Assetgrove's draft motion, throwaway copy only) and walk into a throwaway copy, and the
//                 profile's validator, model3d.mjs validate, accepts it on the first try;
//                 the same model over lower budgets is flagged tier:desktop:triangles; a model's height
//                 is checked against its own spec (Stevie ten times too big is refused, an 8 m model passes
//                 against an 8 m spec); a
//                 free-plan grant is refused with exit 7 (issues 39 and 82).
// 8. cost:        recorded gateway answers (art/proof/gateway/) through a local stub of the generation lookup:
//                 a turnaround call records the cost the gateway reports for its generation (the AI SDK's
//                 getGenerationInfo), else its reservation stays its committed cost, never free, also when a
//                 reported cost rounds to 0 in the ledger main() writes (art/tools/turnaround.mjs, issue 140).
// 9. fringe:     the profile's matting section (art/tools/fringe.mjs) has no fringeShare limit or calibration and
//                 records the dark and light grounds the halo question shows each frame on (issue 262).
// 10. facts:     the 3D spike's media decisions read structured facts (issue 142): a candidate mesh by
//                 what its GLB holds (a walk file is never one), a texture cap by the manifest's tier and the
//                 cast decision (Gracie 2048 px, a phone tier its manifest's cap), an idle by what the clip
//                 declares and whether its keys move; on generated fixtures and Stevie's committed manifest.
//
// Assetgrove runs under throwaway developer settings (headless, only the scripted provider, the
// proof's provider scripts and validators approved by hash) in a temporary directory outside the
// checkout. Nothing is written into the checkout, and the check fails if anything new appears there.
//
// ASSETGROVE_DIR names the pinned checkout (default .assetgrove-src).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { haloEvidence, hex, stripBackgrounds, stripFrames } from "./fringe.mjs";
import { startHaloJudge } from "./halo.mjs";
import { decodePng, encodePng } from "../../spikes/stevie-3d/scripts/png.mjs";
import { REGISTER, registerProblems, unapprovedAnchors } from "./anchors.mjs";
import { committed, costFields, forecast, generationCost, loadRun, pending, ROUTE, VIEWS } from "./turnaround.mjs";

const run = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const assetgroveDir = resolve(process.env.ASSETGROVE_DIR ?? join(root, ".assetgrove-src"));
export const FAMILIES = ["idle", "walk", "sniff", "eat", "play", "shelter"];
const MAX_RUN_USD = 5;
const MAX_CANDIDATES = 4;
/** Gracie's identity traits as decided (#50): her identity lock's signatureFeatures, the first her signature. */
const GRACIE_TRAITS = [
  "lower body (belly, flanks and hindquarters, down over her legs) lighter, greyer, noticeably longer and shaggier than her back",
  "shorter, darker grey-brown fur on her back",
  "full dark eye mask with pale brows and a pale muzzle",
  "rounded ears with pale rims",
  "ringed tail with dark and tan bands, dark tip",
  "long-fingered hand-like front paws with dark palms; plantigrade hind feet with dark soles and pale fur over the top",
];

/** A declared trait list against the decided one, exactly: each missing, extra, changed or moved trait, named. */
function traitProblems(declared, decided) {
  if (!Array.isArray(declared)) return ["declares no signatureFeatures"];
  const problems = [];
  for (let i = 0; i < Math.max(declared.length, decided.length); i++) {
    const [ours, theirs] = [declared[i], decided[i]];
    if (ours === theirs) continue;
    const missing = theirs !== undefined && !declared.includes(theirs);
    const extra = ours !== undefined && !decided.includes(ours);
    if (missing && extra) problems.push(`trait ${i + 1} changed: "${theirs}" is now "${ours}"`);
    else if (missing) problems.push(`missing trait: "${theirs}"`);
    else if (extra) problems.push(`extra trait: "${ours}"`);
  }
  if (!problems.length && JSON.stringify(declared) !== JSON.stringify(decided))
    problems.push(`traits out of their decided order (the first is her signature): ${declared.map((t) => `"${t}"`).join(", ")}`);
  return problems;
}
const IPTC_GENERATED = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";

const failures = [];
const fail = (check, message) => failures.push(`${check}: ${message}`);
const json = async (path) => JSON.parse(await readFile(join(root, path), "utf8"));
const env = { ...process.env, NODE_NO_WARNINGS: "1" };
delete env.VERCEL_AI_GATEWAY_API_KEY; // no paid call can be made, whatever the caller's environment holds
// Assetgrove refuses a paid command (scripted ones included) when a proxy or TLS override is set and
// its settings do not allow it; the proof needs neither.
for (const name of ["NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED", "NODE_USE_ENV_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"])
  for (const key of [name, name.toLowerCase()]) delete env[key];

/**
 * Throwaway developer settings (Assetgrove 0.1): headless, only the scripted provider, and the
 * commands the proof runs approved by hash. They live in a temporary directory outside every project,
 * never in this repository; `ASSETGROVE_CONFIG` points the child at them.
 */
let settingsDir;
const approved = new Map();
async function writeSettings(file, routes) {
  const settings = {
    format: "assetgrove-settings/2",
    stateDir: join(settingsDir, "state"),
    headless: { operator: "ci:clockgrove/raccoon-world" },
    providers: { scripted: { limit: { kind: "prepaid", usd: 100 } } },
    ...(routes && { routes }),
    commands: { approved: [...approved.values()].map(({ hash, kind, argv, cwd }) => ({ hash, kind, argv, cwd })) },
  };
  await writeFile(file, `${JSON.stringify(settings, null, 2)}\n`);
  return file;
}
/**
 * The checkout's changed, untracked and ignored entries. Git collapses an ignored directory into one
 * line, so the contents of `.assetgrove/` (Assetgrove's default runs and imports directory, which an
 * owner's own imports may already have created) are listed file by file, with size and mtime, so a
 * write or rewrite inside it shows up too.
 */
async function checkoutState() {
  const { stdout } = await run("git", ["status", "--porcelain", "--ignored"], { cwd: root, maxBuffer: 16 << 20 });
  const lines = stdout.split("\n").filter(Boolean);
  const entries = await readdir(join(root, ".assetgrove"), { recursive: true }).catch(() => []);
  for (const entry of entries.sort()) {
    const info = await lstat(join(root, ".assetgrove", entry)).catch(() => undefined);
    if (info) lines.push(`.assetgrove/${entry} ${info.isDirectory() ? "dir" : `${info.size} ${info.mtimeMs}`}`);
  }
  return lines;
}
async function setUpSettings() {
  settingsDir = await mkdtemp(join(tmpdir(), "raccoon-world-assetgrove-settings-"));
  await mkdir(join(settingsDir, "state"));
  env.ASSETGROVE_CONFIG = await writeSettings(join(settingsDir, "settings.json"));
}
/**
 * Approves, in the throwaway settings, the provider script and the profile's validator a command
 * runs: their hashes come from the pinned Assetgrove's own src/approvals.ts, for the very copy used.
 */
async function approve({ script, profile, target }) {
  const { commandIdentity, scriptIdentity } = await import(pathToFileURL(join(assetgroveDir, "src/approvals.ts")).href);
  const identities = [];
  if (script) identities.push(scriptIdentity(script));
  if (profile) identities.push(commandIdentity("validator", (await json(profile)).validator.command, target));
  for (const identity of identities) approved.set(identity.hash, identity);
  await writeSettings(env.ASSETGROVE_CONFIG);
}

async function pinned(dir, pinFile, fetch) {
  const pin = (await readFile(join(root, pinFile), "utf8")).trim();
  const marker = await readFile(join(dir, ".raccoon-world-pin"), "utf8").catch(() => "");
  if (marker.trim() !== pin) throw new Error(`no ${pinFile} ${pin} checkout in ${dir}; run ${fetch}`);
}

/** Runs the pinned Assetgrove CLI with --json; resolves to { code, doc, stderr } whatever the exit. */
async function assetgrove(args, extraEnv = {}, cwd = root, via = [join(assetgroveDir, "src/cli.ts")]) {
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      [...via, ...args, "--json"],
      { cwd, env: { ...env, ...extraEnv }, maxBuffer: 64 << 20 },
    );
    return { code: 0, doc: JSON.parse(stdout), stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    let doc;
    try {
      doc = JSON.parse(error.stdout);
    } catch {
      doc = undefined;
    }
    return { code: error.code, doc, stderr: error.stderr };
  }
}

/** The write step: art/tools/halo.mjs around one Assetgrove command; { code, doc, stderr, calls } with the halo judge's call count. */
async function writeStep(args, haloAnswer) {
  const counts = join(await mkdtemp(join(tmpdir(), "raccoon-world-halo-")), "calls.json");
  try {
    const r = await assetgrove(args, { PROOF_HALO: haloAnswer, RACCOON_HALO_CALLS: counts, ASSETGROVE_DIR: assetgroveDir }, root, [
      join(root, "art/tools/halo.mjs"), "--provider-script", "art/proof/provider.mjs", "--",
    ]);
    const calls = JSON.parse(await readFile(counts, "utf8").catch(() => "{}")).calls;
    return { ...r, calls };
  } finally {
    await rm(dirname(counts), { recursive: true, force: true });
  }
}

/** A throwaway copy of this repository's working tree: tracked and unignored files only. */
async function throwawayCopy(label) {
  const dir = await mkdtemp(join(tmpdir(), `raccoon-world-${label}-`));
  (await import('node:child_process')).execFileSync('git', ['init', '-q', dir]);
  // The copy has no .git, so .assetgrove marks it as the project root the bible's references resolve in.
  await mkdir(join(dir, ".assetgrove"));
  const { stdout } = await run("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
    cwd: root,
    maxBuffer: 64 << 20,
  });
  for (const file of stdout.split("\0").filter(Boolean))
    await cp(join(root, file), join(dir, file), { recursive: true }).catch((error) => {
      if (error.code !== "ENOENT") throw error; // a tracked file deleted in the working tree
    });
  return dir;
}

/** The style view the pinned Assetgrove's stage, generate-sheet and import read from art/style-bible.md. */
async function styleView() {
  const { loadStyleBible } = await import(pathToFileURL(join(assetgroveDir, "src/inputs.ts")).href);
  return (await loadStyleBible(join(root, "art/style-bible.md"))).value;
}

async function checkBible() {
  const described = await assetgrove(["bible", "describe", "--bible", "art/style-bible.md"]);
  if (described.code !== 0) {
    fail("bible", `Assetgrove refused art/style-bible.md: ${described.doc?.error?.message ?? described.stderr}`);
    return;
  }
  const bible = described.doc;
  // Approved anchors only (issue 140): by the approved bytes in references/approved.json, wherever a file lives.
  const register = await json(REGISTER);
  for (const problem of await registerProblems(root, register)) fail("bible", problem);
  for (const problem of await unapprovedAnchors(root, bible.anchors.positive, register)) fail("bible", problem);
  // The check itself: an unpicked Gracie turnaround candidate, outside every folder the old deny-list named, is refused;
  // c1's copy of her approved view is the approved bytes, so it passes.
  const unpicked = { path: "../references/gracie/turnaround-candidates/c2/turnaround-front.png" };
  if ((await unapprovedAnchors(root, [unpicked], register)).length !== 1)
    fail("bible", `an unpicked Gracie candidate as a positive anchor was not caught: ${unpicked.path}`);
  if ((await unapprovedAnchors(root, [{ path: "../references/gracie/turnaround-candidates/c1/turnaround-front.png" }], register)).length !== 0)
    fail("bible", "Kirk's pick c1, the approved bytes, must pass as an anchor wherever it lives");
  if (bible.perspective !== "../docs/design/reference/raccoon-world-reference.png")
    fail("bible", "the perspective reference must be the owner's mockup");
  const locks = bible.identities;
  const expected = {
    stevie: {
      turnaround: "../references/stevie/turnaround-three-quarter.png",
      references: [
        "../references/stevie/turnaround-front.png",
        "../references/stevie/turnaround-side.png",
        "../references/stevie/turnaround-back.png",
      ],
    },
    jimothy: {
      turnaround: "../references/jimothy/sheet-cell-03.png",
      references: ["../references/jimothy/jimothy-peanut-painted.png"],
    },
    // Kirk's pick, c1 (#50, 2026-11-11), its approved views only (photos stay subject anchors); not part of the 0.68 measurement, scored in shadow mode only.
    gracie: {
      turnaround: "../references/gracie/turnaround-three-quarter.png",
      references: [
        "turnaround-front.png", "turnaround-side.png", "turnaround-back.png",
      ].map((f) => `../references/gracie/${f}`),
    },
  };
  if (Object.keys(locks).sort().join() !== "gracie,jimothy,stevie")
    fail("bible", `identity locks must be exactly stevie, jimothy and gracie, not ${Object.keys(locks)}`);
  for (const [name, lock] of Object.entries(expected)) {
    const actual = locks[name];
    if (
      actual?.turnaround !== lock.turnaround ||
      JSON.stringify(actual?.references ?? []) !== JSON.stringify(lock.references)
    )
      fail("bible", `identity lock ${name} must be the decided set: ${lock.turnaround} ${lock.references}`);
  }
}

async function checkGracie() {
  const bible = await styleView();
  // Her identity traits are the ones her identity lock declares, compared exactly with the decided set, as the
  // identity locks are; her prose description is documentation a person reviews with the bible, not parsed here.
  const described = await assetgrove(["bible", "describe", "--bible", "art/style-bible.md"]);
  for (const problem of traitProblems(described.doc?.identities?.gracie?.signatureFeatures, GRACIE_TRAITS))
    fail("gracie", `her identity lock's signatureFeatures must be the decided traits: ${problem}`);
  // The check itself: a missing, extra, changed or moved trait fails, with the trait named.
  const [first, second, ...rest] = GRACIE_TRAITS;
  const changedTail = GRACIE_TRAITS.map((t) => (t === "ringed tail with dark and tan bands, dark tip" ? "plain tail, dark tip" : t));
  const wrong = [
    [[first, second, ...rest.slice(0, -1)], `missing trait: "${rest.at(-1)}"`],
    [[...GRACIE_TRAITS, "bright round eyes"], 'extra trait: "bright round eyes"'],
    [changedTail, 'trait 5 changed: "ringed tail with dark and tan bands, dark tip" is now "plain tail, dark tip"'],
    [[second, first, ...rest], "traits out of their decided order"],
    [undefined, "declares no signatureFeatures"],
  ];
  for (const [declared, problem] of wrong) {
    const problems = traitProblems(declared, GRACIE_TRAITS);
    if (!problems.some((p) => p.startsWith(problem)))
      fail("gracie", `a declared trait list that should fail with ${problem} gave: ${problems.join("; ") || "no problem"}`);
  }
  const references = bible.references.filter((r) => r.subject === "gracie").map((r) => r.path).sort();
  const expected = [
    "gracie-ice-cube.png", "gracie-lounging.png", "gracie-sleeping.png",
    "turnaround-back.png", "turnaround-front.png", "turnaround-side.png", "turnaround-three-quarter.png",
  ].map((f) => `../references/gracie/${f}`);
  if (JSON.stringify(references) !== JSON.stringify(expected))
    fail("gracie", `her references must be her photos and her four approved views: ${references}`);
  // Her approved turnaround is Kirk's pick, c1: the same bytes as the candidate, with its provenance.
  const approved = await json("references/gracie/provenance-turnaround.json");
  if (approved.approval?.picked !== "c1" || approved.call?.candidate !== "c1" || approved.call?.status !== "done")
    fail("gracie", "references/gracie/provenance-turnaround.json must record Kirk's pick, c1, and its call");
  if (approved.outputGrant?.license !== ROUTE.outputGrant?.license || approved.digitalSourceType !== IPTC_GENERATED)
    fail("gracie", "her approved turnaround must record its output grant and IPTC trainedAlgorithmicMedia");
  for (const name of ["turnaround.png", ...VIEWS.map((view) => `turnaround-${view}.png`)]) {
    const record = approved.files?.[name];
    const bytes = await readFile(join(root, "references/gracie", name)).catch(() => null);
    const candidate = await readFile(join(root, "references/gracie/turnaround-candidates/c1", name)).catch(() => null);
    const sha = (b) => b && createHash("sha256").update(b).digest("hex");
    if (!record || !bytes || sha(bytes) !== record.sha256 || sha(bytes) !== sha(candidate) || record.outputGrant?.license !== ROUTE.outputGrant?.license)
      fail("gracie", `references/gracie/${name} must be c1's ${name}, recorded with its hash and output grant`);
  }
  const spec = await json("art/gracie/character-3d/spec.json");
  if (spec.kind !== "character-3d" || spec.subject !== "gracie" || spec.gait !== "quadruped")
    fail("gracie", "art/gracie/character-3d/spec.json must be kind character-3d, subject gracie, gait quadruped");
  // The pinned Assetgrove's own character-3d reader must accept the spec (gait, clips, height).
  const { characterSpec } = await import(pathToFileURL(join(assetgroveDir, "src/model3d/profile.ts")).href);
  try {
    characterSpec(spec);
  } catch (error) {
    fail("gracie", `Assetgrove's character-3d reader refuses art/gracie/character-3d/spec.json: ${error.message}`);
  }
  const turnaround = await loadRun("gracie");
  if (turnaround.capUsd !== MAX_RUN_USD) fail("gracie", `the turnaround run's cap must be $${MAX_RUN_USD}`);
  try {
    forecast({ calls: [] }, turnaround, pending({ calls: [] }, turnaround.candidates));
  } catch (error) {
    fail("gracie", error.message);
  }
  if (ROUTE.outputGrant?.license !== "LicenseRef-openai-api" || ROUTE.outputGrant.relabel !== true || ROUTE.digitalSourceType !== IPTC_GENERATED)
    fail("gracie", "the turnaround route must record OpenAI's relabellable output grant and IPTC trainedAlgorithmicMedia");
  if (VIEWS.join() !== "front,three-quarter,side,back") fail("gracie", `the turnaround views must be the four views: ${VIEWS}`);
}

/**
 * Real cost (issue 140): recorded gateway answers (art/proof/gateway/) replayed through a local stub of the gateway's
 * generation lookup. Each answer's recorded cost comes back as the call's cost; with no exact cost the reservation
 * stays the committed cost, and the cap still counts it. No paid call: nothing leaves this machine.
 */
async function checkCost() {
  const dir = "art/proof/gateway";
  const recorded = [];
  for (const file of (await readdir(join(root, dir))).filter((f) => f.endsWith(".json")).sort())
    recorded.push({ file, ...(await json(`${dir}/${file}`)) });
  // The record a finished call gets (costFields, as main() writes it), counted by the run's cap (committed).
  const committedAs = (cost, expected) => {
    const call = { status: "done", reservedUsd: 0.5, ...costFields(cost) };
    const total = committed({ calls: [call] });
    return total > 0 && total === expected && (call.costUsd === undefined || call.costUsd > 0);
  };
  let current;
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://stub");
    const lookup = current?.lookup;
    const known = url.pathname === "/v1/generation" && lookup && url.searchParams.get("id") === lookup.body?.data?.id;
    response.writeHead(known ? lookup.status : 404, { "content-type": "application/json" });
    response.end(JSON.stringify(known ? lookup.body : { error: { message: "generation not found" } }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const gateway = `http://127.0.0.1:${server.address().port}/v1`;
  try {
    for (const fixture of recorded) {
      current = fixture;
      const { answer } = fixture;
      const cost = await generationCost({ body: answer.body, headers: new Headers(answer.headers), gateway, token: "recorded", waitsMs: [0, 0] });
      if (cost.usd !== fixture.expect.usd)
        fail("cost", `${dir}/${fixture.file}: the call's cost must be ${fixture.expect.usd}, got ${cost.usd} (${cost.basis})`);
      if (fixture.lookup?.status === 200 && fixture.expect.usd !== null && !cost.basis.includes("getGenerationInfo"))
        fail("cost", `${dir}/${fixture.file}: the cost must come from the AI SDK's getGenerationInfo, got: ${cost.basis}`);
      // The ledger fields turnaround.mjs's main() records for a finished call, and what the cap then counts.
      if (!committedAs(cost, cost.usd ?? 0.5)) fail("cost", `${dir}/${fixture.file}: the call must commit ${cost.usd ?? 0.5}, never 0`);
    }
    if (!recorded.some((f) => f.expect.usd === null) || !recorded.some((f) => f.lookup && f.expect.usd !== null))
      fail("cost", `${dir} must record an answer with no exact cost and one whose cost comes from the generation record`);
    // A positive cost under half a micro-dollar rounds to 0 in the ledger: the reservation must stand, not $0.
    if (!committedAs({ usd: 4e-7, basis: "a reported cost under half a micro-dollar" }, 0.5))
      fail("cost", "a reported cost that rounds to 0 must leave the reservation as the committed cost");
  } finally {
    server.close();
  }
  return recorded.length;
}

/**
 * Matting halo (issue 262): the profile no longer carries a fringe-share limit or its calibration, and records the
 * grounds the decide call shows each frame on. Whether a halo is visible is the recorded answer, proved in proof().
 */
async function checkFringe() {
  const matting = (await json("art/target-profile.json")).animation?.matting;
  if (!matting) {
    fail("fringe", "art/target-profile.json needs animation.matting");
    return;
  }
  for (const key of ["fringeShare", "calibration"])
    if (key in matting) fail("fringe", `animation.matting.${key} must be gone: a fringe share only measures the evidence, it decides nothing`);
  for (const ground of ["dark", "light"])
    if (!/^#[0-9a-f]{6}$/i.test(matting.grounds?.[ground] ?? ""))
      fail("fringe", `animation.matting.grounds.${ground} must be a #rrggbb colour`);
  return { grounds: matting.grounds, operation: matting.operation };
}

async function checkStyle() {
  const profile = await json("art/target-profile.json");
  const clockgrove = await json("reference/asset-style.json");
  const style = profile.style ?? {};
  const pairs = [
    ["alpha mode", style.alpha?.mode, clockgrove.alpha?.mode],
    ["alpha threshold (bounds)", style.alpha?.threshold, clockgrove.alpha?.boundsThreshold],
    ["colour rule", style.color?.rule === "full" ? "unrestricted" : style.color?.rule, clockgrove.colour?.mode],
  ];
  for (const [what, ours, theirs] of pairs)
    if (ours !== theirs)
      fail("style", `art/target-profile.json ${what} is ${ours}, reference/asset-style.json says ${theirs}`);
  if (style.edges !== "antialiased" || clockgrove.alpha?.mode !== "soft")
    fail("style", "antialiased edges need soft alpha in both profiles");
  const actor = clockgrove.sizes?.actor;
  if (!actor || profile.frames.width > actor.maxWidth || profile.frames.height > actor.maxHeight)
    fail("style", `the profile's ${profile.frames.width}x${profile.frames.height} frame exceeds the actor limit`);
  const bible = await styleView();
  if (JSON.stringify(profile.values?.palette) !== JSON.stringify([...bible.palette].sort()))
    fail("style", "art/target-profile.json values.palette must be the bible's palette, sorted");
  if (profile.identity?.mode !== "shadow" || profile.identity?.threshold !== 0.68)
    fail("style", "identity scoring must stay in shadow mode at the owner's 0.68 threshold");
}

/** One run's forecast per family: candidates × one sheet's dry-run forecast, plus its QA calls. */
async function checkInputs(qaPerCandidateUsd) {
  const forecasts = {};
  for (const family of FAMILIES) {
    const dir = `art/stevie/${family}`;
    let spec, settings;
    try {
      [spec, settings] = [await json(`${dir}/spec.json`), await json(`${dir}/run.json`)];
      await json(`${dir}/brief.json`);
    } catch (error) {
      fail("inputs", `${dir}: ${error.message}`);
      continue;
    }
    if (spec.assetId !== "stevie" || spec.animationFamily !== family || spec.kind !== "sprite-sheet")
      fail("inputs", `${dir}/spec.json must be Stevie's ${family} sprite sheet`);
    if (spec.keyPose !== undefined) fail("inputs", `${dir}/spec.json: the sheet path takes no key pose`);
    if (!(settings.candidates >= 1 && settings.candidates <= MAX_CANDIDATES) || settings.capUsd !== undefined)
      fail("inputs", `${dir}/run.json: at most ${MAX_CANDIDATES} candidates, and no capUsd (Assetgrove's run options carry none; a run's cap is $${MAX_RUN_USD})`);
    const perCandidateCap = MAX_RUN_USD / settings.candidates;
    const dry = await assetgrove([
      "generate-sheet", "--spec", `${dir}/spec.json`, "--bible", "art/style-bible.md",
      "--profile", "art/target-profile.json",
      "--cap", String(perCandidateCap), "--dry-run",
    ]);
    if (dry.code !== 0) {
      fail("inputs", `${family}: dry run refused: ${dry.doc?.error?.message ?? dry.stderr}`);
      continue;
    }
    const forecast = settings.candidates * (dry.doc.plan.estimateUsd + qaPerCandidateUsd);
    forecasts[family] = Math.round(forecast * 1000) / 1000;
    if (forecast > MAX_RUN_USD + 1e-9)
      fail("inputs", `${family}: one run forecasts $${forecast.toFixed(3)}, over its $${MAX_RUN_USD} cap`);
  }
  return forecasts;
}

/** REUSE.toml's annotations, in file order: { paths: [glob], precedence, license }. */
export function reuseAnnotations(text) {
  return text.split(/^\[\[annotations\]\]\s*$/m).slice(1).map((block) => {
    const pathLine = block.match(/^path\s*=\s*(.+)$/m)?.[1] ?? "";
    return {
      paths: [...pathLine.matchAll(/"([^"]+)"/g)].map((m) => m[1]),
      precedence: block.match(/^precedence\s*=\s*"([^"]+)"/m)?.[1] ?? "closest",
      license: block.match(/^SPDX-License-Identifier\s*=\s*"([^"]+)"/m)?.[1],
    };
  });
}

const globRegex = (glob) =>
  new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\0/g, ".*")}$`);

/** The licence REUSE.toml gives a path: the last matching override, else the last match. */
export function reuseLicense(annotations, path) {
  const matches = annotations.filter((a) => a.paths.some((g) => globRegex(g).test(path)));
  const overrides = matches.filter((a) => a.precedence === "override");
  return (overrides.at(-1) ?? matches.at(-1))?.license;
}

/** Problems where a manifest's licence differs from REUSE.toml's licence for its source file. */
export function licenceMismatches(manifests, reuseText) {
  const annotations = reuseAnnotations(reuseText);
  return manifests
    .map((m) => ({ m, reuse: reuseLicense(annotations, m.source.path) }))
    .filter(({ m, reuse }) => reuse !== m.license)
    .map(({ m, reuse }) =>
      `${m.source.path} is ${m.license} in its manifest but ${reuse ?? "unannotated"} in REUSE.toml; add an override annotation for it`);
}

async function checkLicences() {
  const reuse = await readFile(join(root, "REUSE.toml"), "utf8");
  const manifests = [];
  for (const asset of await readdir(join(root, "assets/manifests")))
    for (const file of await readdir(join(root, "assets/manifests", asset)))
      if (file.endsWith(".json")) manifests.push(await json(`assets/manifests/${asset}/${file}`));
  for (const problem of licenceMismatches(manifests, reuse)) fail("licences", problem);
  // The check itself: a CC-BY-4.0 strip under only the `**` MIT annotation must be caught.
  const ccBy = { license: "CC-BY-4.0", source: { path: "assets/source/stevie/shelter.png" } };
  if (licenceMismatches([ccBy], reuse).length !== 1)
    fail("licences", "a CC-BY-4.0 strip without a REUSE override annotation was not caught");
  return manifests.length;
}

/** A 32x32 soft-edged figure: an ellipse of one colour whose alpha ramps to 0 across its edge. */
function softFigure(rgb, size = 32) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot((x - size / 2 + 0.5) / 12, (y - size / 2 + 0.5) / 12);
      const a = Math.round(255 * Math.min(1, Math.max(0, (1.25 - d) / 0.35)));
      data.set([...rgb, a], (y * size + x) * 4);
    }
  return { width: size, height: size, data };
}

function stripOf(frames) {
  const { width, height } = frames[0];
  const data = new Uint8Array(width * frames.length * height * 4);
  frames.forEach((f, i) => {
    for (let y = 0; y < height; y++) data.set(f.data.subarray(y * width * 4, (y + 1) * width * 4), (y * width * frames.length + i * width) * 4);
  });
  return encodePng({ width: width * frames.length, height, data });
}

/** Runs the validator on one run-time strip against the relay; { code, output, record } (the sidecar's matting.halo.frames). */
async function validateStrip(target, judge, name, frames, matte, halo) {
  const manifest = `assets/manifests/proof/${name}.json`;
  const png = `assets/source/proof/${name}.png`;
  await mkdir(join(target, "assets/manifests/proof"), { recursive: true });
  await mkdir(join(target, "assets/source/proof"), { recursive: true });
  await writeFile(join(target, manifest), JSON.stringify({ assetId: "proof", animationFamily: name, source: { path: png }, frames: { count: frames.length, width: frames[0].width, height: frames[0].height } }));
  await writeFile(join(target, png), stripOf(frames));
  await writeFile(join(target, `${png}.provenance.json`), JSON.stringify({ frames: frames.map((_, index) => ({ index, transforms: [{ op: "matte", background: matte }] })) }));
  let code = 0;
  let output;
  try {
    const r = await run(process.execPath, ["art/tools/fringe.mjs", "--manifest", manifest], { cwd: target, env: { ...env, PROOF_HALO: halo, RACCOON_HALO_DECIDE: judge.url } });
    output = r.stdout;
  } catch (error) {
    code = error.code;
    output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
  }
  const sidecar = JSON.parse(await readFile(join(target, `${png}.provenance.json`), "utf8"));
  return { code, output, record: sidecar.matting?.halo?.frames ?? [] };
}

/**
 * Run-time strips judged through the validator and the relay (issue 262): the recorded answer alone refuses or
 * accepts them. A pale figure within 12 RGB of the #e0e0e0 matte, and a translucent lantern loop (frame 1 faded,
 * frame 2 as committed with no soft edge pixel, so it gets no call), and a rain loop made wholly translucent (every
 * figure pixel at alpha 128, half-way to the matte), whose soft pixels lie beyond RADIUS of any opaque one yet are judged.
 */
async function proveHaloRecorded(target) {
  const judge = await startHaloJudge({ providerScript: join(root, "art/proof/provider.mjs") });
  process.env.PROOF_HALO = "none";
  try {
    const matte = "#e0e0e0";
    const pale = [0xd9, 0xda, 0xdb];
    if (Math.hypot(...pale.map((c, i) => c - hex(matte)[i])) > 12) fail("proof", "the pale figure must be within 12 RGB of the matte");
    const lantern = decodePng(await readFile(join(root, "assets/source/lantern/loop.png")));
    const [f1, f2] = stripFrames(lantern, 2);
    const faded = { width: f1.width, height: f1.height, data: new Uint8Array(f1.data) };
    const alphaAt = (x, y) => (x < 0 || y < 0 || x >= f1.width || y >= f1.height ? 0 : f1.data[(y * f1.width + x) * 4 + 3]);
    for (let y = 0; y < f1.height; y++)
      for (let x = 0; x < f1.width; x++) {
        const a = alphaAt(x, y);
        if (a > 0 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => alphaAt(x + dx, y + dy) === 0))
          faded.data[(y * f1.width + x) * 4 + 3] = Math.round(a * 0.5);
      }
    const m = hex(matte);
    const ghost = stripFrames(decodePng(await readFile(join(root, "assets/source/rain/loop.png"))), 3).map((f) => {
      const data = new Uint8Array(f.data);
      for (let i = 0; i < data.length; i += 4)
        if (data[i + 3] > 0) {
          for (let k = 0; k < 3; k++) data[i + k] = Math.round((data[i + k] + m[k]) / 2);
          data[i + 3] = 128;
        }
      return { width: f.width, height: f.height, data };
    });
    const cases = [
      { name: "rain", frames: ghost, calls: 3, soft: [true, true, true] },
      { name: "pale", frames: [softFigure(pale), softFigure(pale)], calls: 2, soft: [true, true] },
      { name: "lantern", frames: [faded, f2], calls: 1, soft: [true, false] },
    ];
    for (const c of cases) {
      const evidence = c.frames.map((f) => haloEvidence(f, hex(matte)).softEdgePixels > 0);
      if (JSON.stringify(evidence) !== JSON.stringify(c.soft)) fail("proof", `${c.name}: soft-edged frames are ${evidence}, expected ${c.soft}`);
      for (const halo of ["visible", "none"]) {
        process.env.PROOF_HALO = halo;
        const before = judge.calls();
        const r = await validateStrip(target, judge, c.name, c.frames, matte, halo);
        const made = judge.calls() - before;
        if (made !== c.calls) fail("proof", `${c.name} (${halo}): ${made} decide calls, expected ${c.calls}, one per soft-edged frame`);
        if (halo === "visible" ? r.code !== 1 || !/^matting-halo: FAILED: frame \d+: /m.test(r.output) : r.code !== 0 || /FAILED/.test(r.output))
          fail("proof", `${c.name}: an answer of ${halo === "visible" ? "a visible halo must refuse" : "no halo must accept"} the strip (exit ${r.code}):\n${r.output}`);
        const wanted = halo === "visible";
        c.soft.forEach((soft, i) => {
          const f = r.record[i];
          if (!f || f.frame !== i + 1 || f.softEdgePixels > 0 !== soft || f.halo !== (soft ? wanted : false) || (soft ? !f.call : f.call !== null))
            fail("proof", `${c.name} (${halo}): frame ${i} is recorded as ${JSON.stringify(f)}`);
        });
      }
    }
  } finally {
    await judge.close();
  }
}

async function proof() {
  const target = await throwawayCopy("proof");
  const imports = await mkdtemp(join(tmpdir(), "raccoon-world-imports-"));
  const sheetArgs = [
    "generate-sheet", "--spec", "art/stevie/shelter/spec.json", "--bible", "art/style-bible.md",
    "--profile", "art/target-profile.json",
    "--cap", "1.25", "--imports", imports, "--runs", join(imports, "runs"), "--provider-script", "art/proof/provider.mjs",
  ];
  try {
    await approve({ script: join(root, "art/proof/provider.mjs"), profile: "art/target-profile.json", target });
    // A short sheet is refused loudly (exit 5) and nothing reaches the target.
    const short = await assetgrove(sheetArgs, { PROOF_SHEET_FIGURES: "3" });
    if (short.code !== 5 || short.doc?.error?.code !== "qa_found_nothing")
      fail("proof", `a 3-figure sheet for a 4-frame spec must be refused with exit 5, got ${short.code}`);

    // Round 2: the same request in round 1 would resume the short sheet's journal, not draw again.
    const sheet = await assetgrove([...sheetArgs, "--round", "2"]);
    if (sheet.code !== 0) {
      fail("proof", `generate-sheet failed: ${sheet.doc?.error?.message ?? sheet.stderr}`);
      return;
    }
    const importDir = sheet.doc.importDir;
    if (sheet.doc.grouping?.status !== "proposed") fail("proof", "Assetgrove must only propose a grouping");
    const writeArgs = ["write-families", "--import", importDir, "--grouping", "art/proof/grouping.json", "--target", target];
    // The recorded answer decides: a visible halo refuses the write, one judged call per soft-edged frame.
    const refused = await writeStep(writeArgs, "visible");
    const refusedOutput = refused.doc?.families?.[0]?.result?.validator?.output ?? JSON.stringify(refused.doc);
    if (refused.code === 0 || refused.doc?.families?.[0]?.result?.validator?.accepted !== false || !/^matting-halo: FAILED: frame \d+: /m.test(refusedOutput))
      fail("proof", `an answer of a visible halo must refuse the write (exit ${refused.code}):\n${refusedOutput}\n${refused.stderr}`);
    const written = await writeStep(writeArgs, "none");
    const family = written.doc?.families?.[0];
    if (written.code !== 0 || family?.result?.validator?.accepted !== true) {
      fail(
        "proof",
        `the profile's validator did not accept the strip on the first try (exit ${written.code}):\n` +
          (family?.result?.validator?.output ?? written.doc?.error?.message ?? written.stderr),
      );
      return;
    }
    const manifest = JSON.parse(await readFile(join(target, "assets/manifests/stevie/shelter.json"), "utf8"));
    const provenance = JSON.parse(
      await readFile(join(target, "assets/source/stevie/shelter.png.provenance.json"), "utf8"),
    );
    const png = await readFile(join(target, manifest.source.path));
    const spec = await json("art/stevie/shelter/spec.json");
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const p = manifest.provenance;
    const expectations = [
      ["review pending", manifest.review.status === "pending" && manifest.review.reviewer === null],
      ["generated source", manifest.source.kind === "generated"],
      ["MIT as Clockgrove work", manifest.license === "MIT" && manifest.source.creator === "Clockgrove"],
      ["model, provider, route, terms version", ["model", "provider", "route", "providerTermsVersion"].every((k) => typeof p[k] === "string" && p[k].length > 0)],
      ["commercial grant that allows relabelling", p.outputGrant?.commercial === true && p.outputGrant?.relabel === true],
      ["IPTC trainedAlgorithmicMedia in provenance", provenance.digitalSourceType === IPTC_GENERATED],
      ["IPTC trainedAlgorithmicMedia in the PNG", png.includes(Buffer.from("trainedAlgorithmicMedia"))],
      ["identity scored in shadow mode at 0.68, nothing filtered", provenance.identity?.mode === "shadow" && provenance.identity?.threshold === 0.68 && provenance.identity?.filtered === false],
      ["only scripted calls, nothing spent", provenance.calls.every((c) => c.route.startsWith("scripted:")) && provenance.costUsd === 0],
      ["the spec's atlas slot", same(manifest.atlas, spec.fields.atlas)],
      ["the spec's accessibility label", manifest.accessibilityLabel === spec.fields.accessibilityLabel],
      ["the spec's semantic and footprint", same(manifest.semantic, spec.fields.semantic) && same(manifest.footprint, spec.fields.footprint)],
      ["the strip's frame grid", manifest.frames.width === 32 && manifest.frames.height === 32 && manifest.frames.count === 4],
    ];
    for (const [what, ok] of expectations) if (!ok) fail("proof", `the written strip lacks: ${what}`);
    const frames = provenance.matting?.halo?.frames ?? [];
    const soft = frames.filter((f) => f.softEdgePixels > 0);
    if (frames.length !== manifest.frames.count || frames.some((f, i) => f.frame !== i + 1 || f.halo !== false))
      fail("proof", `the provenance must record each frame's answer, none with a halo: ${JSON.stringify(frames)}`);
    if (soft.length < 1 || soft.some((f) => !f.call?.route?.startsWith("scripted:")) || frames.some((f) => f.softEdgePixels === 0 && f.call !== null))
      fail("proof", `each soft-edged frame needs a scripted call in the provenance and the others none: ${JSON.stringify(frames)}`);
    if (written.calls !== soft.length || refused.calls !== soft.length)
      fail("proof", `the judge must be called once per soft-edged frame (${soft.length}); refused write ${refused.calls}, accepted write ${written.calls}`);
    await proveHaloRecorded(target);
    const { stdout: attr } = await run("git", ["check-attr", "filter", "--", manifest.source.path], { cwd: root });
    if (!attr.trim().endsWith(": lfs")) fail("proof", `${manifest.source.path} is not stored in Git LFS by .gitattributes`);
    const reuse = await readFile(join(root, "REUSE.toml"), "utf8");
    if (!/path = "\*\*"[\s\S]*?SPDX-License-Identifier = "MIT"/.test(reuse))
      fail("proof", "REUSE.toml no longer covers generated assets as MIT");
    for (const problem of licenceMismatches([manifest], reuse)) fail("proof", problem);
    // Agent QA's vision checks for one candidate, forecast offline on the written strip.
    const qa = await assetgrove([
      "animation-qa", "--strip", join(target, manifest.source.path), "--profile", "art/target-profile.json",
      "--family", "shelter", "--spec", "art/stevie/shelter/spec.json", "--out", join(imports, "qa"), "--dry-run",
    ]);
    if (qa.code !== 0) fail("proof", `animation-qa dry run refused: ${qa.doc?.error?.message ?? qa.stderr}`);
    return { validator: family.result.validator.output, qaPerCandidateUsd: qa.doc?.plan?.estimateUsd ?? 0 };
  } finally {
    await rm(target, { recursive: true, force: true });
    await rm(imports, { recursive: true, force: true });
  }
}

/**
 * The 3D target profile (issue 39): its shape, Stevie's and Gracie's character-3d specs, Stevie's run
 * forecast, and the offline hand-off: a scripted `stage` and a `pick` through the profile into a
 * throwaway copy, accepted by the profile's validator on the first try; an over-budget model flagged;
 * a free-plan grant refused with exit 7.
 */
async function checkModel3d() {
  const PROFILE = "art/target-profile-3d.json";
  const SPEC = "art/stevie/character-3d/spec.json";
  const { checkProfile, validateModel } = await import(pathToFileURL(join(root, "art/tools/model3d.mjs")).href);
  const { characterSpec } = await import(pathToFileURL(join(assetgroveDir, "src/model3d/profile.ts")).href);
  const { model3dSettings } = await import(pathToFileURL(join(assetgroveDir, "src/model3d/profile.ts")).href);
  const { loadRig } = await import(pathToFileURL(join(assetgroveDir, "src/model3d/rig/template.ts")).href);
  const profile = await json(PROFILE);
  for (const problem of checkProfile(profile)) fail("model3d", `${PROFILE}: ${problem.code}: ${problem.detail}`);
  // The pinned Assetgrove reads the profile, its rig template and its gaits.
  try {
    model3dSettings(profile);
    await loadRig(profile, join(root, "art"));
  } catch (error) {
    fail("model3d", `Assetgrove refuses ${PROFILE}: ${error.message}`);
  }
  const m = profile.model3d;
  const walk = m.gaits?.walk ?? {};
  const decided = { backArchDeg: 22, hipHeightRatio: 1.1, headPitchDeg: 28, tailPitchDeg: 18, strideBodyLengths: 0.26 };
  for (const [key, value] of Object.entries(decided))
    if (walk[key] !== value) fail("model3d", `the walk's ${key} must be #88's ${value}, not ${walk[key]}`);
  const template = await json(`art/${m.rig?.template}`);
  for (const ear of ["ear_l", "ear_r"])
    if (template.joints?.find((j) => j.name === ear)?.parent !== "head") fail("model3d", `the rig needs ${ear} on the head`);
  if (!template.feet?.every((f) => f.plantigrade === true)) fail("model3d", "every raccoon foot must be plantigrade");
  if (JSON.stringify(m.groom?.seasons) !== JSON.stringify(["summer", "winter"]))
    fail("model3d", "model3d.groom.seasons must be summer and winter");
  if (m.tiers?.phone?.status !== "pending") fail("model3d", "the phone tier stays pending until Kirk's device run");
  if (profile.license !== "MIT" || (profile.acceptedLicenses ?? []).length !== 0)
    fail("model3d", "the 3D profile ships MIT only: Tripo paid-plan output, relabelled");

  const required = m.clipSets?.[m.rig?.kind]?.required ?? [];
  for (const name of ["stevie", "gracie"]) {
    const path = `art/${name}/character-3d/spec.json`;
    const spec = await json(path);
    try {
      characterSpec(spec);
    } catch (error) {
      fail("model3d", `Assetgrove's character-3d reader refuses ${path}: ${error.message}`);
    }
    for (const clip of spec.clips ?? [])
      if (!required.includes(clip)) fail("model3d", `${path}: clip ${clip} is not in the raccoon clip set`);
  }
  const stevie = await json(SPEC);
  if (stevie.assetId !== "stevie" || stevie.subject !== "stevie" || stevie.gait !== "quadruped")
    fail("model3d", `${SPEC} must be Stevie's quadruped character-3d spec`);
  if (JSON.stringify(stevie.clips) !== JSON.stringify(required))
    fail("model3d", `${SPEC} must list the raccoon clip set: ${required}`);
  for (const clip of stevie.clips) {
    const source = stevie.fields?.clipSources?.[clip];
    const generated = (m.clipSets?.[m.rig?.kind]?.generated ?? []).includes(clip);
    if (source !== (generated ? "generated" : "library"))
      fail("model3d", `${SPEC}: clip ${clip} must come from ${generated ? "the generated gait" : "the provider's library"}`);
  }

  // Stevie's committed chain (#113) is checked level by level against the tier that draws it.
  const steviePath = "assets/models/stevie/manifest.json";
  const stevieManifest = await json(steviePath);
  const levelFiles = new Map();
  for (const entry of [...Object.values(stevieManifest.model?.levels ?? {}), ...Object.values(stevieManifest.model?.tiers ?? {}).flatMap((t) => Object.values(t.levels ?? {}))])
    levelFiles.set(entry.path, await readFile(join(root, entry.path)).catch(() => undefined));
  const sideMaps = async (node) => {
    if (node && typeof node === "object" && typeof node.path === "string") levelFiles.set(node.path, await readFile(join(root, node.path)).catch(() => undefined));
    else for (const value of Object.values(node ?? {})) if (value && typeof value === "object") await sideMaps(value);
  };
  await sideMaps(stevieManifest.model);
  const stevieInput = {
    heightM: stevie.heightM,
    glb: new Uint8Array(await readFile(join(root, stevieManifest.source.path))),
    templateBytes: new Uint8Array(await readFile(join(root, "art", m.rig.template))),
    readBytes: (path) => (levelFiles.has(path) ? levelFiles.get(path) : undefined),
  };
  const chained = validateModel({ profile, manifest: stevieManifest, ...stevieInput });
  // Height against the model's own spec (issue 142): Stevie's committed model is his spec's 0.45 m; the same
  // model exported ten times too big is refused; an 8 m cedar or house wall passes against an 8 m spec.
  const scaled = (factor) => {
    const copy = structuredClone(stevieManifest);
    copy.model.bounds.max[1] *= factor;
    return copy;
  };
  const heightRefused = (result) => result.refusals.some((r) => r.code === "manifest:bounds");
  if (chained.flags.some((f) => f.code === "height:unspecified")) fail("model3d", "Stevie's model must be checked against his spec's heightM");
  if (!heightRefused(validateModel({ profile, manifest: scaled(10), ...stevieInput })))
    fail("model3d", "Stevie exported ten times too big (4.5 m against his 0.45 m spec) must be refused with manifest:bounds");
  const tall = scaled(8 / stevieManifest.model.bounds.max[1]);
  if (heightRefused(validateModel({ profile, manifest: tall, ...stevieInput, heightM: 8 })))
    fail("model3d", "an 8 m model must pass against an 8 m spec");
  const { heightProblems } = await import(pathToFileURL(join(root, "art/tools/model3d-sidefiles.mjs")).href);
  const box = (h) => ({ min: [-1, 0, -1], max: [1, h, 1] });
  const heightCases = [
    ["an 8 m cedar against its 8 m spec", box(8), 8, false],
    ["a 7.8 m house wall against its 8 m spec", box(7.8), 8, false],
    ["a 0.45 m character against its 0.45 m spec", box(0.45), 0.45, false],
    ["a 0.45 m character exported ten times too big", box(4.5), 0.45, true],
    ["a 0.45 m character exported ten times too small", box(0.045), 0.45, true],
  ];
  for (const [what, bounds, heightM, refused] of heightCases)
    if (heightProblems(bounds, heightM).refusals.length > 0 !== refused) fail("model3d", `${what} must be ${refused ? "refused" : "accepted"}`);
  if (!heightProblems(box(8), undefined).flags.some((f) => f.code === "height:unspecified"))
    fail("model3d", "a model with no spec height must carry the height:unspecified flag");
  for (const [what, bounds, refused] of [
    ["a 45 m model with no spec height", box(45), true],
    ["a 0.45 m model with no spec height", box(0.45), false],
  ])
    if (heightProblems(bounds, undefined).refusals.length > 0 !== refused) fail("model3d", `${what} must be ${refused ? "refused" : "accepted"}`);
  if (!chained.accepted || chained.flags.some((f) => f.code.startsWith("tier:")))
    fail("model3d", `Stevie's chain must be accepted with no tier flag: ${JSON.stringify([...chained.refusals, ...chained.flags.filter((f) => f.code.startsWith("tier:"))])}`);
  // His motions (#112): every family of the clip set is generated, so none is missing, and each declared motion is
  // looping or a one-shot that blends in from the idle and back out to it, as the committed clips record. Every
  // level file, desktop and phone, carries all six clips.
  if (chained.flags.some((f) => f.code.startsWith("clip-missing:")))
    fail("model3d", `Stevie must have every clip of the raccoon set: ${JSON.stringify(chained.flags.filter((f) => f.code.startsWith("clip-missing:")))}`);
  if ((stevieManifest.model?.missingClips ?? []).length !== 0) fail("model3d", `${steviePath}: model.missingClips must be empty`);
  for (const [family, motion] of Object.entries(m.motions ?? {})) {
    if (m.gaits?.[family]) fail("model3d", `model3d.motions.${family} is also a gait`);
    if (motion.loop === false && motion.idle !== "idle") fail("model3d", `model3d.motions.${family} is a one-shot, so it must blend from the idle (idle: "idle")`);
    const clip = stevieManifest.model?.clips?.find((c) => c.name === family);
    if (!clip || clip.loop !== motion.loop || clip.generated !== true)
      fail("model3d", `${steviePath}: the ${family} clip must be generated with loop ${motion.loop}, not ${JSON.stringify(clip)}`);
  }
  const { parseGlb } = await import(pathToFileURL(join(root, "art/tools/model3d-sidefiles.mjs")).href);
  for (const [path, bytes] of [[stevieManifest.source.path, stevieInput.glb], ...[...levelFiles].filter(([p]) => p.endsWith(".glb"))]) {
    const names = bytes ? (parseGlb(new Uint8Array(bytes)).json.animations ?? []).map((a) => a.name) : [];
    for (const family of required) if (!names.includes(family)) fail("model3d", `${path} lacks the ${family} clip`);
  }
  const tight = structuredClone(profile);
  tight.model3d.tiers.phone.character.triangles = 15000;
  const tightened = validateModel({ profile: tight, manifest: stevieManifest, ...stevieInput });
  if (!tightened.flags.some((f) => f.code === "tier:phone:triangles" && f.detail.includes("level 1")))
    fail("model3d", "a phone triangle budget of 15000 must flag tier:phone:triangles naming level 1");
  const tampered = structuredClone(stevieManifest);
  tampered.model.tiers.phone.levels.lod1.sha256 = "0".repeat(64);
  if (!validateModel({ profile, manifest: tampered, ...stevieInput }).refusals.some((r) => r.code === "manifest:levels"))
    fail("model3d", "a phone level whose sha256 is wrong must be refused with manifest:levels");
  const uncovered = structuredClone(stevieManifest);
  delete uncovered.model.tiers.phone.levels.lod1;
  if (!validateModel({ profile, manifest: uncovered, ...stevieInput }).refusals.some((r) => r.code === "manifest:levels" && r.detail.includes("level 1")))
    fail("model3d", "a phone level model.chain.tiers lists with no file in model.tiers.phone.levels must be refused with manifest:levels");

  // Stevie's 3D run (up to 4 candidates) forecasts within its cap, offline, on the real routes.
  const settings = await json("art/stevie/character-3d/run.json");
  const runs = await mkdtemp(join(tmpdir(), "raccoon-world-runs3d-"));
  const target = await throwawayCopy("model3d");
  const base = ["--spec", SPEC, "--bible", "art/style-bible.md", "--profile", PROFILE, "--runs", runs];
  try {
    const dry = await assetgrove([
      "stage", ...base, "--candidates", String(settings.candidates), "--cap", String(MAX_RUN_USD), "--dry-run",
    ]);
    if (dry.code !== 0) fail("model3d", `Stevie's 3D run does not fit its $${MAX_RUN_USD} cap: ${dry.doc?.error?.message ?? dry.stderr}`);
    if (!(settings.candidates <= MAX_CANDIDATES) || settings.capUsd !== undefined)
      fail("model3d", `art/stevie/character-3d/run.json: at most ${MAX_CANDIDATES} candidates, and no capUsd`);

    // The hand-off Clockgrove takes (assetgrove#137): Clockgrove's clip fields, look-dev maps embedded.
    const clipFields = { name: "name", durationMs: "durationMs", loop: "loop", generated: "generated" };
    if (m.motions?.idle?.loop !== true) fail("model3d", "model3d.motions.idle must declare the looping idle the hand-off generates");
    if (JSON.stringify(m.handoff?.clipFields) !== JSON.stringify(clipFields) || m.handoff?.sideImages !== "embedded")
      fail("model3d", `model3d.handoff must declare clipFields ${JSON.stringify(clipFields)} and sideImages "embedded" until clockgrove/clockgrove#305`);

    // The hand-off: scripted stage and pick in the throwaway copy, through #39's committed profile. Its
    // shared rig generates the walk (model3d.gaits.walk) and the idle, sniff, eat, play and shelter
    // (model3d.motions, #112). The profile's validator, model3d.mjs validate, accepts it on the first try.
    const scripted = [...base, "--provider-script", "art/proof/model3d-provider.mjs", "--candidates", "1"];
    await approve({ script: join(target, "art/proof/model3d-provider.mjs"), profile: PROFILE, target });
    const staged = await assetgrove(["stage", ...scripted], {}, target);
    if (staged.code !== 0) {
      const reasons = (staged.doc?.rejections ?? []).flatMap((c) => c.reasons ?? []).filter((r) => !r.passed);
      fail("model3d", `scripted stage failed (exit ${staged.code}): ${reasons.map((r) => `${r.check}: ${r.reason}`).join("; ") || staged.doc?.error?.message || staged.stderr}`);
      return;
    }
    const picked = await assetgrove(["pick", "--run", staged.doc.runDir, "--candidate", "c1", "--target", target]);
    if (picked.code !== 0 || picked.doc?.validator?.accepted !== true) {
      fail("model3d", `the profile's validator did not accept the pick on the first try (exit ${picked.code}):\n${picked.doc?.validator?.output ?? picked.doc?.error?.message ?? picked.stderr}`);
      return;
    }
    const manifestPath = "assets/models/stevie/manifest.json";
    const manifest = JSON.parse(await readFile(join(target, manifestPath), "utf8"));
    const provenance = JSON.parse(await readFile(join(target, "assets/models/stevie/stevie.glb.provenance.json"), "utf8"));
    const p = manifest.provenance ?? {};
    const walkClip = manifest.model?.clips?.find((c) => c.name === "walk");
    const idleClip = manifest.model?.clips?.find((c) => c.name === "idle");
    const expectations = [
      ["review pending", manifest.review?.status === "pending" && manifest.review?.reviewer === null],
      ["a rigged glb", manifest.source?.mediaType === "model/gltf-binary" && manifest.model?.bones > 0],
      ["the generated idle", idleClip?.generated === true && idleClip?.loop === true && idleClip?.durationMs > 0],
      ["the generated walk", walkClip?.generated === true && walkClip?.loop === true && walkClip?.durationMs > 0],
      ["only Clockgrove's clip fields", manifest.model?.clips?.every((c) => Object.keys(c).every((k) => k in clipFields))],
      ["no side images", ["groom", "textures", "eyes"].every((k) => manifest.model?.[k] === undefined)],
      ["the raccoon rig template and its hash", manifest.model?.rig?.template === m.rig.template && /^[0-9a-f]{64}$/.test(manifest.model?.rig?.sha256 ?? "")],
      ["MIT as Clockgrove work", manifest.license === "MIT" && manifest.source?.creator === "Clockgrove"],
      ["provider, model, route and output grant", p.provider === "tripo" && ["model", "route", "providerTermsVersion"].every((k) => typeof p[k] === "string" && p[k].length > 0) && p.outputGrant?.relabel === true],
      ["IPTC trainedAlgorithmicMedia", p.digitalSourceType === IPTC_GENERATED && provenance.digitalSourceType === IPTC_GENERATED],
      ["only scripted calls", provenance.calls.every((c) => c.route.startsWith("scripted:"))],
      ["bounds in metres, standing on the ground", Math.abs(manifest.model?.bounds?.min?.[1]) < 1e-3 && Math.abs(manifest.model?.bounds?.max?.[1] - stevie.heightM) < 1e-3],
    ];
    for (const [what, ok] of expectations) if (!ok) fail("model3d", `the written model lacks: ${what}`);
    const validator = picked.doc.validator.output;
    if (!validator.includes("tier:phone:triangles")) fail("model3d", `the validator should flag tier:phone:triangles:\n${validator}`);
    // The shared rig generates every family of the clip set (#112), so none is missing.
    if (validator.includes("clip-missing:")) fail("model3d", `no clip should be missing:\n${validator}`);
    // The CLI found the picked model's own spec (art/<subject>/<kind>/spec.json) and checked its height against it.
    if (validator.includes("height:unspecified")) fail("model3d", `the validator CLI must find the model's spec height:\n${validator}`);
    for (const family of required)
      if (!manifest.model?.clips?.some((c) => c.name === family && c.generated === true)) fail("model3d", `the written model lacks the generated ${family}`);
    const { stdout: attr } = await run("git", ["check-attr", "filter", "--", manifest.source.path], { cwd: root });
    if (!attr.trim().endsWith(": lfs")) fail("model3d", `${manifest.source.path} is not stored in Git LFS by .gitattributes`);

    // Over budget: the same model against this world's lower budgets is accepted and flagged, as tiers are
    // measured later; Clockgrove's own budget refusal is not published.
    const flaggedBy = async (args, what) => {
      try {
        const { stdout } = await run(process.execPath, ["art/tools/model3d.mjs", "validate", manifestPath, "--json", ...args], { cwd: target, env });
        if (!JSON.parse(stdout).flags.some((f) => f.code === "tier:desktop:triangles"))
          fail("model3d", `${what} must be flagged tier:desktop:triangles: ${stdout}`);
      } catch (error) {
        fail("model3d", `${what}: model3d.mjs exited ${error.code}: ${error.stdout}${error.stderr}`);
      }
    };
    const lower = structuredClone(profile);
    lower.model3d.budgets.triangles = 50000;
    lower.model3d.tiers.desktop.character.triangles = 50000;
    await writeFile(join(target, "art/over-budget-3d.json"), JSON.stringify(lower));
    await flaggedBy(["--profile", "art/over-budget-3d.json"], "a model over the hand-off triangle budget");

    // A chain without side files: this world checks each level file against the tier that draws it, and a
    // pending tier's excess comes back as a tier flag naming the level.
    const glbBytes = await readFile(join(target, manifest.source.path));
    const lodPath = manifest.source.path.replace(/\.glb$/, ".lod1.glb");
    await writeFile(join(target, lodPath), glbBytes);
    const chainManifest = structuredClone(manifest);
    chainManifest.model.levels = { lod1: { level: 1, triangles: manifest.model.triangles, path: lodPath, sha256: createHash("sha256").update(glbBytes).digest("hex") } };
    chainManifest.model.chain = { packaging: "files", tiers: [{ name: "desktop", levels: [0, 1] }, { name: "phone", levels: [1] }] };
    const validateChain = async (chain, what) => {
      await writeFile(join(target, "chain-manifest.json"), JSON.stringify(chain));
      try {
        const { stdout } = await run(process.execPath, ["art/tools/model3d.mjs", "validate", "chain-manifest.json", "--json"], { cwd: target, env });
        return JSON.parse(stdout);
      } catch (error) {
        if (error.code === 1) return JSON.parse(error.stdout);
        fail("model3d", `${what}: model3d.mjs exited ${error.code}: ${error.stderr}`);
      }
    };
    const viaWorld = await validateChain(chainManifest, "a chain without side files");
    if (!viaWorld?.accepted || viaWorld.route !== "world" || !viaWorld.flags.some((f) => f.code === "tier:phone:triangles" && f.detail.includes("level 1")))
      fail("model3d", `the chain must be accepted and its phone level 1 must come back as tier:phone:triangles: ${JSON.stringify(viaWorld)}`);
    const wrongLevel = structuredClone(chainManifest);
    wrongLevel.model.levels.lod1.sha256 = "0".repeat(64);
    const levelRefused = await validateChain(wrongLevel, "a chain level with a wrong sha256");
    if (levelRefused?.accepted !== false || !levelRefused.refusals.some((r) => r.code === "manifest:levels" && r.detail.includes("sha256")))
      fail("model3d", `a chain level whose sha256 is wrong must be refused as manifest:levels: ${JSON.stringify(levelRefused)}`);

    // A grant the profile can't accept (a free-plan CC BY model) is refused with exit 7, nothing written.
    // The grant is a route in a second throwaway settings file (routes come only from settings); the
    // same provider and model as the default, read from the run above, keep the rest of the default
    // route (the way its models face among it). Round 2: the request
    // digest ignores settings, so round 1 would return the paid-plan run above.
    const freePlan = { license: "CC-BY-4.0", plan: "free", commercial: true, relabel: false, attribution: "3D model generated with Meshy (meshy.ai)" };
    const freeTarget = await mkdtemp(join(tmpdir(), "raccoon-world-free-"));
    await approve({ script: join(root, "art/proof/model3d-provider.mjs"), profile: PROFILE, target: freeTarget });
    const MADE = "scripted:model3d:";
    const defaultModel = provenance.calls.find(({ route }) => route.startsWith(MADE))?.route.slice(MADE.length);
    if (!defaultModel) fail("model3d", "the paid-plan run records no 3D model call");
    const freeSettings = await writeSettings(join(settingsDir, "free-plan-settings.json"), {
      model3d: { provider: "scripted", model: defaultModel, outputGrant: freePlan },
    });
    const freeEnv = { ASSETGROVE_CONFIG: freeSettings };
    const free = await assetgrove(["stage", ...scripted, "--round", "2"], freeEnv);
    try {
      const refused = free.code === 0
        ? await assetgrove(["pick", "--run", free.doc.runDir, "--candidate", "c1", "--target", freeTarget], freeEnv)
        : free;
      if (refused.code !== 7 || refused.doc?.error?.code !== "license_refused")
        fail("model3d", `a free-plan CC BY grant must be refused with exit 7, got ${refused.code}`);
      if ((await readdir(freeTarget)).length !== 0) fail("model3d", "a refused grant wrote into the target");
    } finally {
      await rm(freeTarget, { recursive: true, force: true });
    }
    return { validator, triangles: manifest.model.triangles, idleMs: idleClip?.durationMs, walkMs: walkClip?.durationMs };
  } finally {
    await rm(target, { recursive: true, force: true });
    await rm(runs, { recursive: true, force: true });
  }
}

/** A JSON-only GLB: enough structure for the content checks, no geometry bytes. */
const glb = (json) => {
  const text = Buffer.from(JSON.stringify({ asset: { version: "2.0" }, ...json }));
  const chunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(20);
  header.write("glTF", 0, "latin1");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + chunk.length, 8);
  header.writeUInt32LE(chunk.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return new Uint8Array(Buffer.concat([header, chunk]));
};

/**
 * 11. facts (issue 142): the 3D spike's media decisions read structured facts, proven on small generated
 * fixtures and the committed manifest: a candidate mesh by what the GLB holds, a texture cap by the
 * manifest's tier and the cast decision, an idle by what the clip declares and whether it moves.
 */
async function checkFacts() {
  const facts = await import(pathToFileURL(join(root, "spikes/stevie-3d/scripts/media-facts.mjs")).href);
  const { pickClips } = await import(pathToFileURL(join(root, "spikes/stevie-3d/src/stevie/roles.ts")).href);
  const none = { clips: { idle: null, walk: null }, bones: { tail: [], spine: [], head: null } };
  const mesh = { meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ count: 3, type: "VEC3", componentType: 5126 }] };
  const walk = { animations: [{ name: "walk", channels: [], samplers: [] }] };
  const candidates = [
    ["a generated mesh (meshy-model.glb)", glb(mesh), true],
    ["a rigged mesh with no clip (tripo-rig-model.glb)", glb({ ...mesh, skins: [{ joints: [1] }], nodes: [{ mesh: 0, skin: 0 }, { name: "hips" }] }), true],
    ["a provider's walk file (tripo-walk-model.glb)", glb({ ...mesh, ...walk }), false],
    ["a running clip file named like a model (model.glb)", glb({ ...mesh, animations: [{ name: "Armature|Running", channels: [], samplers: [] }] }), false],
    ["an armature-only file", glb({ nodes: [{ name: "hips" }], skins: [{ joints: [0] }] }), false],
    ["a committed generated prop (references/ceiling-3d/props/mailbox.glb)", new Uint8Array(await readFile(join(root, "references/ceiling-3d/props/mailbox.glb"))), true],
    ["a points-only file", glb({ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }] }] }), false],
  ];
  for (const [what, bytes, expected] of candidates)
    if (facts.isCandidateMesh(bytes) !== expected) fail("facts", `${what} must ${expected ? "" : "not "}be a candidate mesh`);

  const stevie = await json("assets/models/stevie/manifest.json");
  const phoneMap = stevie.model.tiers.phone.eyes.path;
  const caps = [
    ["Stevie's model", stevie, stevie.source.path, 2048],
    ["Stevie's desktop level 1", stevie, stevie.model.levels.lod1.path, 2048],
    ["Stevie's desktop colour map", stevie, stevie.model.textures.baseColor.path, 2048],
    ["Stevie's phone level 1", stevie, stevie.model.tiers.phone.levels.lod1.path, 1024],
    [`Stevie's phone map ${phoneMap}`, stevie, phoneMap, 1024],
    ["Gracie, whatever her file is called", { kind: "character-3d", assetId: "gracie", source: { path: "media/model.glb" }, model: {} }, "media/model.glb", 2048],
    ["a cast member named stevie.phone.x but on no tier", { kind: "character-3d", model: { textureMaxPx: 2048 } }, "stevie.phone.x.glb", 2048],
    ["a prop with no manifest, even named cast-tree", undefined, "cast-tree.glb", 1024],
    ["a prop-3d manifest", { kind: "prop-3d", model: { textureMaxPx: 2048 } }, "assets/models/cedar/cedar.glb", 1024],
  ];
  const phoneTier = structuredClone(stevie);
  for (const level of Object.values(phoneTier.model.tiers.phone.levels)) level.textureMaxPx = 512;
  caps.push(["a phone tier whose manifest caps it at 512", phoneTier, phoneTier.model.tiers.phone.levels.lod2.path, 512]);
  const tierCapped = structuredClone(stevie);
  delete tierCapped.model.tiers.phone.levels;
  tierCapped.model.tiers.phone.textureMaxPx = 512;
  caps.push(["a phone tier with no levels that declares its own 512 cap", tierCapped, phoneMap, 512]);
  // A phone tier that declares no cap anywhere is refused, never given the desktop cap.
  const uncapped = structuredClone(stevie);
  delete uncapped.model.tiers.phone.levels;
  for (const [what, manifest] of [["no levels", uncapped], ["levels with no textureMaxPx", (() => {
    const m = structuredClone(stevie);
    for (const level of Object.values(m.model.tiers.phone.levels)) delete level.textureMaxPx;
    return m;
  })()]]) {
    let cap;
    try {
      cap = facts.textureCap({ manifest, file: phoneMap }).cap;
    } catch {
      continue;
    }
    fail("facts", `a phone tier with ${what} declares no cap and must be refused, not given ${cap} px`);
  }
  for (const [what, manifest, file, expected] of caps) {
    const { cap } = facts.textureCap({ manifest, file });
    if (cap !== expected) fail("facts", `${what} must get a ${expected} px texture cap, not ${cap}`);
  }

  const track = (values) => ({ times: values.map((_, i) => i), values });
  const clip = (name, values, userData) => ({ name, duration: 4, userData, tracks: [track(values)] });
  const idles = [
    ["only running and walking clips", [clip("Running", [0, 1, 0]), clip("Walking", [0, 0.5, 0])], null],
    ["a held pose with identical keys", [clip("idle", [0.3, 0.3, 0.3])], null],
    ["a moving clip named Idle_01 the record does not name", [clip("Walking", [0, 1]), clip("Idle_01", [0, 0.02, 0])], null],
    ["a clip the file declares idle (extras role)", [clip("clip0", [0, 0.02, 0], { role: "idle" })], "clip0"],
    ["a clip the file declares idle (extras idle)", [clip("clip0", [0, 0.02, 0], { idle: true })], "clip0"],
    ["a held clip the file declares idle", [clip("clip0", [1, 1], { role: "idle" })], null],
  ];
  for (const [what, clips, expected] of idles) {
    const picked = pickClips(none, clips).idle?.name ?? null;
    if (picked !== expected) fail("facts", `${what}: the idle must be ${expected ?? "the breathing fallback"}, not ${picked ?? "the breathing fallback"}`);
  }
  return { candidates: candidates.length, caps: caps.length, idles: idles.length };
}

/**
 * 12. roles (issue 263): the page plays the roles recorded when a model was generated, never a guess from names.
 * The mapping call replays from a recorded answer; every committed candidate carries its recorded mapping.
 */
async function checkRoles() {
  const load = (path) => import(pathToFileURL(join(root, path)).href);
  const { rigFacts, mapRoles, parseRoles } = await load("spikes/stevie-3d/scripts/roles.mjs");
  const { pickClips, breathingBones, boneRole } = await load("spikes/stevie-3d/src/stevie/roles.ts");
  const names = ["Armature", "Hips", "Spine", "Chest", "Neck", "Head", "HeadTop_End", "Detail_Ear_L", "Tail_01", "Tail_02"];
  const at = (name) => names.indexOf(name);
  const children = { Armature: ["Hips"], Hips: ["Spine", "Tail_01"], Spine: ["Chest"], Chest: ["Neck"], Neck: ["Head"], Head: ["HeadTop_End", "Detail_Ear_L"], Tail_01: ["Tail_02"] };
  const nodes = names.map((name) => ({ name, ...(children[name] ? { children: children[name].map(at) } : {}) }));
  const sampler = { input: 0, output: 2 };
  const bytes = glb({
    nodes,
    skins: [{ joints: names.slice(1).map(at) }],
    accessors: [{ count: 2, type: "SCALAR", componentType: 5126, max: [3.2], min: [0] }, { count: 2, type: "SCALAR", componentType: 5126, max: [1.1], min: [0] }, { count: 2, type: "VEC3", componentType: 5126 }],
    animations: [
      { name: "Breathing", channels: [], samplers: [sampler] },
      { name: "Armature|mixamo.com|Layer0", channels: [], samplers: [{ input: 1, output: 2 }] },
    ],
  });
  const rig = rigFacts(bytes);
  const ear = rig.bones.find((b) => b.name === "Detail_Ear_L");
  if (JSON.stringify(ear?.parents) !== JSON.stringify(["Head", "Neck", "Chest", "Spine", "Hips", "Armature"]))
    fail("roles", `rigFacts must list Detail_Ear_L under its parents, got ${JSON.stringify(ear)}`);
  if (rig.bones.length !== names.length - 1 || rig.bones.some((b) => b.name === "Armature")) fail("roles", "rigFacts must list the skin's joints, not the Armature");
  if (JSON.stringify(rig.clips) !== JSON.stringify([{ name: "Breathing", seconds: 3.2 }, { name: "Armature|mixamo.com|Layer0", seconds: 1.1 }]))
    fail("roles", `rigFacts must list both clips with their seconds, got ${JSON.stringify(rig.clips)}`);

  const recorded = '```json\n{"clips":{"idle":"Breathing","walk":"Armature|mixamo.com|Layer0"},"bones":{"tail":["Tail_01","Tail_02"],"spine":["Spine","Chest"],"head":"Head"}}\n```';
  let calls = 0;
  const ask = async (prompt) => {
    calls += 1;
    for (const name of [...rig.bones.map((b) => b.name), ...rig.clips.map((c) => c.name)])
      if (!prompt.includes(JSON.stringify(name))) fail("roles", `the mapping prompt must list ${name}`);
    return recorded;
  };
  const { mapping } = await mapRoles(rig, ask);
  if (calls !== 1) fail("roles", `the mapping takes exactly one call, not ${calls}`);
  const expected = { clips: { idle: "Breathing", walk: "Armature|mixamo.com|Layer0" }, bones: { tail: ["Tail_01", "Tail_02"], spine: ["Spine", "Chest"], head: "Head" } };
  if (JSON.stringify(mapping) !== JSON.stringify(expected)) fail("roles", `the replayed answer must map to the recorded roles, got ${JSON.stringify(mapping)}`);

  const shape = (clips, bones) => JSON.stringify({ clips, bones });
  const refusals = [
    ["a bone not in the file", shape({ idle: null, walk: null }, { tail: ["Tail_03"], spine: [], head: null })],
    ["a clip not in the file", shape({ idle: "Idle_01", walk: null }, { tail: [], spine: [], head: null })],
    ["a bone name given as a clip", shape({ idle: "Spine", walk: null }, { tail: [], spine: [], head: null })],
    ["an extra key", JSON.stringify({ clips: { idle: null, walk: null }, bones: { tail: [], spine: [], head: null }, ears: [] })],
    ["an answer that is not JSON", "The idle is Breathing."],
  ];
  for (const [what, answer] of refusals) {
    try {
      parseRoles(answer, rig);
    } catch (error) {
      if (/^refused:/u.test(error.message)) continue;
      fail("roles", `${what} must be refused, not fail with ${error.message}`);
      continue;
    }
    fail("roles", `${what} must be refused`);
  }

  const track = (values) => ({ times: values.map((_, i) => i), values });
  const clip = (name) => ({ name, userData: {}, tracks: [track([0, 1, 0])] });
  const all = [clip("Idle_01"), clip("Breathing"), clip("Armature|mixamo.com|Layer0")];
  const picked = pickClips(mapping, all);
  if (picked.idle?.name !== "Breathing") fail("roles", `the recorded idle Breathing must play as the idle, not ${picked.idle?.name}`);
  if (picked.walk?.name !== "Armature|mixamo.com|Layer0") fail("roles", `the recorded walk must play as the walk, not ${picked.walk?.name}`);
  const split = pickClips(mapping, [all[0], all[1]], [all[2]]);
  if (split.walk?.name !== "Armature|mixamo.com|Layer0") fail("roles", "the recorded walk must be found among the walk file's clips");
  const named = breathingBones(mapping);
  for (const bone of ["Detail_Ear_L", "HeadTop_End"]) if (named.has(bone)) fail("roles", `${bone} is not in the record and must not be animated`);
  const withExtras = breathingBones({ clips: mapping.clips, bones: { tail: ["Tail_01", "Detail_Ear_L"], spine: ["Spine"], head: "HeadTop_End" } });
  for (const bone of ["Detail_Ear_L", "HeadTop_End"]) if (!withExtras.has(bone)) fail("roles", `${bone} is named in the record and must be animated`);
  const { PropertyBinding } = await import("three");
  const loaded = (name) => ({ name: PropertyBinding.sanitizeNodeName(name), userData: { name } });
  const colons = breathingBones({ clips: mapping.clips, bones: { tail: [], spine: ["tripo::Spine_0"], head: "tripo::Head_0" } });
  for (const bone of ["tripo::Spine_0", "tripo::Head_0"])
    if (!boneRole(colons, loaded(bone))) fail("roles", `the recorded bone ${bone} must be found on the loaded bone ${loaded(bone).name}`);
  if (boneRole(colons, loaded("tripo::Detail_Ear_L"))) fail("roles", "a loaded bone the record does not name must not be animated");

  const walkDir = async (dir) => {
    const found = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) found.push(...(await walkDir(path)));
      else found.push(path);
    }
    return found;
  };
  const nameRegex = [/IDLE_NAME/u, /\/tail\//u, /\/spine\|chest\//u, /\/neck\|head\//u, /\/walk\//u, /\/idle\//u, /\/[^/\n]*\|[^/\n]*\/[a-z]*\.test\(/u, /\/[^/\n]+\/[a-z]*\.test\(/u];
  const sources = await walkDir(join(root, "spikes/stevie-3d/src"));
  for (const file of sources) {
    const text = await readFile(file, "utf8");
    for (const pattern of nameRegex)
      if (pattern.test(text)) fail("roles", `${file.slice(root.length + 1)} tests a bone or clip name with a pattern (${pattern}); names come from the record`);
  }
  if (!nameRegex.some((pattern) => pattern.test("if (/tail/iu.test(name)) return 1;"))) fail("roles", "the name-regex check must catch /tail/iu.test(name)");

  const ledgerDir = "references/stevie/77-3d";
  const ledger = await json(`${ledgerDir}/provenance.json`);
  const files = new Set();
  for (const model of Object.values(ledger.models ?? {})) for (const file of [model.glb, model.walk]) if (file) files.add(file);
  let replayed = 0;
  for (const file of files) {
    const record = ledger.files?.[file]?.roles;
    if (!record?.mapping) {
      fail("roles", `${ledgerDir}/provenance.json files[${file}] has no roles.mapping`);
      continue;
    }
    const fileFacts = rigFacts(new Uint8Array(await readFile(join(root, ledgerDir, file))));
    const bones = new Set(fileFacts.bones.map((b) => b.name));
    const clipNames = new Set(fileFacts.clips.map((c) => c.name));
    const { clips, bones: m } = record.mapping;
    for (const name of [clips.idle, clips.walk]) if (name !== null && !clipNames.has(name)) fail("roles", `${file}: the recorded clip ${name} is not in the file`);
    for (const name of [...m.tail, ...m.spine, ...(m.head === null ? [] : [m.head])]) if (!bones.has(name)) fail("roles", `${file}: the recorded bone ${name} is not in the file`);
    if (!record.call) continue;
    const call = (ledger.calls ?? []).find((c) => c.id === record.call);
    if (call?.status !== "done") fail("roles", `${file}: the ledger has no done call ${record.call}`);
    try {
      if (JSON.stringify(parseRoles(record.answer, fileFacts)) !== JSON.stringify(record.mapping)) fail("roles", `${file}: the recorded answer does not replay to the recorded mapping`);
      replayed += 1;
    } catch (error) {
      fail("roles", `${file}: the recorded answer does not replay (${error.message})`);
    }
  }
  return { sources: sources.length, models: files.size, replayed, refusals: refusals.length };
}

try {
  await pinned(assetgroveDir, "ASSETGROVE_COMMIT", "bash scripts/assetgrove.sh fetch");
  await setUpSettings();
  const before = await checkoutState();
  await checkBible();
  await checkStyle();
  await checkGracie();
  const recordedAnswers = await checkCost();
  const fringe = await checkFringe();
  const proved = await proof();
  const forecasts = await checkInputs(proved?.qaPerCandidateUsd ?? 0);
  const licensedManifests = await checkLicences();
  const model3d = await checkModel3d();
  const facts = await checkFacts();
  const roles = await checkRoles();
  // Settings, state, approvals and run directories all live outside the checkout.
  const after = await checkoutState();
  const added = after.filter((line) => !before.includes(line));
  if (added.length) fail("checkout", `the check wrote into the checkout: ${added.join(", ")}`);
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  } else
    console.log(
      JSON.stringify({ status: "ok", validator: proved.validator, licensedManifests, runForecastUsd: forecasts, recordedAnswers, fringe, model3d, facts, roles }),
    );
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
} finally {
  if (settingsDir) await rm(settingsDir, { recursive: true, force: true });
}
