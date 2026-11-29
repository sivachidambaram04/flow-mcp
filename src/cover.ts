import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// flow_cover helpers: frame grab (ffmpeg), face gate and layout (python, from the btr-workflow repo). No Flow here.
// Flow only ever sees a CLEAN frame upscale prompt: no text, no names, no event (Flow blocked the text-in-image cover
// prompt four times on 28 Nov; the clean frame upscaled and then lettered locally passed 5/5 face checks).
export const UPSCALE_PROMPT =
  "Upscale and restore the attached broadcast frame to a sharp, high-resolution photorealistic portrait. Keep the identity, face, pose, framing, " +
  "outfit and the real arena background exactly as in the reference; do not change the person. Natural skin texture with visible pores, no smoothing, " +
  "no beauty filter, no plastic skin. Crisp detail in eyes, hair, fabric and the racket. No text, letters, numbers or logos anywhere; plain kit without brand marks.";

const here = dirname(fileURLToPath(import.meta.url));
export const toolsDir = () => resolve(process.env.BTR_WORKFLOW_DIR ?? join(here, "..", "..", "btr-workflow"), "tools");
const py = () => process.env.FLOW_MCP_PYTHON ?? (process.platform === "win32" ? "python" : "python3");

function run(cmd: string, args: string[], timeoutMs = 300_000): Promise<{ code: number; out: string }> {
  return new Promise((res) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = "";
    const t = setTimeout(() => p.kill(), timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => {
      clearTimeout(t);
      res({ code: 127, out: `${cmd}: ${e.message}` });
    });
    p.on("close", (code) => {
      clearTimeout(t);
      res({ code: code ?? 1, out: out.trim() });
    });
  });
}

/** One PNG frame at `at` seconds. A 16:9 master is cropped to 9:16 around focus_x (0-1) so Flow gets the Short's shape. */
export async function extractFrame(video: string, at: number, out: string, focusX = 0.5): Promise<void> {
  mkdirSync(dirname(out), { recursive: true });
  const vf = `crop='min(iw,ih*9/16)':ih:'max(0,min(iw-min(iw,ih*9/16),iw*${focusX}-min(iw,ih*9/16)/2))':0`;
  const r = await run("ffmpeg", ["-v", "error", "-y", "-ss", String(at), "-i", video, "-frames:v", "1", "-vf", vf, out]);
  if (r.code || !existsSync(out)) throw new Error(`Could not grab the frame at ${at}s from ${video}: ${r.out || "ffmpeg is not installed (see FFMPEG_HINT)"}`);
}

export interface FaceResult {
  pass: boolean;
  score?: number;
  line: string;
}

/** btr_face_check.py: cover vs the source frame (>= 0.60), and vs a second real photo (>= 0.35) when there is one. */
export async function faceCheck(candidate: string, source: string, second?: string): Promise<FaceResult> {
  const r = await run(py(), [join(toolsDir(), "btr_face_check.py"), candidate, source, second ?? "-", "photoreal"], 600_000);
  const line = r.out.split("\n").filter(Boolean).pop() ?? "";
  const score = Number(line.match(/vs source ([\d.]+)/)?.[1]);
  return { pass: r.code === 0 && line.startsWith("PASS"), score: Number.isFinite(score) ? score : undefined, line: line || "face check did not run" };
}

export interface CoverSpec {
  photo: string;
  out: string;
  mode: "ai" | "real";
  result: "win" | "loss";
  tag: string;
  setup: string;
  word: string;
  strip: { event: string; parts: { t: string; s?: "won" | "lost" }[] };
  focus_x?: number;
}

/** btr_cover_build.py: the V2.8 layout with the BORN TO REPRESENT text wordmark. */
export async function buildCover(spec: CoverSpec, specPath: string): Promise<void> {
  writeFileSync(specPath, JSON.stringify(spec, null, 2));
  const r = await run(py(), [join(toolsDir(), "btr_cover_build.py"), specPath]);
  if (r.code) throw new Error(r.out || "btr_cover_build.py failed");
}
