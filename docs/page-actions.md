# Page actions

A **page action** (also called a *host action* in the code) is a JavaScript
function on your page that the agent can call like a tool. It's what makes
BSquare more than a chat box: the agent can navigate, highlight, fill in, add
to a cart, or read state that only exists in the browser.

## How a call flows

```
 Browser (your page + widget)            Backend (FastAPI + PydanticAI)
 ────────────────────────────            ──────────────────────────────
 user sends a message ──── POST /agent (SSE stream) ───▶ model calls add_to_cart(product="Trail Stove")
                                                          @host_action_proxy starts waiting
 widget sees TOOL_CALL_END ◀──── tool call streamed ─────
 runs hostActions.add_to_cart.handler({product})
 POST /host-action-result ────── { toolCallId, result } ─▶ waiting tool wakes, returns to the model
                          ◀──── model's reply streamed ─── model answers "Added the Trail Stove"
```

The two sides are matched by **name** (the tool's function name and the
`hostActions` entry's `name`). Each call is matched by its tool-call ID, so
concurrent users don't mix.

## Both halves

**Backend.** This is what the model sees: the name, the parameters and the
docstring.

```python
@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def add_to_cart(ctx: RunContext[Deps], product: str, quantity: int = 1) -> str:
    """Add a product to the cart by its exact name; the page's cart counter updates."""
```

**Browser.** This is what runs.

```js
{
  name: "add_to_cart",
  description: "Add a product to the cart",
  parameters: {
    product: { type: "string", description: "Exact product name", required: true },
    quantity: { type: "number", description: "How many (default 1)" },
  },
  handler: ({ product, quantity = 1 }) => {
    const item = findProduct(product);
    if (!item) throw new Error(`No such product: ${product}`);
    cart.add(item, quantity);
    return { success: true, product: item.name, cart_count: cart.size };
  },
}
```

The browser-side `description` and `parameters` are **not sent to the model**.
Keep them in sync with the Python signature by hand. Treat them as
documentation for your own team.

## Designing good actions

- **Make actions small and specific.** `highlight_products(product | category)` works better than a generic `do_something(js)`. The model picks well among a handful of clearly named tools.
- **Use exact identifiers in arguments,** and put the valid values in the system prompt (the store demo lists every product name). Then validate in the handler: the arguments come from the model.
- **Return a small JSON object** that tells the model what happened: `{ success: true, cart_count: 3 }`. Throw, or return `{ success: false, error: "…" }`, when the action couldn't be done.
- **Read state through actions too.** `get_cart()` returning the cart contents lets the agent answer questions about things only the page knows.
- **Prefer actions that are safe to repeat.** If the browser is slow and the tool times out, the model may try again.
- **Don't confirm what the page already shows.** If adding to the cart bumps a visible counter, the model doesn't also need to show a notification. Say so in the prompt.

## Results, errors and timeouts

| What the handler does                     | What the model sees (`auto_format=True`)                         |
| ----------------------------------------- | ---------------------------------------------------------------- |
| returns `{ success: true, ... }`          | `✅ Add To Cart completed successfully: {...}`                    |
| returns `{ success: false, error: "x" }`  | `❌ Add To Cart failed: x`                                        |
| throws `Error("x")`                       | `❌ Add To Cart failed: x` (and the chat shows the error)         |
| no reply within `timeout` seconds         | `add_to_cart is taking longer than expected...`                  |

The timeout defaults to 5 seconds; the examples use 3. Page actions usually
finish in milliseconds, so a timeout normally means the widget isn't on the
page, or isn't registered with that name.

To write the model-facing text yourself, leave out `auto_format`. Your
function is then called with `host_result`:

```python
@agent.tool
@host_action_proxy(timeout=3.0)
async def get_cart(ctx: RunContext[Deps], host_result: dict | None = None) -> str:
    """Read the visitor's cart (items, quantities, total)."""
    if not host_result or host_result.get("timeout"):
        return "The page didn't respond; the cart is unknown."
    if not host_result.get("success"):
        return f"Couldn't read the cart: {host_result.get('error')}"
    cart = host_result["result"]
    return f"{cart['count']} items, total ${cart['total']}"
```

`host_result` is hidden from the model.

## Registering actions later

Actions can be added or removed after mounting, for example per page in a
single-page app:

```js
const widget = BSquare.mountAgent({ apiUrl, hostActions: [] });
widget.registerHostAction({ name: "apply_filter", description: "...", parameters: {}, handler });
widget.unregisterHostAction("apply_filter");
```

The backend tool has to exist either way. Calling a tool with no registered
page action ends in a timeout.

## Cards that call actions

An [A2UI](a2ui.md) button whose action has the same name as a page action runs
that action directly, with the button's `context` as the arguments. That's how
the store demo's "Add to cart" button updates the cart instantly.

## Security

A handler runs with your page's full privileges, and its arguments come from a
language model, which a user can talk into trying things. Treat the arguments
like user input:

- **Validate** IDs and values against what the page actually has.
- **Don't expose actions that do something irreversible** without the user confirming in your own UI. For example, `add_to_cart` is fine, but `place_order` should open your checkout rather than submit it.
- **Never build an action that evaluates code** or navigates to a URL taken from the arguments.

## Debugging

- **Browser:** listen to the widget's events (`host-action-executing`, `host-action-completed`, `host-action-error`) with `onHostMessage`, or watch the console. The widget logs each call.
- **Backend:** run `logging.getLogger("bsquare_host").setLevel(logging.DEBUG)` to log every wait, result and timeout.
- **A tool that always times out** usually means a name mismatch between the Python function and `hostActions`, a CORS problem on `/host-action-result`, or several backend worker processes. See [Deployment](deployment.md#page-actions-time-out).
