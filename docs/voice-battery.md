# Voice battery

A repeatable way to measure the voice call instead of tuning it by ear. It replays audio clips through the
real call engine (`@orbit/voice-call`) on a virtual clock (a 10 s clip replays in milliseconds) and scores:

1. a breath inside a sentence must not split the turn;
2. a backchannel ("aham") or a cough must not interrupt the agent;
3. numbers, names and jargon must be recognised (word error rate);
4. latency from the end of speech to the first audible audio.

## Record clips

1. Open `tools/voice-clips/recorder.html` in Chrome or Edge. Enable the microphone (raw: no echo cancellation,
   no noise suppression, no AGC).
2. Read each phrase. Leave about half a second of silence before and after. At `[pause]` take a breath of
   roughly half a second. For interruption and backchannel takes just say the phrase: the harness plays a
   scripted agent answer under it.
3. Press Export. Allow multiple downloads. You get one WAV per phrase and a `manifest.json`.
4. Put them in `apps/desktop/.cache/voice-clips/` (gitignored). Use `--clips <dir>` for another folder.

Manifest entry: `id`, `file`, `text` (reference), `language`, `expectedTurns`, `tags`
(`breath-pause`, `numbers`, `jargon`, `backchannel`, `interruption`, `long`, `short`), optional `notes`,
`agentReplyMs` and `interruptsAtMs`. Rules: `breath-pause` and `interruption` expect 1 turn, `backchannel`
expects 0. WAV may be PCM (8/16/24/32 bit) or float32, any sample rate, mono or stereo.

## Run

From `apps/desktop` (uses `npx tsx`; nothing to install):

```
npm run voice:battery -- --synthetic                       # built-in synthetic clips, no recording needed
npm run voice:battery                                      # your clips in .cache/voice-clips
npm run voice:battery -- --config tuning.json              # CallConfig overrides
npm run voice:battery -- --compare previous-report.json    # improvements and regressions
npm run voice:battery -- --write-synthetic some/dir        # write the synthetic clips to disk
```

Options: `--clips <dir>`, `--stt oracle|orbit`, `--vad energy|silero`, `--turn-detector none|smart-turn`,
`--config <json>`, `--agent-delay-ms <n>` (scripted agent time to first word, default 800), `--max-wer <0..1>`
(default 0.2), `--report <path>` (default `<clips>/battery-report.json`). The exit code is 1 when a clip fails.

- `--stt oracle` (default): the recogniser knows the reference text and the timing of each word, so only the
  call logic (endpointing, merge, interruption, latency) is measured. Word error rate is 0 by construction.
- `--stt orbit`: the desktop dictation adapter. It needs the Electron main process; from plain Node the CLI
  prints a clear message and exits with code 2. `--vad silero` and `--turn-detector smart-turn` (needs
  `ORBIT_USER_DATA` pointing at the app data folder with the downloaded model) behave the same way.
- `--vad energy` uses the desktop `EnergyVad` when it loads, otherwise the replay `AmplitudeVad`.

Config file example: `{ "endpointing": { "minSilenceMs": 900 }, "interruption": { "minWords": 1 } }`.

## Scenarios

- **Plain turn** (no special tag): expects exactly `expectedTurns` committed turns, and the committed text
  equal to the reference (normalised: lowercase, no punctuation) within `--max-wer`.
- **Breath pause** (`breath-pause`): a 300-900 ms pause inside the sentence; expects ONE turn. An early commit
  that the merge window repairs before the agent is heard counts as one turn (reported as "early commits
  repaired").
- **Interruption** (`interruption`): a scripted agent answer (`agentReplyMs`, default 6 s) is playing; the clip
  starts `interruptsAtMs` (default 1 s) after the agent became audible. Expects the agent cut and the clip text
  as the next turn.
- **Backchannel** (`backchannel`): same setup; expects NO interruption and no turn.

## Read the report

Markdown table on screen plus `battery-report.json`. Per clip: turns (got/expected), WER, endpointing latency
(last speech frame to commit), total latency (last speech frame to first audio), PASS or FAIL with the reason.
Metrics: `splitTurns` (extra turns), `cutOff` (a turn ended before the sentence did and was not repaired),
`falseInterruption`, `missedInterruption`, WER (word-level Levenshtein over all clips), p50 and p95 of both
latencies. Total latency includes the scripted `--agent-delay-ms`, so compare runs with the same value.

## Compare runs

Keep the JSON of a run, change the tuning, run with `--compare old.json`. Metrics are listed as improvements,
regressions or unchanged (latency differences under 20 ms are noise), plus clips that flipped PASS/FAIL.

## Add a scenario

Scenarios are chosen from the tags in `packages/voice-call/src/testing/replay/manifest.ts` (`scenarioOf`),
played in `run-clip.ts` and judged in `score.ts`. Add synthetic clips in `synth-clips.ts` and a test in
`battery.test.ts`. Tests: `cd packages/voice-call && npx vitest run src/testing/replay`.

Limits: replay is virtual and the agent and voice are fakes, so latency shows the call's own decisions, not
engine speed. The clip is mixed with digital silence around it, not with room noise.
