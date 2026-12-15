import type { ImageModelSpec } from '@shared/image-gen'

const COMMIT = '0123456789abcdef0123456789abcdef01234567'
const HASH = 'ab'.repeat(32)

/** A pinned download URL that passes the catalog rules. */
export function pinnedUrl(file: string): string {
  return `https://huggingface.co/owner/repo/resolve/${COMMIT}/${file}`
}

export function generatorSpec(overrides: Partial<ImageModelSpec> = {}): ImageModelSpec {
  return {
    id: 'test-gen',
    kind: 'generator',
    engine: 'fake',
    name: 'Test generator',
    description: 'A generator for the tests.',
    license: { name: 'apache-2.0', commercialUse: true },
    files: [{ role: 'checkpoint', name: 'model.gguf', url: pinnedUrl('model.gguf'), bytes: 4_000_000, sha256: HASH }],
    requirements: { ramGb: 4 },
    generator: {
      nativeSize: 512,
      maxSize: 1024,
      sizeMultiple: 64,
      defaults: { steps: 4, guidance: 1, sampler: 'euler_a' },
      negativePrompt: false,
    },
    ...overrides,
  }
}

export function upscalerSpec(overrides: Partial<ImageModelSpec> = {}): ImageModelSpec {
  return {
    id: 'test-up',
    kind: 'upscaler',
    engine: 'fake',
    name: 'Test upscaler',
    description: 'An upscaler for the tests.',
    license: { name: 'bsd-3-clause', commercialUse: true },
    files: [{ role: 'upscale', name: 'up.pth', url: pinnedUrl('up.pth'), bytes: 2_000_000, sha256: HASH }],
    requirements: { ramGb: 1 },
    upscaler: { scale: 4, style: 'general' },
    ...overrides,
  }
}
