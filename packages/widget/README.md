# bsquare-widget

Drop an AI agent into any web page. One script tag mounts a chat widget that
**acts on the page it's on**: it can navigate, highlight things, fill a cart,
and render interactive cards in the chat. It streams from an
[AG-UI](https://docs.ag-ui.com) backend. The companion Python package
[`getbsquare`](https://pypi.org/project/getbsquare/) wires one up with
PydanticAI in a few lines.

- **Isolated.** The widget renders in a Shadow DOM, so its CSS never leaks into your page and yours never leaks into it.
- **Page actions.** You register plain JavaScript functions, and the agent calls them like tools.
- **Interactive cards.** It renders [A2UI](https://a2ui.org) surfaces, such as product cards with buttons, that your backend sends.

[Live demo](https://store-demo.getbsquare.com/) · [Quickstart](https://getbsquare.com/quickstart.html) · [Docs](https://github.com/getbsquare/bsquare/tree/main/docs) · [GitHub](https://github.com/getbsquare/bsquare)

## Install

With a bundler:

```bash
npm i bsquare-widget
```

```js
import { mountAgent } from "bsquare-widget";
```

With a plain script tag (the bundle sets `window.BSquare`):

```html
<script src="https://unpkg.com/bsquare-widget@0.3/dist/bsquare-widget.global.js"></script>
```

React is bundled in, so there are no peer dependencies.

## Quick start

```html
<script src="https://unpkg.com/bsquare-widget@0.3/dist/bsquare-widget.global.js"></script>
<script>
  BSquare.mountAgent({
    apiUrl: "https://your-backend.example.com",
    agentName: "Store assistant",
    hostActions: [
      {
        name: "add_to_cart",
        description: "Add a product to the cart",
        parameters: {
          product: { type: "string", description: "Exact product name", required: true },
        },
        handler: ({ product }) => {
          cart.add(product); // your code
          return { success: true, cart_count: cart.size };
        },
      },
    ],
  });
</script>
```

You also need a backend. A minimal FastAPI + PydanticAI one is shown in the
[`getbsquare` README](https://pypi.org/project/getbsquare/), and full examples
are in [`examples/`](https://github.com/getbsquare/bsquare/tree/main/examples).

## Page actions (`hostActions`)

A page action is a function the agent can run in the visitor's browser:

1. The model calls a backend tool, for example `add_to_cart(product="Trail Stove")`.
2. The widget sees the call and runs your `handler` with the arguments.
3. It sends the handler's return value back to the backend, and the tool returns it to the model.

Each action needs **both halves**:

- **In the browser:** an entry in `hostActions`. The widget matches actions by `name`.
- **On the backend:** a tool with the same name, wrapped in `@host_action_proxy` from `getbsquare`. Its Python signature and docstring are what the model sees.

The `description` and `parameters` you give in the browser are for your own
reference and for `getAvailableHostActions()`. They are not sent to the model.

```ts
interface HostAction {
  name: string;
  description: string;
  parameters: Record<string, { type: string; description: string; required?: boolean }>;
  handler: (params: any) => any | Promise<any>; // the return value goes back to the agent
  // Optional: the element the action works on, so the agent cursor can point at it.
  // A CSS selector, or a function of the arguments returning an element or a selector.
  target?: string | ((params: any) => Element | string | null | undefined);
}
```

Return a small JSON-serialisable object, such as `{ success: true, ... }`. If
the handler throws, the error is shown in the chat and reported to the agent.
The backend waits 5 seconds by default (`host_action_proxy(timeout=...)`).
After that it tells the model the action is taking longer than expected.

More in the [page actions guide](https://github.com/getbsquare/bsquare/blob/main/docs/page-actions.md).

## Built-in page actions (`pageActions`)

The widget can read and work with an ordinary page without any handlers:

```js
BSquare.mountAgent({ apiUrl, pageActions: true });
```

`true` enables `read_page`, `highlight_element` and `scroll_to_element`.
`fill_field` and `click_element` change the page, so you have to name them:
`pageActions: ["read_page", "fill_field", "click_element"]`. To keep the agent
inside one part of the page, use `{ actions: [...], root: "#app" }`.

On the backend, register the same list with `page_tools.register(agent, [...])`
from `getbsquare`. Password and card fields are never read. Mark parts of your
page with `data-bsquare-ignore` to hide them from the agent, and with
`data-bsquare-private` to hide everything but the names of the controls in a
section. Targets from the model
are refs, names or labels, never CSS selectors. Details, privacy rules and
security notes are in the
[page actions guide](https://github.com/getbsquare/bsquare/blob/main/docs/page-actions.md#built-in-page-actions).

## Agent cursor

When the agent runs a page action that has a `target`, a small cursor with the
agent's name glides from the chat to the element and a ring pulses around it.
Then the action runs. The built-in actions have targets already. The action
waits at most 800 ms for the cursor. Visitors who prefer reduced motion get the
ring only. Turn it off with `agentCursor: false`.

## Options

`mountAgent(config)` accepts:

| Option                      | Default                   | Purpose                                                                                                                                                       |
| --------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiUrl`                    | `"http://localhost:8001"` | Backend base URL. `/agent` and `/host-action-result` are appended.                                                                                            |
| `hostActions`               | `[]`                      | Page actions the agent can run (see above).                                                                                                                   |
| `pageActions`               | off                       | Built-in page actions. `true` enables `read_page`, `highlight_element` and `scroll_to_element`. An array names the actions; `{ actions, root }` also limits them to one element. |
| `agentCursor`               | `true`                    | Show the agent cursor for page actions that have a `target`. `false` turns it off (`highlight_element` still shows its ring).                              |
| `agentName`                 | `"Assistant"`             | Title in the widget header.                                                                                                                                   |
| `welcomeMessage`            | built-in greeting         | First message shown in an empty chat.                                                                                                                         |
| `suggestions`               | `[]`                      | Starter-prompt chips shown until the chat starts. Clicking one sends it.                                                                                     |
| `theme`                     | `"dark"`                  | `"dark"` or `"light"`.                                                                                                                                        |
| `primaryColor`              | brand blue                | Accent colour override.                                                                                                                                       |
| `toolDisplay`               | `"minimal"`               | `"minimal"` shows a compact card per tool call. `"detailed"` also shows each result.                                                                         |
| `toolLabel`                 | the tool name             | Text on tool cards: a string, or `(toolName) => string`.                                                                                                      |
| `uiActions`                 | `"direct"`                | When an A2UI button's action has the same name as a page action, `"direct"` runs it on the page immediately. `"agent"` sends every click to the agent. |
| `showNewConversationButton` | `true`                    | Show the reset button in the header.                                                                                                                          |
| `apiToken`                  | none                      | Sent as `Authorization: Bearer <token>` on every request.                                                                                                     |
| `tenantId`                  | none                      | Sent as `X-Tenant-ID`. It also keeps a separate chat history per tenant.                                                                                      |
| `containerId`               | `"bsquare-container"`     | The element to mount into. It is created at the end of `<body>` if it doesn't exist.                                                                          |
| `onHostMessage`             | none                      | `({ type, data }) => void`. Receives every widget event (see below).                                                                                          |

## Interactive cards (A2UI)

Backend tools can render [A2UI v0.9.1](https://a2ui.org/specification/v0.9.1-a2ui/)
surfaces in the chat: cards, rows and columns of text, images, buttons, tabs,
dialogs, carousels, and inputs (text fields, checkboxes, choice pickers,
sliders, date and time pickers). BSquare adds a bar or line `Chart`, a star
`Rating` and a quantity `Stepper`. On the backend, return
`a2ui.render_surface(...)` from a tool (see `getbsquare`).

When a user clicks a card button:

- **If the action name matches a page action** (with the default `uiActions: "direct"`), the widget runs it straight away. The agent learns about the click with the user's next message.
- **Otherwise** the click goes to the agent as a message.

The wire format and the supported components are listed in
the [A2UI guide](https://github.com/getbsquare/bsquare/blob/main/docs/a2ui.md).

## Widget events

The widget dispatches a `bsquare-widget-message` DOM event (`event.detail`
holds `{ type, data, timestamp }`) and calls `onHostMessage` for each of these:

| `type`                  | When (`data`)                                                    |
| ----------------------- | ---------------------------------------------------------------- |
| `widget-mounted`        | The widget rendered (`theme`, `apiUrl`).                         |
| `widget-minimized`      | The user collapsed the chat to its launcher.                     |
| `widget-maximized`      | The user opened it again.                                        |
| `widget-unmounting`     | The widget is being removed.                                     |
| `message-sending`       | The user sent a message (`content`), before the request.         |
| `message-sent`          | The request for that message finished (`content`).               |
| `messages-updated`      | The conversation changed (`messageCount`, `lastMessage`).        |
| `new_conversation`      | The user reset the chat.                                         |
| `host-action-executing` | A page action is about to run (`action`, `params`).              |
| `host-action-completed` | A page action returned (`action`, `params`, `result`).           |
| `host-action-error`     | A page action threw (`action`, `params`, `error`).               |
| `host-actions-updated`  | A page action was registered or removed (`actions`).             |

## Instance methods

`mountAgent()` returns the widget instance:

| Method                          | Purpose                                         |
| ------------------------------- | ----------------------------------------------- |
| `registerHostAction(action)`    | Add a page action after mounting.               |
| `unregisterHostAction(name)`    | Remove one.                                     |
| `getAvailableHostActions()`     | Names of the registered page actions.           |
| `pointAt(target, { label })`    | Move the agent cursor to an element (or the first match of a selector) and pulse it. Resolves when it arrives, or at once if nothing matches. |
| `unmount()`                     | Remove the widget from the page.                |

## Chat history

Conversations are kept in the browser's `localStorage` (one per `tenantId`),
so they survive reloads and navigation across your site. They expire after
7 days, and the reset button starts a new one.

## License

MIT
