# getbsquare

The Python backend half of [BSquare](https://getbsquare.com). BSquare puts an
AI agent on any web page, and the agent can **act on that page**. This package
connects a [PydanticAI](https://ai.pydantic.dev) agent to the
[`bsquare-widget`](https://www.npmjs.com/package/bsquare-widget) chat widget
over [AG-UI](https://docs.ag-ui.com):

- **`host_action_proxy`** turns a tool into a *page action*. When the model calls the tool, the widget runs the matching JavaScript in the visitor's browser and the result comes back to the model.
- **`mount_agent_app`** wires the agent, the result endpoint and CORS onto a FastAPI app in one call.
- **`bsquare_host.page_tools`** adds ready-made tools that read, highlight, scroll, fill and click on any page.
- **`bsquare_host.a2ui`** lets tools render interactive [A2UI](https://a2ui.org) cards in the chat.

[Live demo](https://store-demo.getbsquare.com/) · [Quickstart](https://getbsquare.com/quickstart.html) · [Docs](https://github.com/getbsquare/bsquare/tree/main/docs) · [GitHub](https://github.com/getbsquare/bsquare)

## Install

```bash
pip install getbsquare "pydantic-ai<2" uvicorn
```

`getbsquare` 0.2.2+ works with **PydanticAI 1.x and 2.x** and any Starlette
version. The examples here use PydanticAI 1.x model names such as
`google-gla:gemini-2.5-flash`, so the command above pins `<2` to match them.
On 2.x, use your provider's 2.x model name instead.

## Quick start

`app.py`:

```python
from dataclasses import dataclass

from fastapi import FastAPI
from pydantic_ai import Agent, RunContext

from bsquare_host import AgentState, host_action_proxy, mount_agent_app


@dataclass
class Deps:
    state: AgentState  # host_action_proxy keeps its handshake state here


agent = Agent(
    "google-gla:gemini-2.5-flash",  # any PydanticAI model that supports tool calling
    deps_type=Deps,
    system_prompt="You are the store assistant. Use add_to_cart to add items.",
)


@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def add_to_cart(ctx: RunContext[Deps], product: str) -> str:
    """Add a product to the visitor's cart by its exact name."""
    # The action itself runs in the browser; auto_format builds the reply.


app = FastAPI()
mount_agent_app(agent, app, lambda: Deps(state=AgentState()), cors_origins=["*"])
```

```bash
GEMINI_API_KEY=... uvicorn app:app --port 8000
```

On the page, register a page action with the same name:

```js
BSquare.mountAgent({
  apiUrl: "http://localhost:8000",
  hostActions: [
    {
      name: "add_to_cart",
      description: "Add a product to the cart",
      parameters: { product: { type: "string", description: "Exact product name", required: true } },
      handler: ({ product }) => ({ success: true, cart_count: cart.add(product) }),
    },
  ],
});
```

## `host_action_proxy(timeout=5.0, auto_format=False)`

Put it under `@agent.tool`. The tool's **signature and docstring are what the
model sees**, so name parameters and document them as for any tool.

When the model calls the tool:

1. The widget runs the page action with the same name in the browser.
2. It posts the result to `/host-action-result`.
3. The tool wakes up, keyed by the tool call's ID, and returns.

- **`timeout`:** seconds to wait for the browser. When it runs out, the tool returns a "taking longer than expected" message instead of failing.
- **`auto_format=True`:** the tool returns a ready-made summary: `✅ Add To Cart completed successfully: {...}`, `❌ … failed: <error>`, or `add_to_cart is taking longer than expected...` on timeout. Your function body only runs when there's no result. To customise those messages, return `{"timeout_message": ..., "error_message": ...}`. Any other return value is ignored.
- **`auto_format=False`:** your function is called with `host_result=` set to the browser's reply: `{"success": ..., "result": {...}}`, `{"timeout": True}` or `None`. Return whatever you want the model to see:

  ```python
  @agent.tool
  @host_action_proxy(timeout=3.0)
  async def get_cart(ctx: RunContext[Deps], host_result: dict | None = None) -> str:
      """Read the visitor's cart."""
      if host_result and host_result.get("success"):
          return f"Cart: {host_result['result']}"
      return "Couldn't read the cart right now."
  ```

  `host_result` is hidden from the model's view of the tool.

The deps object must have a `.state` with the `AgentState` fields: subclass
`AgentState` or include those attributes.

## `mount_agent_app(agent, app, deps_factory, *, path="/agent", cors_origins=None)`

This mounts the agent's AG-UI endpoint at `path` and adds
`POST /host-action-result`. If you pass `cors_origins`, it also adds CORS for
those origins. The widget calls `{apiUrl}/agent` and
`{apiUrl}/host-action-result`, so keep the default path unless you also proxy
those URLs.

`deps_factory` is called **once**, when the app is mounted.

## Ready-made page tools: `bsquare_host.page_tools`

These tools work with the widget's built-in page actions, so the agent can use
an ordinary page without you writing handlers:

```python
from bsquare_host import page_tools

agent = Agent(
    "google-gla:gemini-2.5-flash",
    deps_type=Deps,
    system_prompt="You help visitors book a cabin. " + page_tools.PAGE_TOOLS_SYSTEM_PROMPT,
)
page_tools.register(agent)  # read_page, highlight_element, scroll_to_element
```

`register(agent, actions=None, *, timeout=10.0)` adds one tool per name and
returns the names it added. With no `actions` it adds the read-only set
(`DEFAULT_PAGE_TOOLS`). `fill_field` and `click_element` change the page, so
you have to name them:

```python
page_tools.register(agent, ["read_page", "highlight_element", "scroll_to_element", "fill_field", "click_element"])
```

An unknown name raises `ValueError`. The deps need a `.state`, as for
`host_action_proxy`.

`timeout` is per call. It defaults to 10 seconds because when the model calls
several page tools at once, their timeouts all start together while the
browser runs them one after another, each after a short cursor glide.

**Use the same list in the browser:** `mountAgent({ pageActions: [...] })`.
Both halves are needed. Without `pageActions` on the page, every page tool
times out and the model is told `The page did not respond. Page actions may not
be enabled on this page.`

The model gets short replies: the page outline from `read_page` (each line has
a ref like `e12` that the other tools accept), `Clicked "Search".` and the like
on success, and `Failed: <reason>` when the page refuses. `PAGE_TOOLS_SYSTEM_PROMPT`
tells the model to read the page first and to use those refs.

The page's text goes to the model, and text written by other people can carry
instructions aimed at it (prompt injection). Enable `click_element` and
`fill_field` with that in mind. See the
[security notes](https://github.com/getbsquare/bsquare/blob/main/docs/page-actions.md#security).

## Interactive cards: `bsquare_host.a2ui`

Tools can render [A2UI v0.9.1](https://a2ui.org/specification/v0.9.1-a2ui/)
surfaces in the chat. The model only sees your short summary, and the UI goes
straight to the widget:

```python
from bsquare_host import a2ui

CARDS = [
    a2ui.column("root", a2ui.template("/products", "card")),  # one card per item
    a2ui.card("card", "row"),
    a2ui.row("row", ["name", "add"], justify="spaceBetween", align="center"),
    a2ui.text("name", a2ui.fmt("${name} · ${price}")),
    a2ui.button("add", "add_label", "add_to_cart", context={"product": a2ui.bind("name")}, variant="primary"),
    a2ui.text("add_label", "Add to cart"),
]


@agent.tool_plain
def show_products(category: str = ""):
    """Show product cards (with Add to cart buttons) in the chat."""
    items = [{"name": "Trail Stove", "price": "$69"}]
    return a2ui.render_surface(f"Showed {len(items)} products", CARDS, {"products": items})
```

- **Clicks that match a page action:** the button's action name (`add_to_cart`) matches a page action, so the widget runs it on the page straight away.
- **Other clicks:** they reach the agent as a message starting with `A2UI action:`. Add `a2ui.A2UI_SYSTEM_PROMPT` to your instructions so the model knows how to handle them. `a2ui.parse_action(text)` decodes them.

**Helpers:**
- Components: `text`, `image`, `row`, `column`, `list_` (horizontal is a carousel), `card`, `divider`, `tabs`, `modal`, `button`, `text_field`, `checkbox`, `choice_picker`, `slider`, `date_time_input`
- BSquare extensions: `chart`, `rating` (read-only stars), `stepper` (− and + around a number)
- Values: `bind(path)` for a data binding, `fmt(template)` for `formatString`, `template(path, component_id)` for repeating lists
- Lower level: `surface_messages()` and `a2ui_event()`

## Deployment notes

- **Run a single worker process.** The page-action handshake keeps pending calls in memory, so the result POST must reach the same process that is waiting for it. With several workers (`--workers 4`, or several replicas behind a load balancer), results can land in the wrong process and every page action times out.
- **Behind a TLS-terminating proxy**, start uvicorn with `--proxy-headers --forwarded-allow-ips "*"` so the app sees the real scheme and host. (Before 0.2.2, `/agent` redirected to `/agent/`, and without these flags the redirect pointed at `http://` and was blocked as mixed content.)
- **Choose a model you control the lifecycle of.** Hosted models get retired, and a retired model makes every request fail. The widget shows "something went wrong", and the backend logs the provider's error. Make the model name an environment variable, as in the examples.

## License

MIT
