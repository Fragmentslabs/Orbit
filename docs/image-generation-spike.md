# Local image generation — phase 0 spike

Goal: check that small diffusion models run acceptably on a 16 GB Apple Silicon Mac through
`stable-diffusion.cpp` (Metal), before any product code is written. Nothing from the spike lives in the
repository: sources, binaries and weights stayed in a scratch folder.

## Setup

- Machine: Apple M5, 16 GB unified memory, macOS 26.4 (the target is an M4 Air, so expect slightly slower
  numbers there). The dev machine was under memory pressure (Safari and other apps open), but the page-out
  counter did not move during the runs, so the timings are real inference speed.
- Engine: `leejet/stable-diffusion.cpp` master-1221 (`9e2415c`), built with `-DSD_METAL=ON`. `sd-cli` is 62 MB,
  `sd-server` 64 MB. Both link Homebrew `openssl@4` dynamically: the packaged build has to turn SSL off or
  link it statically.
- Prompt: "A cinematic photo of a sunset over the sea, purple and orange sky, calm water", seed 42.

## Results

"CLI" runs load the weights on every call (about 10-12 s of the total). "Warm" runs go through `sd-server`
with the model already loaded.

| Model (files) | Size | Res. | Steps | Total | Sampling | Peak footprint | Quality |
|---|---|---|---|---|---|---|---|
| Z-Image Turbo Q4_K + Qwen3-4B-Instruct-2507 Q4_K_M + FLUX VAE | 6.7 GB | 1024 | 8 | 343 s | 290 s (35 s/step) | 4.3 GB | excellent |
| same | | 512 | 8 | 82 s | 69 s (7 s/step) | 4.3 GB | good |
| FLUX.2 Klein 4B Q4_0 + Qwen3-4B Q4_K_M + FLUX.2 VAE | 5.3 GB | 1024 | 4 | 93-96 s | 73-75 s (18 s/step) | 5.1 GB | very good |
| same | | 512 | 4 | 39 s | 27 s (4.7 s/step) | 5.1 GB | good |
| SDXL Turbo fp16 (single file) | 6.9 GB | 1024 | 4 | 51 s cold, 38 s warm | 28 s | 5.6 GB | medium |
| same | | 512 | 4 | 28 s cold, **11 s warm** | 19 s cold | 5.6 GB | medium |

- `--diffusion-fa` and `--offload-to-cpu` made no measurable difference on Klein.
- Z-Image at 1024 is too slow to ship as a default on this hardware; its quality is the best of the three.
- Not measured: thermal behaviour over a long series (the Air is fanless), SD 1.5 / SD-Turbo, FLUX.1 schnell,
  MLX-based runtimes. The engine's Metal path is documented as not fully optimised for large matrices, so a
  different runtime could be faster and is worth one comparison.

## What `sd-server` gives us

- Resident process that keeps the model loaded (warm SDXL Turbo 512: 11 s versus 33 s for the first call).
- HTTP APIs: OpenAI-style `/v1/images/generations` and `/v1/images/edits`, A1111-style `/sdapi/v1/txt2img`,
  `/img2img` and `/progress`, and a native async job API under `/sdcpp/v1`.
- An idle weight release option, a model catalog, and img2img / reference-image editing (FLUX.2 Klein
  supports reference images, which covers the "edit with a prompt" action of the mockups).

This fits the planned `ImageGenerationPort` well: the adapter talks HTTP to a child process that the app
starts, stops and idles out, exactly like the embedding worker.

## Consequences for the plan

1. Default to 512 px (or 768 px, to be measured) with an optional "high detail" 1024 px that shows an honest
   time estimate. Real numbers on the target machine have to replace the estimates in the mockups.
2. A "fast" profile should be warm and small. SDXL Turbo is the fastest but its licence is non-commercial and
   its quality is medium; SD 1.5 / SD-Turbo and a 768 px Klein run are the next things to measure.
3. FLUX.2 Klein 4B is the best quality-per-second candidate for the "detailed" profile and also gives editing.
4. Licences have to be checked at the source before any model is listed. Nothing here was verified.
5. Packaging: build `sd-server` without dynamic OpenSSL, per platform and architecture, like `whisper-server`.

## Upscaling instead of generating at 1024 (FLUX.2 Klein 4B, same prompt and seed)

| Path | Time | Output | Notes |
|---|---|---|---|
| Direct 512 | 36 s (CLI), 21 s (warm server) | 512 | the cheap draft |
| 512 + RealESRGAN x4plus | 36 s + 36 s = 72 s (CLI) | 2048 | sharper, but fur is smoothed; adds no real detail |
| 512 + hires fix (Lanczos x2, 2 steps, denoise 0.5) | 139 s (warm server) | 1024 | adds real detail, close to native |
| Direct 1024 | 105 s (CLI), 167 s (warm server) | 1024 | the reference (composition differs from the 512 seed) |

- The ESRGAN upscale is not "seconds": 36 s on an M5 for 512 to 2048, because the x4 model is heavy and the
  output is 4 M pixels. A x2 model (untested) should cost roughly a quarter of that.
- The warm-server numbers were noisy: the machine was paging (about 150 MB of page-outs during the runs), so
  the hires fix saving against the direct 1024 run in the same session (139 s vs 167 s) is an upper bound of
  noise, not a measurement to plan around.
- The workflow argument is stronger than the time argument: cheap 512 drafts (21-36 s) and pay for the
  enlargement only on the image the person picked.

## Follow-up measurements: 768 px and lighter upscalers

- **FLUX.2 Klein 4B at 768 px**: 53-55 s in two consecutive CLI runs (sampling 41.5 s, VAE 6.4 s, 3.2 GB peak),
  no paging. That puts it between 512 px (36 s) and 1024 px (105 s) and makes 768 px a usable "detailed" default.
- **RealESRGAN x2plus is not supported** by `stable-diffusion.cpp` ("unsupported image upscaler weights").
  Only the x4 ESRGAN family and MoSR load.
- **Upscale 512 to 2048 px**: `RealESRGAN_x4plus` 34-55 s, `RealESRGAN_x4plus_anime_6B` 10.5-17.5 s (18 MB
  weights, 0.2 GB of RAM). The tile size option did not help (128, 256 and 512 gave similar or worse times,
  within the machine noise). The anime 6B model keeps fur strands crisp but looks a little painterly; the
  x4plus one looks more photographic.
- Practical read: "Enlarge" can ship with the 6B model (about 11 s), the output being 2048 px or downscaled to
  1024 px; `x4plus` is the higher-quality, slower alternative. Both need the weights downloaded separately
  and their licences checked.

## SD family: upscaling 512 px versus generating directly at 1024 px

SD-Turbo, SDXL Turbo and SD 1.5, three prompts (landscape, character, animal), seed 21, `sd-server` with the
model already loaded. Upscaler: `RealESRGAN_x4plus_anime_6B` (512 to 2048 px, then reduced to 1024 px).

| Model | 512 px | + ESRGAN | Total via upscale | Direct 1024 px | Saving |
|---|---|---|---|---|---|
| SD-Turbo (4 steps) | 5.5 s | 10.6 s | 16 s | 28 s | 43% |
| SDXL Turbo (4 steps) | 10-23 s | 10.6 s | 21-34 s | 34-42 s | ~30% |
| SD 1.5 (20 steps) | 26 s | 11 s | 37 s | 204 s (one prompt) | 82% |

- **SD 1.5 and SD-Turbo were trained at 512 px.** Generated directly at 1024 px they duplicate the subject
  (two faces in the portrait, a broken composition in the landscape). For them, generate-small-then-upscale is
  not an optimisation, it is the only way to get a usable large image.
- **SDXL Turbo** is fine at 1024 px, so the comparison is about taste and cost: the upscaled version keeps the
  composition of the draft and is sharp; the direct version has slightly more natural texture in foliage.
- **Cost of the upscale is fixed**, about 10-12 s whatever the model (the SDXL 512 timings vary because the
  machine was also paging).
- **Quality loss from the anime 6B ESRGAN**: it sharpens, but exaggerates fur into strokes, smooths skin a little
  (plastic look) and adds no real detail. Landscapes look best.
- The seed gives a different composition at 512 and 1024 px, so direct-1024 images are not the same picture.
