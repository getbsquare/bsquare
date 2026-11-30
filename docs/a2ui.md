# A2UI surfaces (experimental)

Backend tools can render interactive UI in the chat using
[A2UI v0.9.1](https://a2ui.org/specification/v0.9.1-a2ui/) (basic catalog).

## Wire format

- **Server → widget:** an AG-UI `CUSTOM` event named `"a2ui"` whose `value` is a list of
  A2UI messages (`createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`).
  The event name is a BSquare convention, because A2UI does not define an AG-UI mapping.
- **Widget → agent:** when a Button with an `event` action is clicked, the widget sends a user
  turn `A2UI action: {"version":"v0.9.1","action":{name, surfaceId, sourceComponentId, timestamp, context}}`
  (plus `dataModel` if the surface set `sendDataModel`). The chat shows a short label instead.
- **Clicks that match a host action** (same name as a registered `hostActions` entry, e.g.
  `add_to_cart`) run on the page immediately, without an agent round-trip. The click is recorded
  with `"performed": {"result": ...}` and reaches the agent with the user's next message. If the
  handler throws, the click goes to the agent instead. Pass `uiActions: 'agent'` to `mountAgent`
  to always route clicks through the agent.
- Surfaces are stored in the chat session and are never sent back to the agent as history.

## Backend (getbsquare)

```python
from bsquare_host import a2ui

CARDS = [
    a2ui.column("root", a2ui.template("/products", "card")),
    a2ui.card("card", "name"),
    a2ui.text("name", a2ui.bind("name"), variant="h5"),
    # + a2ui.button("add", "add_label", "add_to_cart", context={"product": a2ui.bind("name")})
]

@agent.tool_plain
def show_products():
    return a2ui.render_surface("Showed 2 products", CARDS, {"products": [...]})
```

`render_surface` returns a PydanticAI `ToolReturn`. The model sees only the summary string,
and the A2UI messages travel in its metadata. Add `a2ui.A2UI_SYSTEM_PROMPT` to the agent's
instructions so it acts on `A2UI action:` turns. See `examples/store-demo/backend/app.py`.

## Supported components

Text, Image, Icon (name as text), Row, Column, List, Card, Divider, Button, TextField and
CheckBox are supported, plus a BSquare `Chart` component that takes the `spec` from
`CHART_SPEC.md`. Bindings can be literals, `{path}` (absolute or template-relative) or
`formatString`. Unknown components and unsafe image URLs are skipped.

**Not implemented yet:** Tabs, Modal, ChoicePicker, Slider, DateTimeInput, Video,
AudioPlayer, `checks`, themes and custom catalogs.
