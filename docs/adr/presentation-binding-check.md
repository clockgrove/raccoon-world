# The presentation binding check is world code

Status: accepted (#235)

## Context

Raccoon World takes Clockgrove only from npm (#235). Clockgrove's world-pack check comes from the published `clockgrove` package (`clockgrove pack check`). The check this repository ran before, from a source checkout (`scripts/check-world-pack.mjs --pack worlds/raccoons --assets assets/manifests`), also checked `presentation.json`: that it names this pack, binds only its actors, and that every bound asset manifest decodes and depicts that actor.

## What we looked at

- `clockgrove` 0.17.0: `pack check` takes `--pack` only. Its conformance excludes asset manifests, art and presentation files by design: packs reference assets by id and clients own the files.
- `@clockgrove/client` 0.14.0: the scene protocol's types and decoders; no asset manifest or presentation decoder.
- `@clockgrove/contracts`, which holds `decodeAssetManifest` and `decodePackPresentation`: not published.

## Decision

`scripts/check-world.mjs` checks the bindings itself, after the published pack check: the pack's id and version, each bound object is an actor of the pack, each manifest at `assets/manifests/<assetId>/<family>.json` exists, has exactly the asset manifest's top-level fields, is the asset manifest version `presentation.json` declares, names its own asset and family, and depicts the bound actor (its entity, or for a shared variant its archetype). It does not re-implement Clockgrove's full manifest decoder (frames, atlas, provenance shapes).

When Clockgrove publishes its asset manifest and presentation decoders, use them here and delete the hand-written part.
