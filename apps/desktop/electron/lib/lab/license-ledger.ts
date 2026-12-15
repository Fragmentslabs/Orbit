import { readJson, writeJson } from './json-file'

/**
 * The record of licences the person accepted before a download: `modelId → what was accepted
 * and when`. A model whose licence is not plainly commercial-safe is never downloaded without an
 * entry here; the entry also names the licence text it was given, so a later change of the
 * model's licence asks again.
 */
export interface LicenseAcceptance {
  modelId: string
  license: string
  acceptedAt: number
}

export class LicenseLedger {
  constructor(private readonly file: string) {}

  private async all(): Promise<Record<string, LicenseAcceptance>> {
    return readJson<Record<string, LicenseAcceptance>>(this.file, {})
  }

  /** Was this exact licence accepted for the model? */
  async isAccepted(modelId: string, license: string): Promise<boolean> {
    const entry = (await this.all())[modelId]
    return entry?.license === license
  }

  async accept(modelId: string, license: string, now = Date.now()): Promise<LicenseAcceptance> {
    const all = await this.all()
    const entry = { modelId, license, acceptedAt: now }
    all[modelId] = entry
    await writeJson(this.file, all)
    return entry
  }

  async list(): Promise<LicenseAcceptance[]> {
    return Object.values(await this.all())
  }
}
