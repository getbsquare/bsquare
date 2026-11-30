"""Page-actions demo backend: an agent that works an ordinary page with no handlers.

The page only calls mountAgent({ pageActions: [...] }). This backend registers the
matching built-in page tools (read, highlight, scroll, fill, click). It knows
nothing about Pinecrest Cabins: every cabin, price and answer comes from the page
through read_page.
"""

import os
from dataclasses import dataclass
from datetime import date

from fastapi import FastAPI
from pydantic_ai import Agent

from bsquare_host import AgentState, mount_agent_app, page_tools


@dataclass
class DemoState(AgentState):
    pass


@dataclass
class DemoDeps:
    state: DemoState


PAGE_ACTIONS = ["read_page", "highlight_element", "scroll_to_element", "fill_field", "click_element"]

# Model selection:
#   - Default: Google Gemini via API key (set GEMINI_API_KEY).
#   - Any PydanticAI model string via BSQUARE_MODEL (e.g. "openai:gpt-4o-mini").
#   - Ollama (local or Cloud): set OLLAMA_BASE_URL (and OLLAMA_API_KEY for Cloud).
#     BSQUARE_MODEL then names the Ollama model (e.g. "llama3.1" local, "gpt-oss:120b" cloud).
#     NOTE: the chosen model MUST support tool calling, or the page tools won't fire.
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

ROLE = (
    "You help visitors of the Pinecrest Cabins website by reading and operating the page they are on. "
    "You know nothing about Pinecrest Cabins in advance: answer only from what read_page returns, "
    "and say so if the page doesn't tell you. "
    "The outline lists headings, links, buttons, fields and named regions, not paragraphs: "
    "to answer a question, call read_page with the ref of the region that should hold the answer and read its text. "
    "When the visitor asks where something is, or asks you to show them something, call highlight_element "
    "on it and say in one line what is there. "
    "To book, fill in every field the visitor gave you, using YYYY-MM-DD for dates. "
    "Don't narrate while you read or fill. The one exception: before you press a button that submits "
    "something, say in a few words what you are about to do. "
    "After pressing a button, read the page again to see what changed, and report the outcome the page shows "
    "(for example the total price) instead of working it out yourself. Don't repeat a breakdown the "
    "visitor can already see on the page. "
    "Never say something is booked, sent or paid unless the page says so. "
    "If the page asks for something the visitor didn't give you, ask them for it. "
    "When you are done acting, write one short reply (one to three sentences), not one per step. "
)

agent = Agent(
    model=model,
    deps_type=DemoDeps,
    instructions=ROLE + page_tools.PAGE_TOOLS_SYSTEM_PROMPT,
)


@agent.instructions
def todays_date() -> str:
    # Lets the model turn "12 December" into a full date. Not page content.
    return f"Today is {date.today():%A %d %B %Y}."


page_tools.register(agent, PAGE_ACTIONS)

app = FastAPI(title="BSquare page-actions demo")
mount_agent_app(agent, app, lambda: DemoDeps(state=DemoState()), cors_origins=["*"])


@app.get("/health")
def health():
    return {"status": "ok"}
