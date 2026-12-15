/**
 * Sites a person may name instead of typing an address ("abre o youtube"). A small closed list on
 * purpose: a name that is not here is never guessed into a URL, the sentence goes to the chat.
 *
 * Names that are mostly installed as desktop apps (Spotify, Slack, Discord, WhatsApp, Notion, Figma,
 * Maps, Calendar...) are left out; the router would open the app. Keys are normalized (see `normalize`).
 */
export const KNOWN_SITES: Readonly<Record<string, string>> = {
  youtube: 'https://www.youtube.com/',
  gmail: 'https://mail.google.com/',
  google: 'https://www.google.com/',
  'google maps': 'https://maps.google.com/',
  'google drive': 'https://drive.google.com/',
  'google docs': 'https://docs.google.com/',
  'google calendar': 'https://calendar.google.com/',
  'google agenda': 'https://calendar.google.com/',
  github: 'https://github.com/',
  gitlab: 'https://gitlab.com/',
  'stack overflow': 'https://stackoverflow.com/',
  wikipedia: 'https://www.wikipedia.org/',
  reddit: 'https://www.reddit.com/',
  twitter: 'https://x.com/',
  x: 'https://x.com/',
  linkedin: 'https://www.linkedin.com/',
  facebook: 'https://www.facebook.com/',
  instagram: 'https://www.instagram.com/',
  netflix: 'https://www.netflix.com/',
  'mercado livre': 'https://www.mercadolivre.com.br/',
  chatgpt: 'https://chatgpt.com/',
  'hacker news': 'https://news.ycombinator.com/',
}
