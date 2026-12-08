# Voice clips

Tools to record your own voice clips for the voice battery (`docs/voice-battery.md`).

- `recorder.html`: open it in Chrome or Edge (double click, no server, no network). It asks for the
  microphone with echo cancellation, noise suppression and auto gain **off**, so the signal is raw like
  in a real call. It shows each phrase from `recording-script.json` (or any script you load with the
  file picker), records, converts to 16 kHz mono PCM16 and exports one `.wav` per phrase plus
  `manifest.json`.
- `recording-script.json`: the phrases (pt-BR). `[pause]` marks where to take a half-second breath; the
  marker is removed from the reference text. Entries without words (a cough) are recorded with an empty
  reference text.

Put the exported files in `apps/desktop/.cache/voice-clips/` (gitignored), then run `npm run voice:battery`
from `apps/desktop`.

Script format: `{ "version": 1, "language": "pt", "instructions": "...", "phrases": [ { "id", "text", "tags",
"expectedTurns", "instruction"?, "agentReplyMs"?, "interruptsAtMs"? } ] }`.
