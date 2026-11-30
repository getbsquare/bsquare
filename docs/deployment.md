# Deployment and troubleshooting

A BSquare setup has two parts:

- **The widget:** a static JavaScript bundle, `bsquare-widget.global.js`, loaded by the pages where the agent should appear.
- **The backend:** a FastAPI app (`getbsquare` + PydanticAI) that the widget talks to at `{apiUrl}/agent` (a streamed AG-UI run) and `{apiUrl}/host-action-result`.

The [`examples/`](../examples) folder has Docker Compose setups for both, with
notes for deploying on Coolify.

## Serving the widget

Pick one:

- **CDN:** `<script src="https://unpkg.com/bsquare-widget@0.2/dist/bsquare-widget.global.js"></script>`
- **Self-hosted:** copy `node_modules/bsquare-widget/dist/bsquare-widget.global.js` next to your pages. The examples do this in their web `Dockerfile`.
- **Bundled:** `import { mountAgent } from "bsquare-widget"` in your app.

If your site sets a **Content Security Policy**, allow:

- the script's origin, in `script-src`
- your backend's origin, in `connect-src`
- `https://fonts.googleapis.com` in `style-src` and `https://fonts.gstatic.com` in `font-src` (the widget loads its fonts from Google Fonts)

## Running the backend

```bash
uvicorn app:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips "*"
```

- **Use one worker process.** Pending page actions are kept in that process's memory, and the browser's result must reach the process that's waiting for it. Don't use `--workers N`, and don't run several replicas behind a load balancer unless it has sticky sessions. Async FastAPI handles many concurrent chats in one process.
- **Use `--proxy-headers` behind HTTPS termination** (Traefik, nginx, a PaaS). The widget posts to `/agent`, and the app redirects that to `/agent/`. Without proxy headers, the redirect points at `http://`, and browsers block it as mixed content.
- **Turn off response buffering** in any proxy in front of the backend (nginx: `proxy_buffering off;`), or replies arrive all at once instead of streaming.
- **Set CORS for your site's origins:** `mount_agent_app(..., cors_origins=["https://www.example.com"])`. `"*"` is fine for demos.
- **Pin `pydantic-ai<2`.** `getbsquare` 0.2 needs PydanticAI 1.x.

## Models

Any PydanticAI model that supports **tool calling** works: Gemini, OpenAI,
Anthropic, or Ollama and other OpenAI-compatible servers. The examples read the
model from `BSQUARE_MODEL`, plus `OLLAMA_BASE_URL` and `OLLAMA_API_KEY` for
Ollama.

- **Keep the model name in configuration, not code.** Hosted models get retired. When that happens, every request fails until you switch models.
- **Small models** sometimes call a tool twice, or ignore "keep it short" instructions. Test your prompts with the model you'll deploy. The store demo's prompt was tuned on `glm-5.3-flash` and `nemotron-3-super`.

## Authentication and tenants

- **`apiToken`** in `mountAgent` is sent as `Authorization: Bearer …` on every request, and also forwarded in the AG-UI `state` as `api_token`. BSquare doesn't check it. Add your own FastAPI middleware or dependency.
- **`tenantId`** is sent as `X-Tenant-ID`, and also keys the chat history in the browser. [`examples/multi-tenant`](../examples/multi-tenant) shows one widget bundle routed to different agents per tenant.
- **`/host-action-result` is unauthenticated.** A result only takes effect when it matches the random ID of a tool call in progress, so it can't be used to drive the agent. It does store whatever is posted, so on a public deployment, put it behind the same auth or rate limiting as `/agent`.

## Troubleshooting

### The chat says "Sorry, something went wrong"

The run failed on the backend, and the widget doesn't show the details. Look
at the backend logs and the browser console (`AG-UI run failed: …`). Common
causes:

- **The model was retired or renamed.** Providers answer `410` or `404 not found`. Switch `BSQUARE_MODEL`.
- **Missing or invalid API key** (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `OLLAMA_API_KEY`, …).
- **The connection closed mid-stream:** a proxy timeout, or the backend restarted.

### Nothing happens, and the console shows a CORS error

Add your page's origin to `cors_origins`, or check that the proxy passes
`OPTIONS` requests through.

### "Mixed content" or a blocked `http://…/agent/` redirect

Start uvicorn with `--proxy-headers --forwarded-allow-ips "*"`. See
[Running the backend](#running-the-backend).

### Page actions time out

The model gets "… is taking longer than expected" and the page doesn't change.

1. **Name mismatch.** The Python tool's name must equal the `hostActions` entry's `name`. Check `widget.getAvailableHostActions()` in the console.
2. **Several worker processes or replicas.** Run a single process (see above).
3. **`/host-action-result` is blocked.** Look for a failed POST in the browser's network tab (CORS, auth middleware, a proxy path rule).

### A page action ran twice

Upgrade to `getbsquare` 0.2.0 or later. Earlier versions could miss a result
that arrived before the tool started waiting, time out, and let the model retry.

### Replies appear all at once at the end

A proxy is buffering the event stream. Turn buffering off for the backend's
routes.

### `AttributeError: 'Agent' object has no attribute 'to_ag_ui'` or `Unknown model: google-gla:…`

PydanticAI 2.x is installed. Pin `pydantic-ai<2`.

### An old conversation keeps coming back

Chat history is kept in the browser's `localStorage` for 7 days, per
`tenantId`. The reset button in the widget header starts a new conversation.
