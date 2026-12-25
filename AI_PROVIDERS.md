# INKVERSE-AI — AI providers

All AI features (story generation, co-author edits, consistency analysis,
visual generation, character chat) go through one adapter,
`server/providers.js`. No provider SDKs are required: remote providers are
called over HTTPS with plain `fetch`, and a deterministic local engine covers
everything when no remote provider is configured — the app is fully usable
offline.

## Text providers

| Provider | Endpoint | Key env vars |
| --- | --- | --- |
| `openai` | OpenAI-compatible `POST /chat/completions` | `OPENAI_BASE_URL` (default `https://api.openai.com/v1`), `OPENAI_API_KEY`, `OPENAI_MODEL` |
| `ollama` | Ollama `POST /api/chat` (local models, no key) | `OLLAMA_BASE_URL` (default `http://127.0.0.1:11434`), `OLLAMA_MODEL` |
| `local` | Built-in story engine (`server/engine.js`), no network | — |

Select with `INKVERSE_TEXT_PROVIDER=auto|openai|ollama|local` (default
`auto`). `auto` prefers an explicitly configured remote provider, then falls
back to local-only providers, so a fresh install works with zero keys.

## Image providers

| Provider | Endpoint | Key env vars |
| --- | --- | --- |
| `openai` | OpenAI-compatible `POST /images/generations` | `OPENAI_IMAGE_BASE_URL` / `OPENAI_BASE_URL`, `OPENAI_IMAGE_API_KEY` / `OPENAI_API_KEY`, `OPENAI_IMAGE_MODEL` |
| `comfyui` | ComfyUI local HTTP API | `COMFYUI_BASE_URL`, `COMFYUI_CHECKPOINT` |

Select with `INKVERSE_IMAGE_PROVIDER=auto|openai|comfyui` (default `auto`).

## Safety and accounting rules

- **Credentials stay server-side.** Keys are read from the environment only;
  they are never sent to the client or stored in the document store.
- **URL policy.** Provider base URLs must be `https://`, or `http://` to a
  loopback host (for Ollama/ComfyUI on the same machine). URLs with embedded
  credentials are rejected.
- **Usage accounting.** Every remote call is recorded per provider (requests,
  successes/failures, latency, token counts and estimated cost where the
  provider reports them) and surfaced in the Account/Lab UI. Streaming
  responses, retries with backoff, and concurrency guards (`guardAi`) protect
  against runaway spend.
- **Failures degrade gracefully.** If a remote provider errors, generation
  endpoints surface the error; features that can fall back to the local engine
  do so and say so in the UI. Nothing silently invents success.

## What each provider powers

- **Text:** chapter generation/streaming, co-author actions (continue,
  rewrite, dialogue polish, …), plot generation, character chat, memory
  extraction.
- **Images:** covers, character portraits/reference sheets, manga panel art.
  The animatic exporter does **not** use an image provider — it replays
  existing panel stills client-side (see `ARCHITECTURE.md`).

## Honest limits

A live remote provider (real OpenAI key, real GPU-backed ComfyUI) is an
operator responsibility: without one, image generation is unavailable and
text generation uses the local engine. Provider quality/consistency of
generated images is never claimed as identity verification — character locks
are advisory (see `docs/API.md`, Phase 3).
