# Page-actions example: Pinecrest Cabins

An ordinary cabin-rental page, with no BSquare-specific handlers, that the agent
can read and operate. Ask it to book a cabin and it reads the page, fills in the
booking form, presses **Check availability**, and reports the price the page
shows. The agent cursor shows each field and button it touches.

The page's only BSquare code is the script tag and this call:

```js
BSquare.mountAgent({
  apiUrl,
  pageActions: ["read_page", "highlight_element", "scroll_to_element", "fill_field", "click_element"],
});
```

The backend registers the matching tools with one call and has no cabin data:

```python
page_tools.register(agent, ["read_page", "highlight_element", "scroll_to_element", "fill_field", "click_element"])
```

Everything the agent knows about cabins, prices and policies comes from the page.

**Live:** https://page-actions-demo.getbsquare.com/

## Run it locally

```bash
(cd ../../packages/widget && npm install && npm run build)
cp ../../packages/widget/dist/bsquare-widget.global.js web/

# Backend (in one terminal). Set GEMINI_API_KEY, or the Ollama variables from .env.example.
cd backend
pip install getbsquare "pydantic-ai<2" uvicorn
GEMINI_API_KEY=... uvicorn app:app --port 8000

# Page (in a second terminal)
cd web && python3 -m http.server 5500
```

Open http://localhost:5500.

With Docker: `cp .env.example .env`, fill it in, then `docker compose up --build`.

## Things to try

- "What cabins do you have?" The agent reads the Cabins section.
- "What's your cancellation policy?" It reads the FAQ.
- "Where's the pricing?" It highlights the pricing table.
- "Book the Lakeside cabin for 2 nights from 12 December for 3 guests." It fills in the form, presses **Check availability**, and reports the total.
- Ask about the line of text in the footer. The footer has `data-bsquare-ignore`, so the agent can't see it.

## What the agent can and can't see

- `read_page` gives the agent an outline of headings, links, buttons, fields and named regions, each with a short ref. It can then read the text of one region.
- The page names its main sections with `data-bsquare="..."`, such as `data-bsquare="Prices and fees"`, so the agent can find and read them reliably. This is optional; labels and headings also work.
- `data-bsquare-ignore` hides an element and everything inside it. `data-bsquare-private` keeps the names of the controls inside visible but hides their values and all text.
- Clicking and filling are opt-in. With `pageActions: true` the agent can only read, highlight and scroll.
- The model reads page text, so pages with user-written content can carry instructions aimed at the model. Enable `click_element` and `fill_field` with that in mind.

The full guide is [docs/page-actions.md](../../docs/page-actions.md).
