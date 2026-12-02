# Lessons that the tools now enforce

Every line here cost credits or hours. Where a check can be automated it lives in `src/preflight.ts` (refuses a paid clip) or
`src/clipcheck.ts` (`flow_clipcheck`, free). Add a line AND a check when something new goes wrong.

| Lesson | Cost | Enforced by |
|---|---|---|
| First frame must show the moment BEFORE the action; a still that already shows the hit gets a second hit | 2 retakes | `preflight.first_frame_shows` |
| Name every prop with its exact look ("blue baby bottle", not "milk bottle") | 1 retake | `preflight.props` + `continuity.json` |
| One strong motion verb with direction and an end state; "flies"/"floats"/"keeps ...ing" loop or float | 15 + 7 credits | `preflight.motion_end_state`, soft-motion lint |
| A real or on-model face drifts when it turns to camera; first/last frames must already hold the turn | 2 retakes | `preflight.faces_stay_on_angle`, face-turn lint |
| Compare each clip with its neighbours (direction, prop, outfit), not just the reference | redo | `preflight.checked_against_neighbours`, `flow_clipcheck` joins |
| Copying a reference: tear down HOW each effect is built (inside the shot or between shots) before building; show a 3-5 s proof beside the reference | full 41 s rebuild | `preflight.mode` copy/inspired -> `design_table` + `proof_test_approved` |
| "@" in a composer prompt opens Flow's asset picker | 2 failed jobs | lint warning (driver strips it) |
| Realistic child photos never finish processing as Flow references; never reword to get past a check | hours | CLAUDE.md rule |

## Modes
- **copy**: match a reference exactly. Needs a design table and an approved proof test.
- **inspired**: borrow a technique, say what changes. Needs a design table.
- **original**: our own idea. Needs only the pre-flight answers; the lint still checks the prompt.

## continuity.json
Optional file in the project's output folder: `{"props":{"bottle":"blue baby bottle"},"forbidden":["milk"],"notes":["bottle travels left to right"]}`.
A prompt that names a prop without its exact look is refused (paid scenes) or warned (free ones).

## Switches
`FLOW_MCP_PREFLIGHT=strict` (default) refuses; `warn` reports only; `off` skips. Dry runs and images are never blocked.
