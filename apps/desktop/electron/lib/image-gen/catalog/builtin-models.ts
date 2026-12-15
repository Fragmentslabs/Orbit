import type { ImageModelSpec } from '@shared/image-gen'
import { hfResolveUrl } from '../../model-pinning'

/**
 * The models that ship in the catalog, as DATA. Nothing here is code that runs a model: the
 * `engine` field says which adapter does, and `files[].role` says what each file is for. Adding
 * or swapping a model is adding an entry (or the person's `custom-models.json`), not a code change.
 *
 * Every file is pinned to a commit with its exact size and sha256 (`model-pinning.ts`; the
 * catalog test enforces it). Sizes, hashes and licences were read from the origins during the
 * phase-0 spike (`docs/image-generation-spike.md`).
 *
 * `nativeSize` is the DRAFT size: what the model does well and fast. Direct 1024 px was
 * measured to be slow on every model and broken (duplicated subjects) on the SD family,
 * so the draft is small and "enlarge" is a separate step with an upscaler model.
 */

const KLEIN_QWEN = hfResolveUrl('unsloth/Qwen3-4B-GGUF', '22c9fc8a8c7700b76a1789366280a6a5a1ad1120', 'Qwen3-4B-Q4_K_M.gguf')


export const BUILTIN_MODELS: ImageModelSpec[] = [
  {
    id: 'flux2-klein-4b-q4',
    kind: 'generator',
    engine: 'sdcpp',
    name: 'FLUX.2 Klein 4B',
    description: 'Very good quality in 4 steps; understands reference images. The best balance for a 16 GB machine.',
    license: { name: 'apache-2.0', commercialUse: true },
    files: [
      {
        role: 'diffusion',
        name: 'flux-2-klein-4b-Q4_0.gguf',
        url: hfResolveUrl('leejet/FLUX.2-klein-4B-GGUF', '3b1f5a9dc3abb32238b053aeb3d823c30afdacbd', 'flux-2-klein-4b-Q4_0.gguf'),
        bytes: 2460378560,
        sha256: 'd1023499ef3f2f82ff7c50e6778495195c1b6cc34835741778868428111f9ff4',
      },
      {
        role: 'llm',
        name: 'Qwen3-4B-Q4_K_M.gguf',
        url: KLEIN_QWEN,
        bytes: 2497281312,
        sha256: 'f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a',
      },
      {
        role: 'vae',
        name: 'flux2-vae.safetensors',
        url: hfResolveUrl('Comfy-Org/flux2-klein-4B', '5b3abca5c0dc1ecd4eaf3340868d09063fc1c965', 'split_files/vae/flux2-vae.safetensors'),
        bytes: 336211292,
        sha256: '868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3',
      },
    ],
    requirements: { ramGb: 6 },
    generator: {
      nativeSize: 512,
      maxSize: 1024,
      sizeMultiple: 16,
      defaults: { steps: 4, guidance: 1, sampler: 'euler' },
      negativePrompt: false,
      edit: { mode: 'instruct', references: 4 },
    },
    // The text encoder (Qwen3-4B, 2.5 GB) is read from disk only when a prompt needs it and
    // dropped afterwards: measured on a 16 GB Mac at 1024 px it takes the peak from 4.9 to 3.1 GB
    // with the exact same picture and the same time (unlike --offload-to-cpu, which raised it
    // to 6.8 GB on unified memory).
    engineArgs: ['--params-backend', 'te=disk'],
  },
  {
    id: 'z-image-turbo-q4',
    kind: 'generator',
    engine: 'sdcpp',
    name: 'Z-Image Turbo',
    description: 'Excellent detail and text rendering, but slow on a laptop (about 80 s at 512 px).',
    license: { name: 'apache-2.0', commercialUse: true },
    files: [
      {
        role: 'diffusion',
        name: 'z_image_turbo-Q4_K.gguf',
        url: hfResolveUrl('leejet/Z-Image-Turbo-GGUF', 'c61c0e422dc8b541b7548cf33a4ef8302b0f8085', 'z_image_turbo-Q4_K.gguf'),
        bytes: 3864250304,
        sha256: '14b375ab4f226bc5378f68f37e899ef3c2242b8541e61e2bc1aff40976086fbd',
      },
      {
        role: 'llm',
        name: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
        url: hfResolveUrl('unsloth/Qwen3-4B-Instruct-2507-GGUF', 'a06e946bb6b655725eafa393f4a9745d460374c9', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'),
        bytes: 2497281120,
        sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
      },
      {
        role: 'vae',
        name: 'ae.safetensors',
        url: hfResolveUrl('Comfy-Org/z_image_turbo', '6fc90a3b1b653e935a0d175e260736de25b84df5', 'split_files/vae/ae.safetensors'),
        bytes: 335304388,
        sha256: 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38',
      },
    ],
    requirements: { ramGb: 8 },
    generator: {
      nativeSize: 512,
      maxSize: 1024,
      sizeMultiple: 16,
      defaults: { steps: 8, guidance: 1, sampler: 'euler' },
      negativePrompt: false,
      // No instruction editing: the picture is the starting point and `strength` says how far to
      // move from it (measured: 0.5-0.8 repaint the scene, so the "faithful" level matters here).
      edit: { mode: 'img2img', references: 1 },
    },
  },
  {
    id: 'ernie-image-turbo-q4',
    kind: 'generator',
    engine: 'sdcpp',
    name: 'ERNIE-Image Turbo',
    description:
      'Baidu ERNIE-Image distilled to 6-8 steps. Strong photographic realism (skin, hands, fur) and good prompt following. Text to image only: reference images are not understood. About 65 s for 512 px and 2.5 min for 1024 px on a 16 GB Mac, peak around 5.6 GB at 512 px.',
    license: { name: 'apache-2.0', commercialUse: true },
    files: [
      {
        role: 'diffusion',
        name: 'ernie-image-turbo-Q4_K_M.gguf',
        url: hfResolveUrl('unsloth/ERNIE-Image-Turbo-GGUF', 'a38270280633a5d318a9f51c18ef95eefb07c423', 'ernie-image-turbo-Q4_K_M.gguf'),
        bytes: 5019124416,
        sha256: 'ed3e035b631da47b0469b314dcce0afc3618fc9386f1af3d3e28710181e21d93',
      },
      {
        role: 'llm',
        name: 'Ministral-3-3B-Instruct-2512-Q4_K_M.gguf',
        url: hfResolveUrl('unsloth/Ministral-3-3B-Instruct-2512-GGUF', '7564922f37fa5bbb62b87f09a55c12f1f91d7a6a', 'Ministral-3-3B-Instruct-2512-Q4_K_M.gguf'),
        bytes: 2146497824,
        sha256: 'fd46fc371ff0509bfa8657ac956b7de8534d7d9baaa4947975c0648c3aa397f4',
      },
      {
        role: 'vae',
        name: 'flux2-vae.safetensors',
        url: hfResolveUrl('Comfy-Org/flux2-klein-4B', '5b3abca5c0dc1ecd4eaf3340868d09063fc1c965', 'split_files/vae/flux2-vae.safetensors'),
        bytes: 336211292,
        sha256: '868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3',
      },
    ],
    // Measured peak 5.6 GB at 512 px, 7.3 GB at 1024 px: 8 GB is "tight" on a 16 GB machine
    // (the fit rule compares against what is left after the system's 4 GB), never "too heavy".
    requirements: { ramGb: 8 },
    generator: {
      nativeSize: 512,
      maxSize: 1024,
      sizeMultiple: 16,
      defaults: { steps: 6, guidance: 1, sampler: 'euler' },
      negativePrompt: false,
      promptStyle: 'natural',
    },
    engineArgs: ['--params-backend', 'te=disk'],
  },
  {
    id: 'krea-2-turbo-q4',
    kind: 'generator',
    engine: 'sdcpp',
    name: 'Krea 2 Turbo',
    description:
      'Slow and careful: good for posters, infographics and layouts. Krea 2 distilled to 8 steps, text to image only (its edit mode needs a community LoRA that is not part of this entry). Measured on a 16 GB Apple M5: about 3.5 to 4 minutes at 512x704 and 9 minutes at 768x1024, peak memory 8 GB; 6 steps looked as good as 8 in the tests. Small text inside the picture is still unreliable. Krea 2 community licence: read it before any commercial use.',
    license: { name: 'krea-2-community-license', commercialUse: 'unknown' },
    files: [
      {
        role: 'diffusion',
        name: 'Krea-2-Turbo-Q4_K_M.gguf',
        url: hfResolveUrl('realrebelai/KREA-2_GGUFs', '9721c3ec932c43dff6dbb5793a816d9ad105277f', 'TURBO/Krea-2-Turbo-Q4_K_M.gguf'),
        bytes: 7216993376,
        sha256: '273a98be1afe317bc7228403b6434647eaf866cebe6aff1980c401b950473807',
      },
      {
        role: 'llm',
        name: 'Qwen3VL-4B-Instruct-Q4_K_M.gguf',
        url: hfResolveUrl('Qwen/Qwen3-VL-4B-Instruct-GGUF', '1cd86afb9a95c410a6038ab3b40d8b578c892266', 'Qwen3VL-4B-Instruct-Q4_K_M.gguf'),
        bytes: 2497281664,
        sha256: '66358cb18bb6b3b1b6675aa412c7a88ef01d228f481184d13668e5201c730a0a',
      },
      {
        role: 'vae',
        name: 'wan_2.1_vae.safetensors',
        url: hfResolveUrl('Comfy-Org/Wan_2.1_ComfyUI_repackaged', 'd6258323e18f14c60d37899da97ca555f3118259', 'split_files/vae/wan_2.1_vae.safetensors'),
        bytes: 253815318,
        sha256: '2fc39d31359a4b0a64f55876d8ff7fa8d780956ae2cb13463b0223e15148976b',
      },
    ],
    requirements: { ramGb: 10 },
    generator: {
      // The draft size: 512 px keeps a picture inside five minutes on a 16 GB machine; 1024 px took
      // about 18 minutes there, so it is offered but never the starting point.
      nativeSize: 512,
      maxSize: 1024,
      sizeMultiple: 16,
      defaults: { steps: 8, guidance: 1, sampler: 'euler' },
      negativePrompt: false,
      promptStyle: 'natural',
    },
    engineArgs: ['--params-backend', 'te=disk'],
  },
  {
    id: 'realesrgan-x4plus',
    kind: 'upscaler',
    engine: 'sdcpp',
    name: 'Real-ESRGAN x4+',
    description: 'General 4x enlargement, the more photographic of the two. About 35 s for 512 → 2048 px.',
    license: { name: 'bsd-3-clause', commercialUse: true },
    files: [
      {
        role: 'upscale',
        name: 'RealESRGAN_x4plus.pth',
        url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth',
        bytes: 67040989,
        sha256: '4fa0d38905f75ac06eb49a7951b426670021be3018265fd191d2125df9d682f1',
      },
    ],
    requirements: { ramGb: 1 },
    upscaler: { scale: 4, style: 'photo' },
  },
  {
    id: 'realesrgan-x4plus-anime-6b',
    kind: 'upscaler',
    engine: 'sdcpp',
    name: 'Real-ESRGAN x4+ Anime',
    description: 'Small and fast (about 11 s), made for drawings. On photos and fur it can look like paint.',
    license: { name: 'bsd-3-clause', commercialUse: true },
    files: [
      {
        role: 'upscale',
        name: 'RealESRGAN_x4plus_anime_6B.pth',
        url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth',
        bytes: 17938799,
        sha256: 'f872d837d3c90ed2e05227bed711af5671a6fd1c9f7d7e91c911a61f155e99da',
      },
    ],
    requirements: { ramGb: 1 },
    upscaler: { scale: 4, style: 'illustration' },
  },
]
