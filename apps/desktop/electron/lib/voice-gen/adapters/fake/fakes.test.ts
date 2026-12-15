import { BUILTIN_SPEECH_MODELS } from '../../catalog/builtin-models'
import { describeSpeechEngineContract } from '../../contract/speech-engine.contract'
import { describeVoiceLibraryContract } from '../../contract/voice-library.contract'
import { FakeSpeechEngine, InMemoryVoiceLibrary } from './fakes'

const model = BUILTIN_SPEECH_MODELS[0]

describeSpeechEngineContract('fake', () => ({
  adapter: new FakeSpeechEngine({ stepMs: 5 }),
  model,
  paths: { model: '/models/fake.gguf' },
  reference: { path: '/voices/someone.wav', transcript: 'a transcript' },
}))

describeVoiceLibraryContract('in-memory', async () => ({ library: new InMemoryVoiceLibrary() }))
