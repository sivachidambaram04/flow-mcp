import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { FFMPEG_HINT } from "./platform.js";

const run = promisify(execFile);
const FFMPEG = process.env.FLOW_MCP_FFMPEG ?? "ffmpeg";

// POST-CLIP CHECK (free, local). Looks at what a finished clip actually did, so nobody judges it from memory:
// a contact sheet to LOOK at, and for each pair of neighbouring clips how well the end of one matches the start of the next
// (SSIM, 1.0 = identical). Low = a visible jump (wrong prop, outfit or angle), unless a cut is intended.
async function ff(args: string[]) {
  try {
    return await run(FFMPEG, args, { maxBuffer: 32 * 1024 * 1024 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") throw new Error(`ffmpeg is not installed (${FFMPEG_HINT})`);
    throw err;
  }
}

async function frame(clip: string, at: "start" | "end", out: string) {
  await ff(at === "start" ? ["-y", "-i", clip, "-frames:v", "1", "-vf", "scale=320:-2", out] : ["-y", "-sseof", "-0.15", "-i", clip, "-update", "1", "-frames:v", "1", "-vf", "scale=320:-2", out]);
}

async function ssim(a: string, b: string): Promise<number> {
  const { stderr } = await ff(["-i", a, "-i", b, "-lavfi", "[0:v][1:v]scale2ref[x][y];[x][y]ssim", "-f", "null", "-"]);
  const m = /All:([0-9.]+)/.exec(stderr);
  return m ? Number(m[1]) : NaN;
}

export async function clipCheck(clips: string[], outDir: string) {
  if (!clips.length) throw new Error("Give at least one clip path.");
  mkdirSync(outDir, { recursive: true });
  const sheets: string[] = [];
  const joins: { from: string; to: string; ssim: number; verdict: string }[] = [];
  const starts: string[] = [];
  const ends: string[] = [];
  for (const [i, clip] of clips.entries()) {
    const s = join(outDir, `chk-${i + 1}-start.jpg`);
    const e = join(outDir, `chk-${i + 1}-end.jpg`);
    await frame(clip, "start", s);
    await frame(clip, "end", e);
    starts.push(s);
    ends.push(e);
    const sheet = join(outDir, `chk-${i + 1}-sheet.jpg`);
    // 8 frames across the clip: look at it, do not trust the prompt.
    await ff(["-y", "-i", clip, "-vf", "fps=2,scale=240:-2,tile=8x1", "-frames:v", "1", sheet]);
    sheets.push(sheet);
  }
  for (let i = 0; i + 1 < clips.length; i++) {
    const v = await ssim(ends[i], starts[i + 1]);
    joins.push({ from: clips[i], to: clips[i + 1], ssim: Math.round(v * 1000) / 1000, verdict: Number.isNaN(v) ? "unreadable" : v >= 0.6 ? "smooth join" : v >= 0.35 ? "visible change: check prop, outfit, angle" : "hard jump: different shot or wrong continuity" });
  }
  return { contact_sheets: sheets, joins, note: "Open every contact sheet and compare with the shot list before approving or spending on the next clip. SSIM is a guide, not a verdict." };
}
