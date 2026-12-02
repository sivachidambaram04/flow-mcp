import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// PRE-SPEND GATE. A paid video clip is refused unless its job carries these answers AND the prompt agrees with them.
// Why: on 2026-12-02 a personal birthday film cost about 21 credits of retakes plus hours of redo for mistakes we already
// had lessons for (a first frame that already showed the hit, "milk bottle" instead of the blue baby bottle, soft motion
// words, a pose that cannot turn). Written rules did not stop them; a tool that refuses does. See docs/LESSONS.md.

export const preflightSchema = z.object({
  mode: z
    .enum(["copy", "inspired", "original"])
    .describe("copy = match a reference's mechanism exactly; inspired = borrow a technique and say what changes; original = our own idea. copy/inspired need a design_table, copy also needs proof_test_approved."),
  first_frame_shows: z
    .enum(["before_action", "neutral", "shows_action", "not_applicable"])
    .describe("What the FIRST frame shows. 'before_action' or 'neutral' pass. 'shows_action' is refused: the model plays the action again (a still that already showed the hit got a second hit). 'not_applicable' only when the scene has no first_frame."),
  props: z
    .array(z.string().min(3))
    .default([])
    .describe("Every prop or costume item that matters, in its EXACT look, e.g. 'blue baby bottle with a white teat'. Each one must appear word for word in the prompt."),
  motion_end_state: z
    .string()
    .min(8)
    .describe("One sentence: the single action AND where it ends, e.g. 'dives fast and straight down until the ground fills the frame'. Its words must appear in the prompt. Soft motion with no end state floats."),
  faces_stay_on_angle: z
    .boolean()
    .describe("true when a real or on-model face must keep the first frame's head angle. Then the prompt must not ask the subject to turn to or look at the camera."),
  checked_against_neighbours: z
    .boolean()
    .describe("true only if this scene was compared with the scene before and after it (direction, props, outfit, light), not just with the reference."),
  design_table: z.string().optional().describe("Path of the teardown/design table file (see docs/DESIGN_TABLE_TEMPLATE.md). Required for mode copy and inspired."),
  proof_test_approved: z.boolean().optional().describe("true when a 3-5 s proof test was shown beside the reference and approved. Required for mode copy."),
});
export type Preflight = z.infer<typeof preflightSchema>;

const continuitySchema = z.object({
  props: z.record(z.string(), z.string()).optional().describe("noun -> exact look. Mentioning the noun in a prompt requires the exact look."),
  characters: z.record(z.string(), z.string()).optional().describe("name -> exact look (advisory)."),
  forbidden: z.array(z.string()).optional().describe("words that must never appear in a prompt for this project."),
  notes: z.array(z.string()).optional().describe("reminders shown with every report, e.g. 'bottle travels left to right'."),
});
export type Continuity = z.infer<typeof continuitySchema>;

export const CONTINUITY_FILE = "continuity.json";

export function loadContinuity(projectDir: string): Continuity | undefined {
  const file = join(projectDir, CONTINUITY_FILE);
  if (!existsSync(file)) return undefined;
  try {
    return continuitySchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (err) {
    throw new Error(`${file} is not valid continuity JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export interface LintScene {
  prompt: string;
  type: "video" | "image";
  first_frame?: string;
  last_frame?: string;
  dry_run?: boolean;
  preflight?: Preflight;
}
export interface LintResult {
  scene: number;
  blocks: string[];
  warns: string[];
  notes: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SOFT_MOTION = /\b(flies|floats?|drifts?|moves?|goes|keeps? (?:\w+ing)|continuously|constantly|fidget\w*|working (?:a|the|on)|aimless\w*)\b/i;
const END_STATE = /\b(then|until|ends?|ending|lands?|stops?|holds?|freezes?|settles?|comes? to rest|finishes|reaches|hits|stays)\b/i;
const FACE_TURN = /\b(turns?|looks?|glances?|faces?|stares?|spins?|whips?) (?:\w+ )?(?:to|toward|towards|into|at)(?: the)? (?:camera|lens)\b|\bfaces? the camera\b/i;

export const strictness = (): "strict" | "warn" | "off" => {
  const v = (process.env.FLOW_MCP_PREFLIGHT ?? "strict").toLowerCase();
  return v === "off" || v === "warn" ? v : "strict";
};

// Whether the scene spends credits. Images cost 0 and a dry run spends nothing.
export const spendsCredits = (s: Pick<LintScene, "type" | "dry_run">) => s.type === "video" && !s.dry_run;

export function lintScene(scene: LintScene, index: number, continuity?: Continuity): LintResult {
  const r: LintResult = { scene: index + 1, blocks: [], warns: [], notes: [] };
  const p = norm(scene.prompt);
  const pf = scene.preflight;
  const paid = spendsCredits(scene);
  // Misses on a paid scene stop it; on a free scene (image or dry run) they are only reported.
  const hard = (msg: string) => (paid ? r.blocks : r.warns).push(msg);

  if (/@/.test(scene.prompt)) r.warns.push('The prompt has "@": in Flow it opens the asset picker. The driver strips it, but write "the first frame shows..." instead.');
  if (scene.prompt.length > 1400) r.warns.push(`The prompt is ${scene.prompt.length} characters; Flow follows short, single-action prompts better.`);

  if (continuity) {
    for (const [noun, look] of Object.entries(continuity.props ?? {})) {
      if (new RegExp(`\\b${esc(noun.toLowerCase())}s?\\b`).test(scene.prompt.toLowerCase()) && !p.includes(norm(look))) {
        hard(`The prompt names the ${noun} but not its exact look from ${CONTINUITY_FILE}: "${look}". A vague "${noun}" gets a different object.`);
      }
    }
    for (const [name, look] of Object.entries(continuity.characters ?? {})) {
      if (new RegExp(`\\b${esc(name.toLowerCase())}\\b`).test(scene.prompt.toLowerCase()) && !p.includes(norm(look))) {
        r.warns.push(`The prompt names ${name} without the exact look from ${CONTINUITY_FILE}: "${look}".`);
      }
    }
    for (const bad of continuity.forbidden ?? []) {
      if (p.includes(norm(bad))) hard(`The prompt contains "${bad}", which ${CONTINUITY_FILE} forbids for this project.`);
    }
    r.notes.push(...(continuity.notes ?? []));
  }

  if (scene.type === "video") {
    if (SOFT_MOTION.test(scene.prompt) && !END_STATE.test(scene.prompt)) {
      r.warns.push('Soft motion words ("flies", "floats", "moves", "keeps...ing") with no end state: the clip floats or loops. Give one action with a direction and where it ends.');
    }
    if (scene.last_frame && !scene.first_frame) r.warns.push("last_frame without first_frame: the start of the clip is left to Flow.");
  }

  if (!paid) return r;

  // ---- paid video scene: the job must carry its pre-flight answers, and the prompt must agree with them ----
  if (!pf) {
    r.blocks.push("A paid video scene needs a `preflight` block (mode, first_frame_shows, props, motion_end_state, faces_stay_on_angle, checked_against_neighbours). Fill it in, check the prompt against it, and show Siva the result next to the credit ask. dry_run scenes and images do not need it.");
    return r;
  }
  if (scene.first_frame) {
    if (pf.first_frame_shows === "shows_action") r.blocks.push("first_frame_shows is 'shows_action': the model repeats an action the first frame already shows. Use a still from the moment BEFORE the action.");
    if (pf.first_frame_shows === "not_applicable") r.blocks.push("A first_frame is set, so first_frame_shows must say what it shows (before_action or neutral).");
  } else if (pf.first_frame_shows !== "not_applicable") {
    r.warns.push("No first_frame is set but first_frame_shows is not 'not_applicable'.");
  }
  for (const prop of pf.props) {
    if (!p.includes(norm(prop))) r.blocks.push(`Prop "${prop}" is declared but its exact wording is not in the prompt.`);
  }
  const endWords = norm(pf.motion_end_state).split(" ").filter((w) => w.length > 3);
  const hit = endWords.filter((w) => p.includes(w)).length;
  if (endWords.length && hit / endWords.length < 0.6) r.blocks.push(`motion_end_state ("${pf.motion_end_state}") is not reflected in the prompt (${hit}/${endWords.length} of its words appear). Write the action and its end state into the prompt.`);
  if (pf.faces_stay_on_angle && FACE_TURN.test(scene.prompt)) r.blocks.push("faces_stay_on_angle is true, but the prompt asks the subject to turn to or look at the camera. A real or on-model face drifts when it turns front-on.");
  if (!pf.faces_stay_on_angle && scene.first_frame) r.warns.push("faces_stay_on_angle is false: if this is a person, the face may drift away from the first frame.");
  if (!pf.checked_against_neighbours) r.blocks.push("checked_against_neighbours is false: compare this scene with the one before and after it (direction, props, outfit, light) before spending.");
  if (pf.mode === "copy" || pf.mode === "inspired") {
    const t = pf.design_table;
    if (!t || !existsSync(t) || statSync(t).size < 300 || (readFileSync(t, "utf8").match(/\|/g) ?? []).length < 12) {
      r.blocks.push(`mode ${pf.mode} needs a design_table file (a real markdown table, one row per cut and effect; see docs/DESIGN_TABLE_TEMPLATE.md).`);
    }
  }
  if (pf.mode === "copy" && !pf.proof_test_approved) r.blocks.push("mode copy needs proof_test_approved: a 3-5 s proof test shown beside the reference and approved before the full build.");
  return r;
}

export interface GateReport {
  mode: "strict" | "warn" | "off";
  scenes: LintResult[];
  blocked: boolean;
}

export function gate(scenes: LintScene[], continuity?: Continuity): GateReport {
  const mode = strictness();
  if (mode === "off") return { mode, scenes: [], blocked: false };
  const results = scenes.map((s, i) => lintScene(s, i, continuity));
  return { mode, scenes: results, blocked: mode === "strict" && results.some((r) => r.blocks.length > 0) };
}

export function explain(report: GateReport): string {
  const lines: string[] = ["PRE-SPEND GATE: nothing was queued and no credits were spent."];
  for (const r of report.scenes) {
    for (const b of r.blocks) lines.push(`Scene ${r.scene}: ${b}`);
  }
  lines.push("Fix the prompt or the preflight answers and call flow_generate again. Show Siva the checked list next to the credit ask.");
  return lines.join("\n");
}
