# @orbit/voice-call

The real-time voice call of Orbit: the person talks, the agent answers out loud, and either side
can cut the other off. Pure TypeScript — no Electron, no React Native, no network code — so the
desktop and the phone run the same logic.

## Layout

```
src/
  domain/        entities and events (PcmChunk, CallPhase, UserTurn, CallEvent)
  ports/         the interfaces the call needs (SpeechToText, TextToSpeech, AgentPort,
                 VoiceActivityDetector, TurnDetector, AudioSource, AudioSink, Clock)
  application/   CallConfig, the CallSession contract and its implementation
  speech-text/   turns agent text into speakable text (numbers, symbols, markup, sentences)
  testing/       fakes, a fake clock and the replay harness
```

Dependencies point inward only: `application` knows `domain` and `ports`; `ports` know `domain`;
nothing here knows an engine. Concrete engines (Parakeet, Whisper, Supertonic, a cloud STT, the
chat engine...) live in **adapters** outside this package (`apps/desktop/electron/lib/voice-call`).

## Swapping an engine

Write an adapter that implements the port and run the port's conformance tests against it. The call
needs no change. Never import an adapter from this package.

## Conventions

Code, comments and identifiers are English; Portuguese appears only in the i18n tables of the apps.
