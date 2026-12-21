# Using Gizmo

If `AGENTS.local.md` exists beside this file, read it before starting. It holds private instructions
for this checkout.

Before calling a tool, group work whose inputs are already known. Use one call when the tool
accepts a list. Send independent reads together where the client supports it. Wait when a result
determines the next input or when actions share mutable Studio state.

- **UI review.** Wait for `mount_story` with `keep = true` to finish before auditing its mount.
  Mounts share `StarterGui.GizmoStory`, so finish each review before mounting a different story.
- **Playtests.** Use one `run_timeline` for planned setup, server and client actions, and assertions.
  Make dependent events wait on a known completion signal through `ctx:Await`.
- **Profiling.** Put known targets in one `profile_scripts` call, up to eight at a time. Use the
  baseline to decide what to measure when the targets are still unknown.

For a security audit, start with the project's server-side remote handlers and the validation
helpers they call. Check authorization, input validation, server-owned state, and rate limits.
Report code locations and recommended fixes. The [debugging skill](.claude/skills/gizmo-debugging/SKILL.md#reviewing-remote-handlers)
covers how to trace handlers when part of the source lives only in Studio.

## Reporting Gizmo issues

If you run into a bug, crash, or broken tool behavior in Gizmo itself (not in the user's game),
report it on [GitHub Issues](https://github.com/V4IN-GLORY/Gizmo/issues) with the tool call,
error message, and minimal reproduction steps (or ask the user to file it if you don't have
GitHub access).
