// Which bones are tail/spine/head and which clips are idle/walk, decided once per generated model by one model
// call. Node built-ins and media-facts.mjs only: art/tools/check.mjs imports this where no node_modules exist.
import { glbJson } from "./media-facts.mjs";

export const ROLES_MODEL = "anthropic/claude-sonnet-5.5";

const emptyMapping = () => ({
  clips: { idle: null, walk: null },
  bones: { tail: [], spine: [], head: null },
});

/** The GLB's bones (union of every skin's joints) with parent chains, and its clips with durations. */
export function rigFacts(bytes) {
  const json = glbJson(bytes);
  const nodes = json.nodes ?? [];
  const parentOf = new Map();
  nodes.forEach((node, i) => {
    for (const child of node.children ?? []) parentOf.set(child, i);
  });
  const joints = [];
  for (const skin of json.skins ?? [])
    for (const joint of skin.joints ?? []) if (!joints.includes(joint)) joints.push(joint);
  const bones = joints.map((joint) => {
    const parents = [];
    for (let p = parentOf.get(joint); p !== undefined; p = parentOf.get(p))
      parents.push(nodes[p].name ?? "");
    return { name: nodes[joint].name ?? "", parents };
  });
  const clips = (json.animations ?? []).map((animation) => {
    const ends = (animation.samplers ?? []).map((s) => json.accessors?.[s.input]?.max?.[0] ?? 0);
    return {
      name: animation.name ?? "",
      seconds: Math.round(Math.max(0, ...ends) * 1000) / 1000,
    };
  });
  return { bones, clips };
}

export function rolesPrompt(facts) {
  return [
    "A rigged 3D model of a quadruped raccoon character has the bones and animation clips listed below.",
    "Decide which bones and clips play which role. Return ONLY JSON, no prose, of exactly this shape:",
    '{"clips":{"idle":<clip name or null>,"walk":<clip name or null>},"bones":{"tail":[<bone names, root of tail first>],"spine":[<bone names, hips to neck>],"head":<bone name or null>}}',
    "Every value must be exactly one of the listed names, or null (or an empty list). Never invent a name.",
    "idle = a clip in which the character stands and breathes in place. walk = a walking locomotion cycle.",
    "head = the single bone that moves the skull. Do not include ears, jaw, eyes, or end/leaf helper bones",
    "unless they are what moves the skull.",
    "",
    "Bones (name, then its parents from nearest to the scene root):",
    ...facts.bones.map((b) => `- ${JSON.stringify(b.name)} parents: ${JSON.stringify(b.parents)}`),
    "",
    "Clips (name, duration in seconds):",
    ...facts.clips.map((c) => `- ${JSON.stringify(c.name)} ${c.seconds} s`),
  ].join("\n");
}

export function parseRoles(answerText, facts) {
  const refuse = (why) => {
    throw new Error(`refused: ${why}`);
  };
  const text = String(answerText)
    .trim()
    .replace(/^```(?:json)?\s*/iu, "")
    .replace(/\s*```$/u, "");
  let answer;
  try {
    answer = JSON.parse(text);
  } catch (error) {
    return refuse(`the answer is not JSON (${error.message})`);
  }
  const plain = (v) => v && typeof v === "object" && !Array.isArray(v);
  const exactKeys = (v, keys, where) => {
    if (!plain(v)) refuse(`${where} is ${JSON.stringify(v)}, not an object`);
    const got = Object.keys(v).sort().join(",");
    if (got !== [...keys].sort().join(","))
      refuse(`${where} has keys ${JSON.stringify(Object.keys(v))}, expected ${JSON.stringify(keys)}`);
  };
  exactKeys(answer, ["clips", "bones"], "the answer");
  exactKeys(answer.clips, ["idle", "walk"], "clips");
  exactKeys(answer.bones, ["tail", "spine", "head"], "bones");
  const clipNames = new Set(facts.clips.map((c) => c.name));
  const boneNames = new Set(facts.bones.map((b) => b.name));
  for (const role of ["idle", "walk"]) {
    const v = answer.clips[role];
    if (v !== null && !(typeof v === "string" && clipNames.has(v)))
      refuse(`clips.${role} ${JSON.stringify(v)} is not a clip in the file`);
  }
  const head = answer.bones.head;
  if (head !== null && !(typeof head === "string" && boneNames.has(head)))
    refuse(`bones.head ${JSON.stringify(head)} is not a bone in the file`);
  for (const role of ["tail", "spine"]) {
    const list = answer.bones[role];
    if (!Array.isArray(list)) refuse(`bones.${role} ${JSON.stringify(list)} is not a list`);
    for (const v of list)
      if (!(typeof v === "string" && boneNames.has(v)))
        refuse(`bones.${role} names ${JSON.stringify(v)}, which is not a bone in the file`);
    const dup = list.find((v, i) => list.indexOf(v) !== i);
    if (dup !== undefined) refuse(`bones.${role} names ${JSON.stringify(dup)} twice`);
  }
  return {
    clips: { idle: answer.clips.idle, walk: answer.clips.walk },
    bones: { tail: [...answer.bones.tail], spine: [...answer.bones.spine], head },
  };
}

/** One model call (`ask(prompt)` returns the answer text), unless the file has nothing to map. */
export async function mapRoles(facts, ask) {
  if (!facts.bones.length && !facts.clips.length)
    return { mapping: emptyMapping(), prompt: null, answer: null };
  const prompt = rolesPrompt(facts);
  const answer = await ask(prompt);
  return { mapping: parseRoles(answer, facts), prompt, answer };
}
