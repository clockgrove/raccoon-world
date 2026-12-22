#!/usr/bin/env node
// The write step: runs one pinned Assetgrove command (write-families, pick) through `bash scripts/assetgrove.sh run`,
// which keeps the checkout at ASSETGROVE_COMMIT, and answers the profile validator's
// halo `decide` requests over a loopback relay. Assetgrove runs the validator with every key variable removed, so the
// call is made here, by Assetgrove's own provider: VercelGateway.decide on the identity route's decision model, or the
// --provider-script through ScriptedProvider.
//
// Usage: node art/tools/halo.mjs [--provider-script <file>] [--cap <usd>] -- <assetgrove command and args...>
//
// The relay listens on 127.0.0.1 for the life of the command and accepts only POST /<token>. Its URL goes to the
// command in RACCOON_HALO_DECIDE. A real call needs --cap and VERCEL_AI_GATEWAY_API_KEY (never printed); the route's
// estimate is reserved before each call and a call that would pass the cap is refused. When RACCOON_HALO_CALLS names
// a file, the call count is written there as {"calls":N} at exit.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const agDir = process.env.ASSETGROVE_DIR ?? resolve(root, ".assetgrove-src");
const script = resolve(root, "scripts/assetgrove.sh");

/** True when agDir holds the ASSETGROVE_COMMIT checkout scripts/assetgrove.sh installed (its .raccoon-world-pin marker). */
function pinned() {
  const pin = readFileSync(resolve(root, "ASSETGROVE_COMMIT"), "utf8").trim();
  try {
    return readFileSync(resolve(agDir, ".raccoon-world-pin"), "utf8").trim() === pin;
  } catch {
    return false;
  }
}

async function load(rel) {
  if (!pinned()) throw new Error(`no ASSETGROVE_COMMIT checkout in ${agDir}; run bash scripts/assetgrove.sh fetch`);
  return import(pathToFileURL(resolve(agDir, rel)).href);
}

async function makeProvider({ providerScript, cap }) {
  const { GATEWAY_DEFAULT_ROUTES } = await load("src/routes.ts");
  const identity = GATEWAY_DEFAULT_ROUTES.identity;
  if (providerScript) {
    const { ScriptedProvider } = await load("src/gateway/scripted.ts");
    const script = (await import(pathToFileURL(resolve(providerScript)).href)).default;
    return { provider: new ScriptedProvider(script), model: identity.model, route: "scripted:matting-halo", reserve: 0, cap: Infinity };
  }
  if (!(cap > 0)) throw new Error("a real halo judge needs --cap <usd>");
  const key = process.env.VERCEL_AI_GATEWAY_API_KEY;
  if (!key) throw new Error("VERCEL_AI_GATEWAY_API_KEY is not set");
  const { VercelGateway } = await load("src/gateway/vercel.ts");
  // Workaround until Assetgrove has a write-time decision hook for a world's validator (AGENTS.md: a platform change
  // is an Assetgrove issue). clockgrove/assetgrove#1284 ("A hook for a world's validator to make a recorded `decide`
  // call at write time") is the change that retires this relay. The validator runs key-free (Assetgrove
  // `keyFreeEnv()`, `src/handoff.ts:1355` at the pinned version), so this process makes the call.
  const relay = process.env.PENDULUM_GATEWAY_URL;
  const provider = new VercelGateway({ apiKey: key, baseURL: relay ? `${relay}/v4/ai` : undefined });
  return { provider, model: identity.model, route: `vercel-ai-gateway:decide:${identity.model}`, reserve: identity.estimatedCostUsd, cap };
}

export async function startHaloJudge({ providerScript, cap } = {}) {
  const judge = await makeProvider({ providerScript, cap });
  const token = randomBytes(16).toString("hex");
  let calls = 0;
  let spent = 0;
  const reply = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server = createServer(async (req, res) => {
    if (req.url !== `/${token}`) return reply(res, 403, { error: "forbidden" });
    if (req.method !== "POST") return reply(res, 405, { error: "POST only" });
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try {
      if (spent + judge.reserve > judge.cap) throw new Error(`halo judge cap of $${judge.cap} would be passed`);
      spent += judge.reserve;
      calls++;
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const images = body.images.map((im) => ({ mediaType: im.mediaType, bytes: new Uint8Array(Buffer.from(im.base64, "base64")) }));
      const r = await judge.provider.decide({ model: judge.model, prompt: body.prompt, question: body.question, operation: body.operation, images });
      reply(res, 200, { answer: r.answer, confidence: r.confidence, costUsd: r.costUsd, requestId: r.requestId, model: r.model ?? judge.model, route: judge.route });
    } catch (e) {
      reply(res, 500, { error: e instanceof Error ? e.message : "the halo judge failed" });
    }
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${server.address().port}/${token}`,
    calls: () => calls,
    close: () => new Promise((ok) => server.close(ok)),
  };
}

async function main(argv) {
  const split = argv.indexOf("--");
  const own = split < 0 ? argv : argv.slice(0, split);
  const command = split < 0 ? [] : argv.slice(split + 1);
  const opt = (name) => (own.includes(name) ? own[own.indexOf(name) + 1] : undefined);
  if (command.length === 0) {
    console.error("usage: node art/tools/halo.mjs [--provider-script <file>] [--cap <usd>] -- <assetgrove command and args...>");
    return 2;
  }
  // The pinned checkout, fetched as scripts/assetgrove.sh does, before its provider classes are imported.
  if (!pinned()) {
    const f = spawnSync("bash", [script, "fetch"], { stdio: "inherit", env: { ...process.env, ASSETGROVE_DIR: agDir } });
    if (f.status !== 0) return f.status ?? 1;
  }
  const judge = await startHaloJudge({ providerScript: opt("--provider-script"), cap: opt("--cap") === undefined ? undefined : Number(opt("--cap")) });
  try {
    return await new Promise((ok, fail) => {
      const child = spawn("bash", [script, "run", ...command], {
        stdio: "inherit",
        env: { ...process.env, ASSETGROVE_DIR: agDir, RACCOON_HALO_DECIDE: judge.url },
      });
      child.on("error", fail);
      child.on("exit", (c, signal) => ok(c ?? (signal ? 1 : 0)));
    });
  } finally {
    await judge.close();
    if (process.env.RACCOON_HALO_CALLS) writeFileSync(process.env.RACCOON_HALO_CALLS, `${JSON.stringify({ calls: judge.calls() })}\n`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    },
  );
