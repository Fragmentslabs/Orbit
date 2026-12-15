import type { SpeechModelSpec } from '@shared/voice-gen'

/**
 * What the agent is told about the voice tools. Built from the ACTIVE model's capabilities, so the
 * agent is never offered a tag, a language or a knob the model does not have: a model with no tags
 * gets no tag list, and a model that cannot design voices never hears of `instruct`.
 */

function languageLine(model: SpeechModelSpec): string {
  const { languages, verifiedLanguages } = model.speech
  if (languages.includes('*')) return 'It speaks a very wide range of languages (hundreds); pass `language` as a code when the text is not in the language the model would guess.'
  const codes = languages.filter((l) => l !== 'auto').join(', ')
  const unverified = languages.filter((l) => l !== 'auto' && !verifiedLanguages.includes(l))
  return (
    `Languages: ${codes} (automatic detection by default).` +
    (unverified.length > 0 ? ` Quality was not checked by listening for: ${unverified.join(', ')}; if the user complains about the accent, say so and do not retry blindly.` : '')
  )
}

export function speakDescription(model: SpeechModelSpec, clonedVoices: string[]): string {
  const { speech } = model
  const lines = [
    `Speaks a text aloud with ${model.name}, a speech model running on this computer (free, private, nothing leaves it). Use it when the user asks for an audio, a narration, or to hear something read. The audio appears in your reply as a player and is kept in the Lab → Voice history.`,
    'Pass the text exactly as it should be spoken: plain sentences, numbers and abbreviations written out the way they are read. One request takes from several seconds to a minute, so keep each call to a few paragraphs at most and split long scripts.',
    languageLine(model),
  ]
  if (speech.nonVerbalTags.length > 0) {
    lines.push(
      `Expressive tags can be written inside the text, exactly as spelled: ${speech.nonVerbalTags.join(' ')}. Use them sparingly and only where a person would laugh, sigh or react; they are not spoken aloud.`,
    )
  } else {
    lines.push('This model has NO emotion or style tags: write plain text, never [brackets]. Expressiveness comes from the voice chosen, not from the text.')
  }
  if (speech.voiceDesign) {
    lines.push('`instruct` designs a voice from a short description in English (for example "female, young adult, moderate pitch"); it cannot be combined with `voice`.')
  }
  if (speech.clone) {
    lines.push(
      clonedVoices.length > 0
        ? `\`voice\` selects a voice the user registered: ${clonedVoices.join(', ')}. Omit it for the model's own voice.`
        : "The user has not registered any cloned voice yet, so only the model's own voice is available.",
    )
    lines.push('You can NOT create or clone voices: that is done by the user in the Lab, with their consent. Use only the voices listed.')
  }
  return lines.join('\n')
}

export function listVoicesDescription(): string {
  return 'Lists the voices `speak` can use: the model\'s own voice and the ones the user registered in the Lab → Voice section, with what the active model can do (languages, tags, voice design). Cloning is not available to you: it is done by the user.'
}
