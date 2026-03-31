# SPEC: Improve Direct-Run Display Semantics for Split Output Artifacts

## Status
Planned

## Summary
The recent output-splitting work successfully fixed the destructive overwrite bug in direct subagent runs by separating:
- assistant response artifacts (`*_output.md`)
- substantive result artifacts (`*_result.md`)
- published output files (for example `findings.md`)

However, the direct-run display semantics are still weak.
The visible tool result often shows only a redundant assistant response such as:
- `Done — findings written to /path/findings.md`

This is no longer destructive, but it is misleading and low-value. The UI does not clearly communicate:
- what source produced the published output
- where the published output lives
- where the response artifact lives
- where the result artifact lives

This spec defines the next incremental change: make direct-run results source-aware and render them accordingly.

## Problem

### Current state
For direct single-agent runs, the system can now preserve:
- the assistant response in `*_output.md`
- the substantive work product in `*_result.md`
- the published output file at the requested output path

But the tool result UI still primarily renders from `getFinalOutput(r.messages)`, which is often just a status line.

### Resulting UX problems
1. Users see a redundant or low-signal direct-run result.
2. The renderer does not show whether the published output came from:
   - the result artifact
   - a direct file write by the agent
   - fallback assistant response text
3. The renderer still relies on parsing output paths from task text in some places.
4. Empty assistant text can be falsely treated as suspicious even when the real result was published from an artifact.

## Goals

### Primary goals
1. Make direct-run results explicitly source-aware.
2. Improve single-run rendering so it reflects the real output flow.
3. Distinguish assistant response artifacts from result artifacts in the UI.
4. Preserve compatibility with existing runs and results that do not yet carry source metadata.
5. Keep the change incremental and low risk.

### Secondary goals
1. Create a clean foundation for future output-source configuration.
2. Reduce dependence on regex parsing of output targets from task text.
3. Prepare the system for future improvements such as artifact previews.

## Non-goals
1. Change chain propagation semantics (`{previous}`) in this iteration.
2. Render full result-artifact content in the direct-run panel.
3. Introduce new user-facing configuration like `outputSource` yet.
4. Redesign async rendering or widgets in this iteration.
5. Remove assistant response artifacts.

## Proposed Change

## 1. Add source metadata to `SingleResult`
Extend `SingleResult` with:

- `outputSource?: "text" | "result_artifact" | "agent_written"`
- `publishedPath?: string`

### Meaning
- `text`
  - the published output came from assistant response text persisted by the extension
- `result_artifact`
  - the published output came from the dedicated `*_result.md` artifact
- `agent_written`
  - the published output was already written directly to the destination during the run and preserved

`publishedPath` is the actual destination path used for the published output.

## 2. Return `outputSource` from direct-run finalization
Update `finalizeSingleOutput()` to return:
- `displayOutput`
- `savedPath`
- `saveError`
- `outputSource`

### Branch mapping
- publish from `resultArtifactPath` → `outputSource = "result_artifact"`
- preserve output file written during run → `outputSource = "agent_written"`
- fall back to assistant response persistence → `outputSource = "text"`

## 3. Populate `SingleResult` in `runSinglePath()`
After calling `finalizeSingleOutput()` in the single-run path:
- set `r.outputSource`
- set `r.publishedPath`

This ensures downstream rendering has access to the actual source and published target.

## 4. Make rendering source-aware in `render.ts`

### 4a. Improve artifact display for direct single runs
When a result artifact or preserved direct-write output exists, render both channels explicitly.

Preferred display:
- `Published: /path/findings.md`
- `Source: result artifact` or `Source: agent-written output`
- `Result artifact: ..._result.md`
- `Text log: ..._output.md`

If there is no result artifact and publication came from response text, keep a simpler display.

### 4b. Stop treating empty assistant text as suspicious when output came from an artifact
Update empty-output warning logic so that if:
- `outputSource === "result_artifact"`
- or `outputSource === "agent_written"`

then empty assistant text is acceptable and should not trigger the existing warning path.

### 4c. Prefer `publishedPath` over regex extraction
Where rendering currently parses output targets from task text, prefer `publishedPath` when available.
Fall back to regex extraction only for old results or code paths that do not populate the new metadata.

## UX Recommendation
For now, use the more explicit display variant.

Preferred single-run display fields:
- `Published: /path/findings.md`
- `Source: result artifact | agent-written output | assistant response`
- `Result artifact: ..._result.md` (when present)
- `Text log: ..._output.md`

Rationale:
- explicitness is valuable while this behavior is still new
- it helps debugging and validation
- it makes the artifact split visible and understandable

This can be simplified later if it feels too noisy.

## Compatibility Requirements

### Existing runs/results without metadata
If `outputSource` or `publishedPath` is absent:
- rendering must fall back to current behavior
- no regressions in old session rendering
- regex extraction remains as a backward-compatible fallback

### No-output runs
If no output path was configured or no publication occurred:
- fields may remain undefined
- rendering should continue to behave as today

### Async/direct parity
This spec only requires direct-run display semantics for now.
Async rendering may remain unchanged in this iteration if the required metadata is not yet threaded there.

## Implementation Plan

### Step 1 — metadata
Files:
- `types.ts`
- `single-output.ts`
- `subagent-executor.ts`

Work:
1. add `outputSource` and `publishedPath` to `SingleResult`
2. return `outputSource` from `finalizeSingleOutput()`
3. populate `r.outputSource` and `r.publishedPath` in `runSinglePath()`

### Step 2 — rendering
File:
- `render.ts`

Work:
1. make empty-output warning logic source-aware
2. improve single-run artifact display
3. prefer `publishedPath` over parsed task-string output path where available

## Test Plan

### Unit tests
Update/add tests around `finalizeSingleOutput()` to verify it returns:
- `outputSource = "result_artifact"` when publishing from result artifact
- `outputSource = "agent_written"` when preserving direct run output
- `outputSource = "text"` when falling back to assistant response persistence

### Rendering tests
Where practical, add targeted tests or assertions that:
- old results without metadata still render acceptably
- source-aware results render the expected labels
- empty assistant text does not incorrectly trigger warnings when output came from artifacts

### Manual verification
Run a direct `scoutmaster` invocation and verify:
1. `findings.md` contains the substantive report
2. `_output.md` contains the assistant response text
3. `_result.md` contains the substantive report
4. the direct-run UI/result clearly indicates publication source and artifact paths

## Success Criteria
1. Direct-run UI no longer feels like a redundant `Done` status line when the real result came from an artifact.
2. Users can see where the published output came from.
3. Users can distinguish response artifact vs result artifact.
4. Old results still render without breakage.
5. The change remains incremental and does not alter chain semantics.

## Future Follow-ups (out of scope here)
1. Optional preview/snippet from `*_result.md` in direct-run UI
2. Explicit config such as `outputSource` or `propagateSource`
3. Source-aware chain propagation from result artifacts
4. Async rendering parity
5. Reduced verbosity or alternate compact display modes

## Delegation Guidance
A subagent implementing this spec should:
- keep changes narrowly scoped to direct-run metadata and rendering
- avoid changing chain propagation semantics
- preserve fallback behavior for old results
- prefer red/green TDD with focused tests
- commit metadata changes separately from rendering changes if practical
