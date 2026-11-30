"""Store-demo backend — an injectable agent that ACTS on a live storefront.

Five host actions the widget runs against the Northwind store page:
navigate_to_page, highlight_products, add_to_cart, get_cart, show_notification.

Plus two A2UI tools that render interactive cards in the chat: show_products (a
carousel of product cards with ratings and quantity steppers) and show_gear_finder (a
small form). Card buttons named like a host action run on the page directly; the
others come back to the agent as "A2UI action:" messages.
"""

import os
from dataclasses import dataclass

from fastapi import FastAPI
from pydantic_ai import Agent, RunContext

from bsquare_host import AgentState, a2ui, host_action_proxy, mount_agent_app


@dataclass
class StoreState(AgentState):
    pass


@dataclass
class StoreDeps:
    state: StoreState


PRODUCTS = [
    {"name": "Trail Jacket", "category": "outerwear", "price": 189, "rating": 4.6, "reviews": 214},
    {"name": "Summit 45 Pack", "category": "packs", "price": 230, "rating": 4.8, "reviews": 96},
    {"name": "Carbon Trekking Poles", "category": "camp", "price": 120, "rating": 4.4, "reviews": 61},
    {"name": "Ridgeline 2 Tent", "category": "camp", "price": 349, "rating": 4.7, "reviews": 128},
    {"name": "Trail Stove", "category": "camp", "price": 69, "rating": 4.3, "reviews": 177},
    {"name": "Merino Wool Socks", "category": "accessories", "price": 24, "rating": 4.9, "reviews": 342},
]

# What the gear finder suggests for each activity (show_products(activity=...)).
ACTIVITY_GEAR = {
    "hiking": ["Trail Jacket", "Carbon Trekking Poles", "Merino Wool Socks", "Summit 45 Pack"],
    "camping": ["Ridgeline 2 Tent", "Trail Stove", "Merino Wool Socks"],
    "backpacking": ["Summit 45 Pack", "Ridgeline 2 Tent", "Trail Stove", "Carbon Trekking Poles", "Merino Wool Socks"],
}

CATALOG = (
    "\nProducts (use the EXACT name with add_to_cart and highlight_products product=...):\n"
    + "".join('- "{name}" ({category}, ${price})\n'.format(**p) for p in PRODUCTS)
    + """

Pages (navigate_to_page): home, outerwear, packs, camp, accessories.
Categories (highlight_products category=...): outerwear, packs, camp, accessories, all.
"""
)

# Model selection: Gemini by default, any BSQUARE_MODEL string, or Ollama via
# OLLAMA_BASE_URL (+ OLLAMA_API_KEY for Cloud). The model MUST support tool calling.
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL")
if OLLAMA_BASE_URL:
    from pydantic_ai.models.openai import OpenAIChatModel
    from pydantic_ai.providers.ollama import OllamaProvider

    model = OpenAIChatModel(
        os.getenv("BSQUARE_MODEL", "llama3.1"),
        provider=OllamaProvider(
            base_url=OLLAMA_BASE_URL,
            api_key=os.getenv("OLLAMA_API_KEY", "ollama"),
        ),
    )
else:
    model = os.getenv("BSQUARE_MODEL", "google-gla:gemini-2.5-flash")

agent = Agent(
    model=model,
    deps_type=StoreDeps,
    system_prompt=(
        "You are the shopping assistant for Northwind Supply, an outdoor-gear store. "
        "Act on the live page through host actions instead of merely describing things:\n"
        "- navigate_to_page(page): switch the store to a category page.\n"
        "- highlight_products: to spotlight ONE item, pass its exact name as `product` "
        "(e.g. product='Trail Jacket'). To spotlight a whole category, pass `category`. "
        "When the user asks about a single item, ALWAYS use `product` — never highlight "
        "everything.\n"
        "- add_to_cart(product, quantity): add an item; the page's cart counter updates by itself.\n"
        "- get_cart(): read the current cart contents before answering anything about the cart.\n"
        "- show_notification(message, level): a toast on the page. Only use it when the user "
        "asks for one or something failed — never to confirm an action the page already shows "
        "(adding to the cart, navigating, highlighting).\n"
        "- show_products(category, products, activity, max_price): render product cards (name, "
        "price, rating, quantity, Show and Add to cart buttons) in the chat. Use it when the user "
        "wants to browse, compare or get recommendations.\n"
        "- show_gear_finder(): render a small form (activity and budget) in the chat. Use it when "
        "the user wants help choosing gear but hasn't said what for or how much to spend. When its "
        "'find_gear' button comes back, call show_products(activity=<the chosen activity, if any>, "
        "max_price=<budget>) and nothing else.\n"
        "How to reply:\n"
        "- Call the tools first, then write ONE reply at the end; don't narrate between tool calls.\n"
        "- After show_products, the cards already list every name and price: do NOT list them "
        "again. Write one short sentence that adds something the cards can't (why they fit, or "
        "how they differ when comparing).\n"
        "- After show_gear_finder, write one short line inviting the user to pick; don't repeat "
        "the form's options.\n"
        "- Otherwise confirm what you did in one short line. Use exact product names.\n"
        + a2ui.A2UI_SYSTEM_PROMPT
        + "\n"
        + CATALOG
    ),
)


@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def navigate_to_page(ctx: RunContext[StoreDeps], page: str) -> str:
    """Switch the store to a category page (home, outerwear, packs, camp, accessories)."""
    return f"Opened the {page} page"


@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def show_notification(ctx: RunContext[StoreDeps], message: str, level: str = "info") -> str:
    """Show a toast on the store page (level: info | success | error)."""
    return f"Showed {level} notification"


@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def add_to_cart(ctx: RunContext[StoreDeps], product: str, quantity: int = 1) -> str:
    """Add a product to the cart by its exact name; the page's cart counter updates."""
    return f"Added {quantity} x {product} to the cart"


@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def highlight_products(ctx: RunContext[StoreDeps], product: str = "", category: str = "") -> str:
    """Spotlight items on the page.

    Pass `product` (the exact product name) to highlight a SINGLE item — use this
    whenever the user is asking about one item. Pass `category`
    (outerwear/packs/camp/accessories/all) to highlight a whole group instead.
    """
    if product:
        return f"Highlighted {product}"
    return f"Highlighted {category or 'all'} products"


@agent.tool
@host_action_proxy(timeout=3.0, auto_format=True)
async def get_cart(ctx: RunContext[StoreDeps]) -> str:
    """Read the current cart contents (items, quantities, and running total)."""
    return "Read the cart"


# A swipeable carousel with one card per product, rendered from the data model via a
# List template. Paths without a leading "/" (name, qty, ...) read the current product,
# so each card keeps its own quantity in /products/<i>/qty.
PRODUCT_CARDS = [
    a2ui.list_("root", a2ui.template("/products", "card"), direction="horizontal"),
    a2ui.card("card", "card_body"),
    a2ui.column("card_body", ["card_head", "card_stars", "card_buy"]),
    a2ui.row("card_head", ["card_info", "card_show"], justify="spaceBetween", align="start"),
    a2ui.column("card_info", ["card_name", "card_meta"]),
    a2ui.text("card_name", a2ui.bind("name"), variant="h5"),
    a2ui.text("card_meta", a2ui.fmt("${category} · ${price}"), variant="caption"),
    a2ui.button("card_show", "card_show_label", "highlight_products", context={"product": a2ui.bind("name")}, variant="borderless"),
    a2ui.text("card_show_label", "Show"),
    a2ui.rating("card_stars", a2ui.bind("rating"), count=a2ui.bind("reviews")),
    a2ui.row("card_buy", ["card_qty", "card_add"], justify="spaceBetween", align="center"),
    a2ui.stepper("card_qty", "qty", min=1, max=9),
    a2ui.button(
        "card_add",
        "card_add_label",
        "add_to_cart",
        context={"product": a2ui.bind("name"), "quantity": a2ui.bind("qty")},
        variant="primary",
    ),
    a2ui.text("card_add_label", "Add to cart"),
]


@agent.tool_plain
def show_products(
    category: str = "",
    products: list[str] | None = None,
    activity: str = "",
    max_price: float | None = None,
):
    """Render product cards (name, price, rating, quantity, Show / Add to cart) in the chat.

    Pass `products` (exact names) to show specific items, `category`
    (outerwear/packs/camp/accessories) for a group, or `activity`
    (hiking/camping/backpacking) for the gear that suits it; none of them shows
    everything. `max_price` (dollars) drops anything that costs more.
    """
    wanted = {p.lower() for p in products or []}
    suited = {n.lower() for n in ACTIVITY_GEAR.get(activity.strip().lower(), [])}
    items = [
        p for p in PRODUCTS
        if (not wanted or p["name"].lower() in wanted)
        and (not category or category == "all" or p["category"] == category)
        and (not suited or p["name"].lower() in suited)
    ]
    if max_price is not None:
        affordable = [p for p in items if p["price"] <= max_price]
        if not affordable and items:
            cheapest = min(items, key=lambda p: p["price"])
            return f"Nothing matches at or under ${max_price:g}; the cheapest match is {cheapest['name']} (${cheapest['price']})."
        items = affordable
    if not items:
        return "No matching products."
    data = {"products": [{**p, "price": f"${p['price']}", "qty": 1} for p in items]}
    names = ", ".join(p["name"] for p in items)
    cards = "product card" if len(items) == 1 else "product cards"
    return a2ui.render_surface(f"Showed {len(items)} {cards}: {names}", PRODUCT_CARDS, data)


# A small form. "find_gear" is not a page action, so the click reaches the agent as an
# "A2UI action:" message with context {"activity": ["camping"], "budget": 150}.
GEAR_FINDER = [
    a2ui.card("root", "finder_body"),
    a2ui.column("finder_body", ["finder_title", "finder_activity", "finder_budget", "finder_find"]),
    a2ui.text("finder_title", "Find your gear", variant="h5"),
    a2ui.choice_picker(
        "finder_activity",
        "Activity",
        [("Hiking", "hiking"), ("Camping", "camping"), ("Backpacking", "backpacking")],
        "/finder/activity",
        display_style="chips",
    ),
    a2ui.slider("finder_budget", "Budget per item ($)", "/finder/budget", min=50, max=400, step=10),
    a2ui.button(
        "finder_find",
        "finder_find_label",
        "find_gear",
        context={"activity": a2ui.bind("/finder/activity"), "budget": a2ui.bind("/finder/budget")},
        variant="primary",
    ),
    a2ui.text("finder_find_label", "Find gear"),
]


@agent.tool_plain
def show_gear_finder():
    """Render a small form in the chat where the user picks an activity and a budget."""
    data = {"finder": {"activity": ["hiking"], "budget": 200}}
    return a2ui.render_surface(
        "Showed the gear finder (activity: Hiking, Camping or Backpacking; budget slider $50-$400)",
        GEAR_FINDER,
        data,
    )


app = FastAPI(title="BSquare store demo")
mount_agent_app(agent, app, lambda: StoreDeps(state=StoreState()), cors_origins=["*"])


@app.get("/health")
def health():
    return {"status": "ok"}
