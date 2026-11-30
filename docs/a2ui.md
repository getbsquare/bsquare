# Interactive cards (A2UI)

Backend tools can render interactive UI inside the chat: product cards, small
forms, charts. They use [A2UI v0.9.1](https://a2ui.org/specification/v0.9.1-a2ui/),
an open protocol for agent-generated UI. The widget renders A2UI's basic
component catalog, and the `getbsquare` package has helpers for building it.

**This is experimental.** The component set and the wire format may change
before 1.0.

## When to use it

Use a card when the answer is something to **look at or act on**: a few
products to compare, a confirmation with a button, a short form. Plain text is
still better for explanations.

The model never sees the UI itself, only the one-line summary your tool returns.
That keeps prompts small and stops the model from repeating what the card
already shows.

## A first card

```python
from bsquare_host import a2ui

PRODUCT_CARDS = [
    a2ui.column("root", a2ui.template("/products", "card")),
    a2ui.card("card", "body"),
    a2ui.row("body", ["info", "add"], justify="spaceBetween", align="center"),
    a2ui.column("info", ["name", "meta"]),
    a2ui.text("name", a2ui.bind("name"), variant="h5"),
    a2ui.text("meta", a2ui.fmt("${category} · ${price}"), variant="caption"),
    a2ui.button("add", "add_label", "add_to_cart",
                 context={"product": a2ui.bind("name")}, variant="primary"),
    a2ui.text("add_label", "Add to cart"),
]


@agent.tool_plain
def show_products(category: str = ""):
    """Show product cards (name, price, Add to cart button) in the chat."""
    items = [p for p in PRODUCTS if not category or p["category"] == category]
    data = {"products": [{**p, "price": f"${p['price']}"} for p in items]}
    return a2ui.render_surface(f"Showed {len(items)} product cards", PRODUCT_CARDS, data)
```

How this works:

- **A surface is a flat list of components**, each with a unique `id`, plus a **data model** (any JSON).
- **Exactly one component has the id `"root"`.** Containers refer to their children by id: `children=[...]` for `row`, `column` and `list_`, and `child=` for `card` and `button`.
- **`a2ui.template("/products", "card")`** repeats the `card` component once per item of the `/products` array. Inside a template, **relative paths** like `a2ui.bind("name")` read from the current item.
- **`a2ui.bind(path)`** shows a value from the data model. **`a2ui.fmt("${a} · ${b}")`** builds a string from several values.
- **`render_surface(summary, components, data)`** returns a PydanticAI `ToolReturn`. The model sees `summary`, and the widget gets the UI. Each call creates a new surface with a unique id.

The store demo's
[`show_products`](../examples/store-demo/backend/app.py) is a complete example.

## Buttons

`a2ui.button(id, child, action, context=...)` fires an action called `action`.
`context` holds the arguments, resolved when the button is clicked, so
`bind(...)` gives the current value.

What happens on click depends on the action's name:

- **It matches a page action** (a `hostActions` entry, like `add_to_cart`). The widget runs it in the browser immediately, with `context` as the arguments. No model call is made, so it's instant. The click is recorded as `A2UI action: {..., "performed": {"result": ...}}` and reaches the agent with the user's next message. If the handler throws, the click is sent to the agent instead.
- **Anything else.** The widget sends the agent a user message, `A2UI action: {"version": "v0.9.1", "action": {"name", "surfaceId", "sourceComponentId", "timestamp", "context"}}`, and the chat shows the button's label. The agent decides what to do.

Pass `uiActions: "agent"` to `mountAgent` to send every click to the agent.

Add `a2ui.A2UI_SYSTEM_PROMPT` to your agent's instructions. It tells the model
what these messages are, and not to repeat an action marked `performed`. To
handle clicks in code instead, use `a2ui.parse_action(text)`, which returns the
`action` dict or `None`.

## Forms

Inputs are bound to the data model. Typing updates it locally, and a button's
`context` sends the values:

```python
SIGNUP = [
    a2ui.column("root", ["email", "subscribe"]),
    a2ui.text_field("email", "Email", "/form/email"),
    a2ui.button("subscribe", "subscribe_label", "subscribe",
                context={"email": a2ui.bind("/form/email")}, variant="primary"),
    a2ui.text("subscribe_label", "Subscribe"),
]

return a2ui.render_surface("Showed the signup form", SIGNUP, {"form": {"email": ""}})
```

`subscribe` isn't a page action, so the click reaches the agent with
`context: {"email": "..."}`. To send the whole data model with every click,
pass `send_data_model=True` to `render_surface`.

## Components

| Helper                                                | Notes                                                                        |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| `text(id, value, variant=)`                           | `variant`: `h1`–`h5`, `caption`, `body`                                      |
| `image(id, url, description=, fit=, variant=)`        | only `http(s)`, `data:image` and relative URLs are loaded                    |
| `row` / `column(id, children, justify=, align=)`      | `justify`: `start`, `center`, `end`, `spaceBetween`, `spaceAround`, `spaceEvenly` |
| `list_(id, children, direction=, align=)`             | `direction`: `vertical` or `horizontal` (a carousel, see below). `align`: `start`, `center`, `end`, `stretch` |
| `card(id, child)`                                     | a bordered box around one child                                              |
| `divider(id, axis=)`                                  | horizontal or vertical rule                                                  |
| `tabs(id, [(title, child), ...])`                     | one tab per child; the first tab starts active                               |
| `modal(id, trigger, content)`                         | the `trigger` component opens `content` in a dialog over the chat            |
| `button(id, child, action, context=, variant=)`       | `variant`: `default`, `primary`, `borderless`                                |
| `text_field(id, label, value_path, variant=)`         | `variant`: `shortText`, `longText`, `number`, `obscured`                     |
| `checkbox(id, label, value_path)`                     | boolean bound to `value_path`                                                |
| `choice_picker(id, label, [(label, value), ...], value_path, variant=, display_style=)` | `value_path` holds a list of the chosen values; option values are sent as strings. `variant`: `mutuallyExclusive` (default) or `multipleSelection`. `display_style`: `checkbox` (default) or `chips`. At most 100 options are shown, and a repeated value is dropped |
| `slider(id, label, value_path, max=, min=, step=)`    | number bound to `value_path`; `min` defaults to 0. `step` is a BSquare extension; without it the step is 1 for whole-number ranges and 1/100 of the range otherwise |
| `date_time_input(id, label, value_path, date=, time=, min=, max=)` | ISO 8601 string bound to `value_path`. `date=True, time=False` by default |
| `chart(id, spec)`                                     | BSquare extension: bar or line chart, see [CHART_SPEC.md](../packages/widget/CHART_SPEC.md) |
| `rating(id, value, max=, count=)`                     | BSquare extension: read-only stars with half-star precision. `max` defaults to 5; `count` is shown as `(128)` |
| `stepper(id, value_path, label=, min=, max=, step=)`  | BSquare extension: − and + buttons around a bound number. `min` and `step` default to 1 |

`children` can be a list of ids or a `template(...)`. Any text value can be a
literal, `bind(...)` or `fmt(...)`. Unknown components and unsafe image URLs
are skipped rather than breaking the card.

Inputs (`text_field`, `checkbox`, `choice_picker`, `slider`, `date_time_input`,
`stepper`) write to the data model only when their value is a binding. With a
literal value they are read-only. Without a `label`, they still get an
accessible name ("Slider", "Date", "Time", "Date and time", "Options").

Values of the wrong type or out of range are clamped or ignored: a slider value
above `max` shows `max`, and a date that isn't ISO 8601 shows an empty field.

`date_time_input` accepts `YYYY-MM-DD`, `HH:MM` (optionally with seconds and
a fraction), or a date and a time joined by `T` or a space. It shows the date
and time as written and ignores a `Z` or offset suffix (an offset must be
within ±14:00). Anything else, including a date that doesn't exist like
`2026-02-31` or a year outside 0001–9999, shows an empty field; an invalid
`min` or `max` is dropped. It writes back what the browser's picker returns:
`2026-12-01`, `14:30` or `2026-12-01T14:30`.

### Carousel

A horizontal `list_` with two or more children is a carousel. It shows most of
one item and a peek of the next, scrolls with a swipe or with the Previous and
Next buttons, and snaps to each item. With zero or one child it's a plain row.

### Modal

The trigger is usually a button. Activating it opens the dialog and nothing
else: the button's own action, whether an `event` or `openUrl`, is not run, so
the click doesn't reach the agent and no link opens.

Any other trigger (a `text`, an `image`, a `card`...) becomes one button as a
whole, named by its text or "Open details". Whatever is inside it is shown but
can't be focused, clicked or typed into, so a card with a stepper or a button in
it is still just one control that opens the dialog. Until the trigger component
arrives, nothing is shown.

The dialog covers the chat panel, not the page. While it's open, the rest of
the panel can't be reached with the mouse, Tab or a screen reader. It closes
with its close button, Escape, or a click outside it. Escape pressed in a field
of your page is left to your page. A button inside the
dialog that fires an `event` action closes it too, so the reply in the chat is
visible. An `openUrl` button leaves it open. A dialog can open another one;
Escape closes the top one and focus goes back to its trigger in the one below.

### Example: a product carousel

Each card has a rating, a quantity stepper and an Add to cart button that sends
the chosen quantity:

```python
PRODUCT_CAROUSEL = [
    a2ui.list_("root", a2ui.template("/products", "card"), direction="horizontal"),
    a2ui.card("card", "body"),
    a2ui.column("body", ["img", "name", "stars", "buy"]),
    a2ui.image("img", a2ui.bind("image"), description=a2ui.bind("name")),
    a2ui.text("name", a2ui.fmt("${name} · ${price}"), variant="h5"),
    a2ui.rating("stars", a2ui.bind("rating"), count=a2ui.bind("reviews")),
    a2ui.row("buy", ["qty", "add"], justify="spaceBetween", align="center"),
    a2ui.stepper("qty", "qty", max=9),
    a2ui.button("add", "add_label", "add_to_cart", variant="primary",
                context={"product": a2ui.bind("name"), "quantity": a2ui.bind("qty")}),
    a2ui.text("add_label", "Add to cart"),
]


@agent.tool_plain
def show_products(category: str = ""):
    """Show products as a swipeable carousel with ratings and quantities."""
    items = [p for p in PRODUCTS if not category or p["category"] == category]
    data = {"products": [{**p, "price": f"${p['price']}", "qty": 1} for p in items]}
    return a2ui.render_surface(f"Showed {len(items)} products", PRODUCT_CAROUSEL, data)
```

`stepper("qty", "qty")` uses a relative path, so each card keeps its own
quantity in its own item (`/products/0/qty`, `/products/1/qty`, ...). The
button's `bind("qty")` is resolved on click, so `add_to_cart` gets the current
value, for example `{"product": "Trail Stove", "quantity": 2}`.

The stepper shows the bound number as it is, so the button sends what the user
sees. A number outside `min`..`max` is shown unchanged; one press of − or +
moves it by `step` and brings it into range (a button that can't move it that
way is disabled). A numeric string such as `"5"` counts as that number. If an
item has no `qty`, or one that isn't a number or a numeric string, the stepper
writes `min` into the data model once, when it first appears. It never
writes on its own after that.

**Not implemented yet:** Video, AudioPlayer, input validation (`checks`),
themes, custom catalogs and ChoicePicker `filterable` (accepted and ignored).

## Tips

- **Keep the summary factual and short** ("Showed 3 product cards: …"). It's all the model knows about what the user sees.
- **Tell the model when to use the tool, and to keep its text short** afterwards: the cards already show names and prices. The store demo's prompt is a tested example.
- **Surfaces are saved with the chat history** in the browser, so they survive reloads. They are not sent back to the model.

## Wire format

For people writing their own backend or renderer:

- **Server → widget:** an AG-UI `CUSTOM` event named `"a2ui"`, whose `value` is a list of A2UI messages (`createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`), each with `"version": "v0.9.1"`. The event name is a BSquare convention, since A2UI doesn't define an AG-UI mapping. `render_surface` sends it through the tool return's metadata, which PydanticAI's AG-UI adapter forwards as-is. The low-level helpers are `a2ui.surface_messages()` and `a2ui.a2ui_event()`.
- **Widget → agent:** button clicks become a user message, `A2UI action: <json>`, as described above.
- **Accepted versions:** the widget accepts `v0.9` and `v0.9.1` messages and ignores others.
