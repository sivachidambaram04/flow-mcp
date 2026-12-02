// Unit checks for the pre-spend gate. Run: npm run build && node scripts/preflight-test.mjs
import assert from "node:assert/strict";
import { lintScene, gate } from "../dist/preflight.js";

const good = { mode: "original", first_frame_shows: "before_action", props: ["blue baby bottle"], motion_end_state: "swings the bottle down hard until it stops on the floor", faces_stay_on_angle: true, checked_against_neighbours: true };
const vid = (prompt, pf, extra = {}) => ({ prompt, type: "video", first_frame: "a.png", preflight: pf, ...extra });
const P = "Dad swings the blue baby bottle down hard until it stops on the floor, then holds still.";
const blocks = (s, c) => lintScene(s, 0, c).blocks;

assert.equal(blocks(vid(P, good)).length, 0, "good scene passes");
assert.ok(blocks(vid(P, undefined)).length, "missing preflight blocks");
assert.ok(blocks(vid(P, { ...good, first_frame_shows: "shows_action" })).length, "action already in first frame blocks");
assert.ok(blocks(vid("Dad swings the milk bottle down hard until it stops on the floor.", good)).length, "wrong prop wording blocks");
assert.ok(blocks(vid("Dad waves.", good)).length, "end state absent from prompt blocks");
assert.ok(blocks(vid(P + " He turns to the camera and smiles.", good)).length, "face turn blocks");
assert.ok(blocks(vid(P, { ...good, checked_against_neighbours: false })).length, "neighbour check required");
assert.ok(blocks(vid(P, { ...good, mode: "copy" })).length, "copy needs design table");
const cont = { props: { bottle: "blue baby bottle" }, forbidden: ["milk"] };
assert.ok(blocks(vid("Dad lifts the bottle until it stops overhead.", { ...good, props: [] }), cont).length, "continuity prop look required");
assert.ok(blocks(vid(P + " milk", good), cont).length, "forbidden word blocks");
// free scenes never block
assert.equal(blocks({ prompt: "x", type: "image" }).length, 0, "images are free");
assert.equal(blocks(vid("Dad waves.", undefined, { dry_run: true })).length, 0, "dry run is free");
assert.ok(lintScene({ prompt: "Ball floats", type: "video", dry_run: true }, 0).warns.length, "soft motion warns");
// modes
process.env.FLOW_MCP_PREFLIGHT = "warn";
assert.equal(gate([vid(P, undefined)]).blocked, false, "warn mode never blocks");
process.env.FLOW_MCP_PREFLIGHT = "off";
assert.equal(gate([vid(P, undefined)]).scenes.length, 0, "off skips");
console.log("preflight: all checks passed");
