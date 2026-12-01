# BSquare — Injectable Frontend-Agent

Drop a single JS bundle into any web page to mount a Shadow-DOM-isolated AI
chat widget that streams from an AG-UI / PydanticAI backend and can act on the
host page's DOM through **host actions**. It can also render interactive
**A2UI cards** (product cards, forms, charts) in the chat.

**[Developer quickstart](https://getbsquare.com/quickstart.html)** ·
**[Docs](docs/README.md)** · [Live demo](https://store-demo.getbsquare.com/)

## Packages

| Package                | Where             | Install                  |
| ---------------------- | ----------------- | ------------------------ |
| `bsquare-widget` (npm) | `packages/widget` | `npm i bsquare-widget`   |
| `getbsquare` (pip)     | `packages/host`   | `pip install getbsquare` |

`getbsquare` works with PydanticAI 1.x and 2.x. The examples use 1.x model names, so `pip install getbsquare "pydantic-ai<2"` runs them as written.

## 60-second tour

Frontend (any page):

```html
<script src="bsquare-widget.global.js"></script>
<script>
  window.BSquare.mountAgent({
    apiUrl: "https://your-backend.example.com",
    hostActions: [
      {
        name: "navigate_to_page",
        description: "Go to a section",
        parameters: {
          page: {
            type: "string",
            description: "Section to go to",
            required: true,
          },
        },
        handler: (p) => {
          location.hash = p.page;
          return { success: true };
        },
      },
    ],
  });
</script>
```

### Widget options (`mountAgent`)

| Option                      | Default           | Purpose                                                                                      |
| --------------------------- | ----------------- | -------------------------------------------------------------------------------------------- |
| `apiUrl`                    | —                 | Backend base URL (`/agent` + `/host-action-result` are appended)                             |
| `agentName`                 | `"Assistant"`     | Header title                                                                                 |
| `welcomeMessage`            | built-in greeting | First message shown in the chat                                                              |
| `theme`                     | `"dark"`          | `"dark"` or `"light"` (BSquare is dark-first)                                                |
| `primaryColor`              | brand blue        | Accent color override                                                                        |
| `toolDisplay`               | `"minimal"`       | `"minimal"` (compact card) or `"detailed"` (adds each tool's result row)                     |
| `toolLabel`                 | tool name         | Tool-call text — a string (e.g. `"Executing action…"`) or `(toolName) => string`             |
| `suggestions`               | `[]`              | Starter-prompt chips shown until the chat starts; clicking one sends it as the first message |
| `showNewConversationButton` | `true`            | Show the reset button in the header                                                          |
| `apiToken`, `tenantId`      | —                 | Bearer token / tenant id (used by the multi-tenant recipe)                                   |
| `hostActions`               | `[]`              | Actions the agent can run on the page (see below)                                            |
| `uiActions`                 | `"direct"`        | A2UI button clicks that match a host action run on the page (`"direct"`) or go to the agent (`"agent"`) |

The full reference (events and instance methods) is in the [widget README](packages/widget/README.md).

Backend (FastAPI + PydanticAI):

```python
from fastapi import FastAPI
from pydantic_ai import Agent, RunContext
from bsquare_host import AgentState, host_action_proxy, mount_agent_app
from dataclasses import dataclass

@dataclass
class State(AgentState): pass
@dataclass
class Deps: state: State

agent = Agent("google-gla:gemini-2.5-flash", deps_type=Deps)

@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def navigate_to_page(ctx: RunContext[Deps], page: str) -> str:
    return f"Navigated to {page}"

app = FastAPI()
mount_agent_app(agent, app, lambda: Deps(state=State()), cors_origins=["*"])
```

## How host actions work

```
user → widget POST /agent (SSE) → agent calls tool `navigate_to_page`
  → @host_action_proxy advertises the action and awaits (keyed by tool_call_id)
  → widget matches the tool name to a registered hostAction, runs it on the page
  → widget POSTs /host-action-result → the waiting tool wakes and returns
```

More in the [page actions guide](docs/page-actions.md).

## Interactive cards (A2UI)

A backend tool can return `a2ui.render_surface(summary, components, data)` to
render cards with buttons in the chat. The model sees only the summary. A button
whose action matches a host action (like `add_to_cart`) runs on the page
instantly. See the [A2UI guide](docs/a2ui.md).

## Examples

- `examples/store-demo` — an outdoor-gear store the agent drives, with A2UI product cards ([live](https://store-demo.getbsquare.com/)).
- `examples/page-actions` — an ordinary cabin-booking page the agent reads and fills in with the built-in page actions, with no handlers ([live](https://page-actions-demo.getbsquare.com/)).
- `examples/single-agent` — full Docker Compose demo.
- `examples/multi-tenant` — one bundle, many tenants via a transparent dispatcher.

## Develop

```bash
# widget
cd packages/widget && npm install && npm run build && npm test
# host
cd packages/host && python -m venv .venv && . .venv/bin/activate && pip install -e '.[dev]' && pytest
```

## License

MIT
