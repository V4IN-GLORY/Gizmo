---
name: gizmo-code-orchestration
description: Coordinate authorized agents on Roblox code, Studio checks, and UI review with Gizmo. Use when delegation is requested and the work benefits from separate scoped briefs or independent review.
---

# Coordinate Gizmo work

The coordinating agent owns the design, shared contracts, verification, and decisions about what ships. Use the project's own guidance for provider choice, permissions, and approvals. Assign another agent when the work can stand alone and its outputs are useful to the parent. Use the harness's supported delegation tools.

## Scope a brief

- Give the agent the goal, the files or Studio session it owns, the required behavior, the relevant project rules, and scoped verification. Include needed paths and schemas because the agent may begin without the conversation.
- For implementation that needs a design decision, define the approach, interfaces, lifecycle cases, and engine APIs before handing it off. Use the [implementation guide](references/implementation-guide.md) when a worked code example or a lifecycle table would clarify the design.
- Keep changes to a shared contract with the coordinator. Assign parallel work only when the briefs can operate independently. Have workers report a blocker when their brief needs an interface or decision it lacks.
- For UI work, specify the story, exact states and sizes, captures, and fix list. Keep the final visual decision with the coordinator. Follow `gizmo-visual-loop` when the task calls for a reference-driven review.

## Batch known work

Before calling a tool, group work whose inputs are already known. Use one call when the tool accepts a list. Send independent reads together where the client supports it. Wait when a result determines the next input or when actions share mutable Studio state.

Put this rule in briefs that include tool use. Use one `run_timeline` for the scheduled actions and checks in a playtest and one `profile_scripts` request for known targets. Finish an audit before replacing the story it reads. When working in Studio, put a single agent in charge of mutable state shared by the briefs.

## Close the loop

Have the worker report its changes, checks and outcomes, and anything still unclear. Review the diff against the requested behavior and project rules, verify it through the normal entry point, and give focused correction instructions if needed. Check each claimed result in the relevant tool output or artifact before using it in the final report.

A compact brief can use this shape:

```markdown
## Goal
User-visible result and acceptance criteria.

## Scope
Owned files or Studio session, shared contracts, and relevant project rules.

## Approach
The decisions already made and the tool batches the agent can run independently.

## Verify
Scoped checks, expected output, and what to report if blocked.
```
