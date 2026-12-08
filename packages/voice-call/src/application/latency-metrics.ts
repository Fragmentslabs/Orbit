import type { LatencyReport } from '../domain/events'
import type { Clock } from '../ports/clock'

export type LatencyMark =
  | 'lastSpeech'
  | 'commit'
  | 'finalTranscript'
  | 'agentStart'
  | 'agentFirstText'
  | 'firstSentence'
  | 'firstAudio'

const ANSWER_MARKS: readonly LatencyMark[] = ['agentStart', 'agentFirstText', 'firstSentence', 'firstAudio']

/** Collects clock marks while a turn goes through the pipeline and turns them into a report. */
export class LatencyTracker {
  private readonly marks = new Map<LatencyMark, number>()

  constructor(private readonly clock: Clock) {}

  /** Records (or overwrites) a mark at the current time. */
  mark(name: LatencyMark): void {
    this.marks.set(name, this.clock.now())
  }

  /** Records a mark only the first time it is seen for the current answer. */
  markOnce(name: LatencyMark): void {
    if (!this.marks.has(name)) this.mark(name)
  }

  /** A new answer starts: forget the marks of the previous one. */
  startAnswer(): void {
    for (const name of ANSWER_MARKS) this.marks.delete(name)
    this.mark('agentStart')
  }

  hasAudio(): boolean {
    return this.marks.has('firstAudio')
  }

  report(turnId: string): LatencyReport {
    const span = (from: LatencyMark, to: LatencyMark): number | undefined => {
      const start = this.marks.get(from)
      const end = this.marks.get(to)
      return start === undefined || end === undefined ? undefined : Math.max(0, end - start)
    }
    const fields = {
      endpointingMs: span('lastSpeech', 'commit'),
      transcriptionMs: span('commit', 'finalTranscript'),
      agentFirstTextMs: span('agentStart', 'agentFirstText'),
      voiceFirstAudioMs: span('firstSentence', 'firstAudio'),
      totalMs: span('lastSpeech', 'firstAudio'),
    }
    const present = Object.entries(fields).filter(([, value]) => value !== undefined)
    return { turnId, ...Object.fromEntries(present) }
  }
}
