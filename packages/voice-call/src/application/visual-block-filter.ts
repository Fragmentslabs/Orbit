/**
 * Removes from a STREAM of text the blocks that exist for the eyes only: fenced code (which
 * includes ```mermaid and ```orbit-ui) and table rows. The fence opens in one delta and its
 * content arrives in later ones, so a filter that looks at one sentence at a time would read the
 * content aloud; this one keeps the state between deltas.
 *
 * Text outside those blocks goes through untouched (inline code, links and emphasis are the
 * business of `prepareForSpeech`).
 */
export class VisualBlockFilter {
  private inFence = false
  private ticks = 0
  private lineStart = true
  private inTableRow = false

  push(delta: string): string {
    let out = ''
    for (const char of delta) {
      if (char === '`') {
        this.ticks++
        continue
      }
      if (this.ticks > 0) out += this.closeTickRun()
      out += this.step(char)
    }
    return out
  }

  /** The stream ended: a short run of backticks that never became a fence is plain text. */
  flush(): string {
    return this.ticks > 0 ? this.closeTickRun() : ''
  }

  private closeTickRun(): string {
    const run = this.ticks
    this.ticks = 0
    if (run >= 3) {
      this.inFence = !this.inFence
      this.lineStart = false
      return ''
    }
    if (this.inFence || this.inTableRow) return ''
    this.lineStart = false
    return '`'.repeat(run)
  }

  private step(char: string): string {
    if (this.inFence) return ''
    if (char === '\n') {
      const wasRow = this.inTableRow
      this.inTableRow = false
      this.lineStart = true
      return wasRow ? '' : '\n'
    }
    if (this.inTableRow) return ''
    if (this.lineStart) {
      if (char === '|') {
        this.inTableRow = true
        return ''
      }
      if (char !== ' ' && char !== '\t') this.lineStart = false
    }
    return char
  }
}
