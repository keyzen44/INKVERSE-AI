# Local AI setup

Inkverse works without any model: `INKVERSE_TEXT_PROVIDER=local` uses the
deterministic story engine, and images can be uploaded rather than generated.
This guide adds local model providers for prose and images.

## Text with Ollama

1. Install Ollama for your OS from the official distribution.
2. Pull a model that fits your RAM/VRAM:

   ```bash
   ollama pull llama3.1
   # or a smaller model for a laptop
   ollama pull llama3.2:3b
   ```

3. Confirm the API is listening:

   ```bash
   curl http://127.0.0.1:11434/api/tags
   ```

4. Configure Inkverse:

   ```bash
   INKVERSE_TEXT_PROVIDER=ollama
   OLLAMA_BASE_URL=http://127.0.0.1:11434
   OLLAMA_MODEL=llama3.1
   ```

5. Start the app, sign in, and open Account or `GET /api/providers/status` to
   confirm the provider/model and successful calls. Use the provider connection
   test in the UI rather than assuming it is live.

Provider URLs must be `https://` or loopback `http://`. For Docker Desktop,
`http://host.docker.internal:11434` is the host from inside the container; on
Linux, use the host bridge address (for example `http://172.17.0.1:11434`) or
run Ollama in the compose network. Do not expose an unauthenticated Ollama
port to the internet.

## Images with ComfyUI

1. Install and start ComfyUI with the checkpoint you intend to use.
2. Configure:

   ```bash
   INKVERSE_IMAGE_PROVIDER=comfyui
   COMFYUI_BASE_URL=http://127.0.0.1:8188
   COMFYUI_CHECKPOINT=v1-5-pruned-emaonly.safetensors
   ```

3. Generate a cover or one character portrait first. If the provider is
   unavailable, the UI reports an honest 503 and keeps uploads, layout editing,
   speech bubbles, and local export available.

Generated artwork never includes title/author lettering; typography is composed
by the app. Character appearance locks and reference images are advisory, not
identity verification.

## Safety and cost

- Keys and model endpoints stay server-side. Never prefix secrets with `VITE_`.
- Keep AI rate limits enabled: `INKVERSE_AI_RATE_LIMIT=20`,
  `INKVERSE_AI_CONCURRENCY=2`, `INKVERSE_AI_GLOBAL_CONCURRENCY=4`.
- Set `INKVERSE_AI_TIMEOUT_MS`, `INKVERSE_AI_RETRIES`, and optional per-1K token
  cost variables to bound latency and spend.
- Prompt-injection text is treated as untrusted user content. The server does
  not send provider keys in model messages, and generated text is never
  auto-applied to the manuscript.
- A local model can still produce wrong or insecure prose. Treat all output as
  a suggestion; the writer approves canon changes explicitly.

## Verify without a model

```bash
INKVERSE_TEXT_PROVIDER=local npm test
```

The test suite uses the local engine and a loopback stub provider where it needs
to inspect provider traffic. No external model is required for CI.
