<img src="assets/icon.png" width="120" height="120" alt="A smiling raccoon with a leaf on its head">

# Raccoon World

[![CI](https://github.com/clockgrove/raccoon-world/actions/workflows/ci.yml/badge.svg)](https://github.com/clockgrove/raccoon-world/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Raccoon World is the first world built on [Clockgrove](https://github.com/clockgrove/clockgrove), the platform for persistent, living worlds. It's a quiet Pacific Northwest garden at dusk, where a household of raccoons (Stevie, Juniper and the kits) live their routines, react to rain and night, and learn. You can observe them, talk to Stevie, and trace why anything happened.

This repository holds everything specific to Raccoon World:
- the world pack: actors, archetypes, rules, scenarios and goldens;
- its art and the style bible it's made under;
- its interface theme;
- its deployment.

The engine, runtime and tools live in Clockgrove. Assets are generated with [Assetgrove](https://github.com/clockgrove/assetgrove) and reviewed by people.

## Status

Pre-1.0. The world's content was copied here from [clockgrove/clockgrove at 86d706858f5710c7c5221212a94e26cc595cfc7f](https://github.com/clockgrove/clockgrove/tree/86d706858f5710c7c5221212a94e26cc595cfc7f) (raccoon-world#1), keeping the same paths, so that commit is the history for every file that came from there. It was a plain copy, not a history rewrite: Clockgrove stores its PNGs in Git, this repository stores them in Git LFS, and a rewrite would have mixed the two. Clockgrove deletes its copies once its own tests run on its neutral fixture world.

What's here:
- `worlds/raccoons`: the world pack (actors, archetypes, rules, scenarios, goldens, long runs, the placeholder-art generator);
- `assets/`: the world's art, manifests, review sheet, golden scene and licence report;
- `docs/design/`: the UI description and the reference images (the mockup and Jimothy's sheet);
- `docs/adr/`: the draft decision record on how the world draws its characters (3D, 2D or 3D rendered to sprites);
- `art/`: the style bible, the Assetgrove target profile and the inputs for Stevie's six animation families, with the offline art proof ([art/README.md](art/README.md));
- `reference/asset-style.json`: the world's painterly style profile as Clockgrove reads it;
- `docs/art/author-guide.md`: how art is made, from these inputs to the live yard;
- `references/stevie/`: Stevie's approved turnaround and the 3D spike's models;
- `spikes/stevie-3d/`: the 3D Stevie spike code from Clockgrove's renderer bake-off.

## Checking the pack against Clockgrove

Raccoon World uses Clockgrove the way any third party does: from published npm packages at exact versions in [`package.json`](package.json) and [`pnpm-lock.yaml`](pnpm-lock.yaml), never from an engine checkout. The world-pack check comes from [`clockgrove`](https://www.npmjs.com/package/clockgrove), Clockgrove's world toolchain, with the `wrangler` version it requires for its Node-and-workerd comparison. CI's required `ci` check, Pendulum's validation and a local run all run the same command.

From a fresh clone, with only Node.js 26.15.0 (as in [`mise.toml`](mise.toml)) and pnpm installed (`corepack enable` gives you the `packageManager` version):

```sh
pnpm install
pnpm check
```

`pnpm check` ([`scripts/check-world.mjs`](scripts/check-world.mjs)) runs `clockgrove pack check --pack worlds/raccoons`, which validates and builds the pack and runs every scenario in Node and in real workerd against its golden, then checks `worlds/raccoons/presentation.json` against the manifests in `assets/manifests`: the published check leaves asset files to the world ([docs/adr/presentation-binding-check.md](docs/adr/presentation-binding-check.md)). A golden mismatch writes `<scenario>.actual.json` beside the golden for review; Git ignores it.

`pnpm slice` draws the 3D visual ceiling's and the quality lab's journeys on a software GPU (it installs Playwright's Chromium when missing); CI runs it every day, and in the merge queue when a change touches it.

### Moving to a new Clockgrove version

Dependabot opens a pull request when a new `clockgrove` (or any other npm dependency here) is published, like for any other dependency. Its `ci` check runs `pnpm check` on the new version. If a golden or a scenario assertion differs, review the `.actual.json` and update the pack in that pull request only when the new behaviour is intended. To move by hand: `pnpm add --save-exact --save-dev clockgrove@<version>`, then `pnpm check`. The `wrangler` peer moves to the exact version the new `clockgrove` requires. If the new version is less than a day old, pnpm adds a `minimumReleaseAgeExclude` entry for it to `pnpm-workspace.yaml`; drop that entry once the version is older than a day.

## Making art with Assetgrove

Art is generated with Assetgrove from a source checkout at the commit in [`ASSETGROVE_COMMIT`](ASSETGROVE_COMMIT), never from npm. [`scripts/assetgrove.sh`](scripts/assetgrove.sh) fetches it into `.assetgrove-src/` (ignored) and runs it. Check the art direction, the target profile, each family's run forecast and the offline end-to-end proof, with no key and no spend:

```sh
bash scripts/assetgrove.sh check
```

`check` makes its own throwaway developer settings outside the checkout, so it needs none of yours. A paid step (`generate-sheet` and the like) needs developer settings: one per-user file outside every project that declares the provider and its spend limit, and is never committed here. A person confirms each paid run, `pick` and `write-families` (`assetgrove confirm <id>`). Paid steps run only in the owner session; Pendulum workers run Assetgrove offline only.

The whole path, from the inputs to the live yard, is in [docs/art/author-guide.md](docs/art/author-guide.md).

## License

Raccoon World is licensed under the [MIT License](LICENSE), including its generated art, as Clockgrove work. The exception is the 3D models made on Meshy's Free plan, which are CC BY 4.0 ([REUSE.toml](REUSE.toml), [references/stevie](references/stevie/README.md)). See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
