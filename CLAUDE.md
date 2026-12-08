# Orbit — conventions for contributors and coding agents

## Language

- **Code, comments, identifiers, file names, log lines and technical error messages are written in English.**
- **Portuguese (pt-BR) appears only in i18n resources**: the desktop main-process table `apps/desktop/electron/lib/i18n.ts`, the desktop renderer locales `apps/desktop/src/i18n/locales`, and the mobile locales `apps/mobile/src/i18n/locales`. Every user-visible string goes through them, with both languages.
- Commit messages are in English.

## Architecture of new modules

- Keep domain logic free of Electron, React Native and network code; talk to the outside world through small interfaces (ports) and put each concrete provider in an adapter, so an STT, TTS or LLM can be swapped without touching the logic.
- Prefer one folder per concern (`domain`, `ports`, `application`, adapters) over large mixed files, and cover each port with tests that any adapter must pass.
