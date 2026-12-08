# Realtime voice call

The realtime call lets the person talk to the agent out loud and cut it off by talking, like a phone
call. It replaces the classic half-duplex call (record → transcribe → answer → play) with a streaming
engine that runs in the desktop main process. The classic call is still there and is the default.

## Where things live

| Concern | Path |
|---|---|
| Engine (pure TypeScript: state machine, endpointing, interruption, speech queue) | `packages/voice-call/src/application` |
| Contracts the engine depends on (STT, TTS, agent, VAD, turn detector, audio in/out, clock) | `packages/voice-call/src/ports` |
| Speech text (numbers, dates, currency, units, symbols, markup → what a voice reads) | `packages/voice-call/src/speech-text` |
| Test doubles, replay harness and scoring | `packages/voice-call/src/testing` |
| Adapters over Orbit's own engines (Parakeet/Whisper, Supertonic/provider voice, chat engine, VAD, Smart Turn) | `apps/desktop/electron/lib/voice-call/adapters` |
| Composition, IPC and the call service (main process) | `apps/desktop/electron/lib/voice-call` |
| Capture, playback and the call UI (renderer) | `apps/desktop/src/lib/realtime-call`, `src/hooks/use-realtime-call.ts` |
| Phone transport over the companion WebSocket | `apps/desktop/electron/lib/voice-call/transport`, `apps/mobile/src` |

Dependencies point inward: the engine never imports an adapter. To use another STT, TTS or LLM, write an
adapter for the port and run the port's conformance suite
(`packages/voice-call/src/testing/conformance`) against it.

## Turning it on

Settings → Voice → call:

- **Realtime engine (beta)**: switches the call to this engine (`voice.call.engine = 'realtime'`).
- **Interrupt by talking**: lets your voice cut the agent (`voice.call.bargeIn`). Works best with a headset;
  on speakers it relies on the browser's echo cancellation.
- **Smart end-of-turn detection**: uses the Smart Turn model (8.7 MB, downloaded on first use) to tell a
  breath from the end of a sentence (`voice.call.smartTurn`).
- Dictation polish (separate feature): `dictationPolish`.

## What the engine does differently

- A breath inside a sentence does not split the turn: the silence window is `endpointing.minSilenceMs`
  (never below 500 ms in the app), longer when the sentence looks unfinished, and a turn that is committed
  too early is reopened and merged if the person keeps talking inside `endpointing.mergeWindowMs`.
- Talking over the agent only interrupts after `interruption.minSpeechMs` of speech and
  `interruption.minWords` recognised words, so "uh-huh" and coughs do not cut it.
- The agent writes normal text; the screen shows it as written and the voice reads the normalised form
  ("R$ 1.250,50" is read as an amount in words). Normalisation runs in the single synthesis entry point, so
  the classic call, the phone and the audio tool benefit too.
- An interrupted answer is cut in the chat history at the word the person actually heard.
- Reasoning is turned off for voice turns, only for that turn, to cut latency.

## Looking at latency

Every answer logs one line in the main-process console:

```
[voice-call] latency total=… endpointing=… agent=… voice=…
```

To also see it in the call panel run `localStorage['orbit.voice.debug'] = '1'` in the renderer console.
`total` is from the last speech frame to the first audible audio. `agent` is the time to the agent's first
text; a heavy model or a slow provider shows up there. `voice` is the first sentence's synthesis.

## Measuring instead of tuning by ear

Record your own voice clips and run the battery before and after every change; see
[voice-battery.md](voice-battery.md).

## Known limits

- Not yet exercised on real hardware in every path: capture with echo cancellation, gapless playback,
  Silero VAD and Smart Turn at runtime, the phone transport.
- A permission or question request from the chat engine during a call is shown in the panel ("waiting for
  your approval in the chat"); the voice does not announce it.
- The phone starts half-duplex (the microphone is gated while the agent speaks) because it has no echo
  cancellation yet; the interrupt button is its barge-in.
- Speech text gaps: decades like "1990s", currency after the amount ("10 USD"), ranges with currency, and
  feminine agreement outside a small list of nouns.
