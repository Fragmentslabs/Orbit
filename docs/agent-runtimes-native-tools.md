# Agent runtimes: native tools

Study of 2026-11-28. Goal: the model of a runtime uses the tools of Orbit, and only those, so that the
permissions, the display and the loop of Orbit apply to every call.

Every result below comes from a probe on the installed CLI. The probe asks the model to list the exact
names of the tools it can call (`.orbit-build/cli-test/tools-probe.mjs`, `codex-probe.mjs`).

## What each CLI lets us do

| Runtime | Can we remove a native tool from the model? | How | Status |
| --- | --- | --- | --- |
| Claude Code | Yes | `--tools` allow list | Done. We keep `Task`, `WebSearch`, `WebFetch`, `ToolSearch`. |
| OpenCode | Yes | `OPENCODE_CONFIG_CONTENT` denies each tool | Done. |
| Grok 1.0.92 | Yes, with an agent profile | `grok agent --agent-profile <file> --no-leader stdio`; the file has `tools: search_tool, use_tool` in its front matter | Confirmed. Only the two MCP tools stay. |
| Codex 0.172.0 | Partly | `config.features.<name>=false` per thread removes `sleep_tool` (clock) only | `exec` (shell), `wait`, `request_user_input` and the `collaboration.*` tools stay. |
| Antigravity 1.5.19 | **Yes, with a custom agent** | A file `agents/orbit-runtime.md` in the Gemini folder (`--gemini-dir`), with `mainAgent: true`, `subagent: false` and `tools: []`, started with `acp --agent orbit-runtime` | Confirmed, with an Orbit tool call. The model sees only `manage_task` and the Orbit tools. Deny rules in `--settings` do not hide tools. |

### Findings that change what we did

1. **Grok: `--deny` does not remove a tool.** Our current argv passes `--deny` for 11 tools. The model
   still sees all 26 tools; Grok only refuses the call. The flags `--tools` and `--disallowed-tools` are
   also ignored by `agent stdio`, with or without `--leader-socket`. Only `--no-subagents`,
   `--disable-web-search` (and the other `--no-*` flags) change the list. An agent profile with `tools:`
   works. An empty `tools:` means "all tools".
2. **Codex has no switch for `exec`.** The shell is a code-mode tool. Turning off `shell_tool`,
   `unified_exec`, `code_mode_host`, `view_image` and `multi_agent_v2` does not remove it. The control
   that works is the approval request: `approvalPolicy: on-request` plus a sandbox. Orbit already
   answers each request.
3. **Antigravity** names its tools in its own style. `disabledTools` in the binary belongs to MCP
   servers, not to built-in tools. Deny rules block a call but leave the tool in the list.

## One standard: Orbit tools only

The person has no switch to turn the native tools on. Two levels, and a driver reports the one it reaches:

- **removed**: the model does not see the native tools. (Claude Code, OpenCode, Grok, Antigravity.)
- **gated**: the model sees them, but every call goes to the permission flow of Orbit, which refuses it
  with the text "Use the Orbit tools". (Codex: the sandbox is read-only, so a write fails and a read-only command still runs.)

Contract change (small):

- `RuntimeCapabilities.nativeTools: 'removed' | 'gated'` tells the registry what the driver does. It goes into
  `RuntimeStatus` for the screen.
- Each driver always applies its own switch (below). There is no option to turn it off. A call to a
  native tool that still gets through is shown with the tag `native` in the chat.

Per driver:

- Grok: write the profile file in the Orbit data folder and pass `--agent-profile` and `--no-leader`.
  Keep `--no-subagents`, `--disable-web-search`, `--no-memory` and `--no-plan` for the same reason.
  Remove `--deny` and `--permission-mode default` only after we confirm that the permission request
  still reaches Orbit.
- Codex: keep `features.sleep_tool=false`; keep `approvalPolicy: on-request`; refuse native `exec` and
  file changes with the Orbit text.
- Antigravity: Orbit writes `~/.gemini/agents/orbit-runtime.md` (`tools: []`, `mainAgent: true`) when a session
  opens, and starts `acp --agent orbit-runtime`. Confirmed with the real bridge: the model calls the Orbit
  tool (`Run mcp_orbit_echo_word`) and the session keeps its memory for the next turn. My first test said
  the CLI ignored `mcpServers`; that was wrong. It served the Orbit bridge, and my two test servers (http and
  stdio) did not load for a reason I did not find. The call also needed `bridgeToolName` to read the title.

## On the screen

- Provider detail: one line "Agent tools: only Orbit tools" or "Orbit asks first" (Codex). No switch.

## Open questions

- Does the model of Grok call `use_tool` for the Orbit tools without a prompt change? (The probe lists
  the tools; it does not make a call.)
- `manage_task` stays in Antigravity. It manages background tasks; it has no shell without `run_command`.
