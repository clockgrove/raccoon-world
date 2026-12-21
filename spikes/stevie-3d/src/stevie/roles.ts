// Which clip and bones of a rigged file play which role, read from the roles recorded when the file was generated
// (media/provenance.json, scripts/roles.mjs). No imports, so it loads in plain Node as well as in the page.

interface TrackLike {
  values: ArrayLike<number>;
  times: ArrayLike<number>;
}

export interface ClipLike {
  name: string;
  userData?: Record<string, unknown>;
  tracks: TrackLike[];
}

export interface Roles {
  clips: { idle: string | null; walk: string | null };
  bones: { tail: string[]; spine: string[]; head: string | null };
}

/** The file declares the clip an idle itself (glTF animation extras, copied to userData). */
export function declaresIdle(clip: ClipLike): boolean {
  const extras = clip.userData;
  return extras?.role === "idle" || extras?.idle === true;
}

/** Some track has two keyframes whose values differ by more than epsilon in some component. */
export function moves(clip: ClipLike, epsilon = 1e-4): boolean {
  return clip.tracks.some(({ values, times }) => {
    const size = times.length ? values.length / times.length : 0;
    for (let key = 1; key < times.length; key += 1) {
      for (let c = 0; c < size; c += 1) {
        if (Math.abs(values[key * size + c]! - values[c]!) > epsilon) return true;
      }
    }
    return false;
  });
}

/** The idle is a moving clip the file declares, else the recorded one if it moves; the walk is the recorded name. */
export function pickClips<T extends ClipLike>(
  roles: Roles,
  clips: readonly T[],
  walkClips: readonly T[] = [],
): { idle: T | null; walk: T | null } {
  const idle =
    clips.find((clip) => declaresIdle(clip) && moves(clip)) ??
    clips.find((clip) => clip.name === roles.clips.idle && moves(clip)) ??
    null;
  const named = roles.clips.walk;
  const walk =
    (named === null ? null : clips.find((clip) => clip.name === named)) ??
    (named === null ? null : walkClips.find((clip) => clip.name === named)) ??
    null;
  return { idle, walk };
}

/** The bones the record names for the breathing idle; a bone it does not name is not in the map. */
export function breathingBones(
  roles: Roles,
): ReadonlyMap<string, { part: "tail" | "spine" | "head"; order: number }> {
  const bones = new Map<string, { part: "tail" | "spine" | "head"; order: number }>();
  roles.bones.tail.forEach((name, order) => bones.set(name, { part: "tail", order }));
  for (const name of roles.bones.spine) bones.set(name, { part: "spine", order: 0 });
  if (roles.bones.head !== null) bones.set(roles.bones.head, { part: "head", order: 0 });
  return bones;
}

/**
 * The role the record gives a loaded bone. The record holds the file's own names; three's GLTFLoader sanitises
 * `node.name` (it drops `[ ] . : /` and turns whitespace into `_`, so `tripo::Spine_0` loads as `tripoSpine_0`)
 * and keeps the file's name in `userData.name`, so the lookup is by that and falls back to `name`.
 */
export function boneRole(
  bones: ReadonlyMap<string, { part: "tail" | "spine" | "head"; order: number }>,
  node: { name: string; userData?: { name?: unknown } },
): { part: "tail" | "spine" | "head"; order: number } | undefined {
  const own = node.userData?.name;
  return bones.get(typeof own === "string" ? own : node.name);
}
