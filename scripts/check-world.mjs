#!/usr/bin/env node
// Raccoon World's world check, `pnpm check`: CI's required check, Pendulum's validation and a local run.
//
// 1. Clockgrove's world-pack check of worlds/raccoons, from the published `clockgrove` package at the exact
//    version in package.json (`clockgrove pack check`: validation, build, reproducibility, immutability,
//    genesis, contract coverage, and every scenario in Node and real workerd against its golden).
// 2. The pack's presentation.json against assets/manifests: the published check leaves asset files to the
//    world (Clockgrove's "Packs reference assets by ID; clients own the files"), so this world checks that
//    presentation names this pack, binds only its actors, and that every bound manifest exists, is the
//    asset manifest version presentation declares, names its own asset and family, and depicts that actor
//    (its entity, or for a shared variant its archetype). See docs/adr/presentation-binding-check.md.
//
// Exits 0 when both pass, 1 when either fails, 2 when the install is missing.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACK = "worlds/raccoons";
const ASSETS = "assets/manifests";
const ASSET_MANIFEST_KEYS = [
  "assetManifestVersion", "assetId", "animationFamily", "source", "license", "provenance", "review", "semantic",
  "frames", "anchor", "footprint", "bounds", "palette", "contentHash", "atlas", "accessibilityLabel",
];
const OPTIONAL_KEYS = ["material"];

let cli;
try {
  // The package's own executable, launched with this Node (its distribution contract), never one on PATH.
  cli = fileURLToPath(import.meta.resolve("clockgrove/clockgrove"));
} catch {
  console.error("check-world: the clockgrove package is not installed; run pnpm install");
  process.exit(2);
}

/** Clockgrove's world-pack check; the optional Cloudflare geolocation fetch is off, so no network is needed. */
function packCheck() {
  const run = spawnSync(process.execPath, [cli, "pack", "check", "--pack", PACK], {
    cwd: root,
    env: { ...process.env, CLOUDFLARE_CF_FETCH_ENABLED: "false" },
    encoding: "utf8",
    maxBuffer: 256 << 20,
    stdio: ["ignore", "pipe", "inherit"],
  });
  let envelope;
  try {
    envelope = JSON.parse(run.stdout);
  } catch {
    process.stdout.write(run.stdout ?? "");
    return [`clockgrove pack check exited ${run.status} without its JSON result`];
  }
  if (run.status === 0 && envelope.status === "ok") {
    console.log(`clockgrove pack check: ok, ${envelope.result?.reports?.length ?? 0} scenario runs`);
    return [];
  }
  return [`clockgrove pack check ${envelope.status} (${envelope.refusal?.code}):\n${envelope.refusal?.message}`];
}

const readJson = (path) => JSON.parse(readFileSync(resolve(root, path), "utf8"));
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** presentation.json's bindings and effects against the pack's actors and assets/manifests. */
export function presentationProblems(pack = PACK, assets = ASSETS) {
  const file = join(pack, "presentation.json");
  if (!existsSync(resolve(root, file))) return [];
  const problems = [];
  const presentation = readJson(file);
  const manifest = readJson(join(pack, "manifest.json"));
  if (presentation.pack?.id !== manifest.id || presentation.pack?.version !== manifest.version)
    problems.push(`presentation names ${presentation.pack?.id}@${presentation.pack?.version}, the pack is ${manifest.id}@${manifest.version}`);
  const archetypes = new Map();
  for (const actor of manifest.actors) {
    const resource = readJson(join(pack, "resources", actor.path));
    archetypes.set(actor.id, resource.archetype?.id);
  }
  const check = (where, { assetId, animationFamily, objectId }) => {
    if (objectId !== null && !archetypes.has(objectId)) problems.push(`${where}: ${objectId} is not an actor of the pack`);
    const path = join(assets, String(assetId), `${animationFamily}.json`);
    let asset;
    try {
      asset = readJson(path);
    } catch (error) {
      problems.push(`${where}: no readable manifest ${path}: ${error.message}`);
      return;
    }
    if (!isRecord(asset)) return problems.push(`${where}: ${path} is not an object`);
    const keys = Object.keys(asset);
    const missing = ASSET_MANIFEST_KEYS.filter((key) => !keys.includes(key));
    const extra = keys.filter((key) => !ASSET_MANIFEST_KEYS.includes(key) && !OPTIONAL_KEYS.includes(key));
    if (missing.length || extra.length)
      problems.push(`${where}: ${path} ${missing.length ? `lacks ${missing.join(", ")}` : ""}${missing.length && extra.length ? "; " : ""}${extra.length ? `has unknown ${extra.join(", ")}` : ""}`);
    if (asset.assetManifestVersion !== presentation.assetManifestVersion)
      problems.push(`${where}: ${path} is asset manifest version ${asset.assetManifestVersion}, presentation declares ${presentation.assetManifestVersion}`);
    if (asset.assetId !== assetId || asset.animationFamily !== animationFamily)
      problems.push(`${where}: ${path} names ${asset.assetId}/${asset.animationFamily}`);
    if (!isRecord(asset.semantic)) return problems.push(`${where}: ${path} has no semantic record`);
    if (objectId === null || !archetypes.has(objectId)) return;
    const { entity, archetype } = asset.semantic;
    if (entity === null ? archetype !== archetypes.get(objectId) : entity !== objectId)
      problems.push(`${where}: manifest ${assetId}/${animationFamily} depicts ${entity ?? archetype}, not ${objectId}`);
  };
  for (const [index, binding] of (presentation.bindings ?? []).entries()) check(`bindings[${index}]`, binding);
  for (const [index, effect] of (presentation.effects ?? []).entries()) check(`effects[${index}]`, effect);
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const presentation = presentationProblems();
  if (presentation.length === 0) console.log(`presentation bindings: ok against ${ASSETS}`);
  const failures = [...presentation.map((p) => `presentation: ${p}`), ...packCheck()];
  for (const failure of failures) console.error(failure);
  process.exit(failures.length ? 1 : 0);
}
