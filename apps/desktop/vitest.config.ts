import { defineConfig } from 'vitest/config'
import path from 'node:path'

/**
 * Its own config (and not the one from vite.config.ts) because the tests run in Node,
 * without the Electron plugin and without the React one: loading that config here
 * would drag the whole app build into the suite.
 *
 * The aliases are the same as there — the modules under test import `@shared/*`.
 */
const root = path.resolve(__dirname, '../..')

export default defineConfig({
  resolve: {
    alias: [
      { find: '@orbit/shared/voice-call', replacement: path.resolve(root, 'packages/shared/src/voice-call.ts') },
      { find: '@orbit/shared', replacement: path.resolve(root, 'packages/shared/src/index.ts') },
      { find: '@orbit/voice-call', replacement: path.resolve(root, 'packages/voice-call/src/index.ts') },
      { find: '@shared', replacement: path.resolve(root, 'packages/shared/src') },
      { find: '@', replacement: path.resolve(__dirname) },
      { find: '~', replacement: path.resolve(__dirname) },
    ],
  },
  test: {
    environment: 'node',
    include: ['electron/**/*.test.ts', 'lib/**/*.test.ts', 'src/**/*.test.ts'],
    // The suite deals with real git and disk (worktrees, temporary
    // repositories, merges). The default 5s of vitest are too short when the
    // file runs in parallel with the others and the machine saturates: the test blows up
    // in the middle and still leaves a git process holding the temporary folder, which
    // then fails with EPERM in the afterEach.
    // The tests that make a commit in a temporary repository must not need a git identity on the machine
    // (a CI runner has none: "Author identity unknown").
    env: {
      GIT_AUTHOR_NAME: 'Orbit Test',
      GIT_AUTHOR_EMAIL: 'test@orbit.invalid',
      GIT_COMMITTER_NAME: 'Orbit Test',
      GIT_COMMITTER_EMAIL: 'test@orbit.invalid',
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
