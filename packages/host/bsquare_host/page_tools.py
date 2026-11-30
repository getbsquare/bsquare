"""
Ready-made page tools for a PydanticAI agent.

These match the built-in page actions of the widget (``pageActions`` in the
browser). Register the same list on both sides::

    from bsquare_host import page_tools

    page_tools.register(agent)                       # read, highlight, scroll
    page_tools.register(agent, ["read_page", "click_element"])

    agent = Agent(model, system_prompt=page_tools.PAGE_TOOLS_SYSTEM_PROMPT)
"""

import inspect
from typing import Any, Dict, List, Optional, Sequence

from .host_actions import host_action_proxy

PAGE_TOOL_NAMES = ("read_page", "highlight_element", "scroll_to_element", "fill_field", "click_element")
DEFAULT_PAGE_TOOLS = ("read_page", "highlight_element", "scroll_to_element")

PAGE_TOOLS_SYSTEM_PROMPT = (
    "You can see and act on the web page the user is looking at. "
    "Call read_page first to see what is on the page. "
    "Use the refs it returns (like e12) to point at elements, and never invent a ref. "
    "After you act, say what you did in one short line. "
    "If an action fails, tell the user instead of retrying blindly."
)

TIMEOUT_MESSAGE = "The page did not respond. Page actions may not be enabled on this page."


def _failure(host_result: Optional[Dict[str, Any]]) -> Optional[str]:
    """Return a ``Failed: ...`` line when the result is missing, or reports a failure."""
    if not host_result:
        return "Failed: no result came back from the page."
    if not host_result.get("success"):
        return f"Failed: {host_result.get('error') or 'the page action failed.'}"
    result = host_result.get("result")
    if not isinstance(result, dict):
        return "Failed: the page returned no result."
    if result.get("success") is False:
        return f"Failed: {result.get('error') or 'the page action failed.'}"
    return None


def _settle(host_result: Optional[Dict[str, Any]]) -> Optional[str]:
    """Return the final text for a timeout or a failure, or None when the action worked."""
    if host_result and host_result.get("timeout"):
        return TIMEOUT_MESSAGE
    return _failure(host_result)


def _format_read_page(result: Dict[str, Any]) -> str:
    if "outline" not in result:
        label = result.get("target", "the element")
        return f'Text of "{label}": {result.get("text", "")}'
    lines = [f"Page: {result.get('title', '')} ({result.get('url', '')})"]
    if result.get("outline"):
        lines.append(result["outline"])
    else:
        lines.append("(nothing readable on the page)")
    if result.get("truncated"):
        # The outline is in document order whatever the scroll position, so scrolling won't help.
        listed = len((result.get("outline") or "").splitlines())
        lines.append(f"The list was cut off after {listed} items. Call read_page with a target to read one section.")
    return "\n".join(lines)


def register(agent: Any, actions: Optional[Sequence[str]] = None, *, timeout: float = 10.0) -> List[str]:
    """Add page tools to a PydanticAI agent and return the names registered.

    ``actions`` defaults to ``DEFAULT_PAGE_TOOLS`` (read, highlight, scroll). Use
    the same list as ``pageActions`` in the browser: the widget refuses actions
    it was not asked to enable.

    ``timeout`` is per call. When the model calls several page tools at once, their
    timeouts all start together, but the browser runs them one after another (each
    with a short cursor glide), so the default leaves room for a batch.
    """
    names = list(DEFAULT_PAGE_TOOLS if actions is None else actions)
    unknown = [n for n in names if n not in PAGE_TOOL_NAMES]
    if unknown:
        raise ValueError(
            f"Unknown page tool {', '.join(repr(n) for n in unknown)}. Valid names: {', '.join(PAGE_TOOL_NAMES)}"
        )

    from pydantic_ai import RunContext  # imported here so the package works without pydantic_ai

    async def read_page(ctx: RunContext[Any], target: str = "", host_result: dict = None) -> str:
        """Read the current web page. With no target, returns an outline of its headings, links, buttons and
        fields; each line starts with a ref like e12. Give target (a ref or an element's visible label) to read
        just that element's text."""
        return _settle(host_result) or _format_read_page(host_result["result"])

    async def highlight_element(ctx: RunContext[Any], target: str = "", host_result: dict = None) -> str:
        """Scroll an element into view and point at it on the page. target is a ref like e12 from read_page, or
        the element's visible label."""
        return _settle(host_result) or f'Highlighted "{host_result["result"].get("highlighted", target)}".'

    async def scroll_to_element(ctx: RunContext[Any], target: str = "", host_result: dict = None) -> str:
        """Scroll an element into view. target is a ref like e12 from read_page, or the element's visible
        label."""
        return _settle(host_result) or f'Scrolled to "{host_result["result"].get("scrolled_to", target)}".'

    async def fill_field(ctx: RunContext[Any], target: str = "", value: str = "", host_result: dict = None) -> str:
        """Fill in a form field on the page. target is a ref like e12 from read_page, or the field's label.
        value is the text to enter; for checkboxes use "true" or "false", for dropdowns an option's value or
        label."""
        if _settle(host_result):
            return _settle(host_result)
        result = host_result["result"]
        return f'Filled "{result.get("filled", target)}" with "{result.get("value", value)}".'

    async def click_element(ctx: RunContext[Any], target: str = "", host_result: dict = None) -> str:
        """Click a button, link or other element on the page. target is a ref like e12 from read_page, or the
        element's visible label."""
        return _settle(host_result) or f'Clicked "{host_result["result"].get("clicked", target)}".'

    tools = {
        "read_page": read_page,
        "highlight_element": highlight_element,
        "scroll_to_element": scroll_to_element,
        "fill_field": fill_field,
        "click_element": click_element,
    }

    for name in names:
        wrapped = host_action_proxy(timeout=timeout)(tools[name])
        # The proxy re-calls the function without the model's arguments (the page already has them),
        # so the function carries defaults. The model should still be told what is required.
        if name != "read_page":
            sig = inspect.signature(wrapped)
            wrapped.__signature__ = sig.replace(
                parameters=[
                    p.replace(default=inspect.Parameter.empty) if p.name in ("target", "value") else p
                    for p in sig.parameters.values()
                ]
            )
        agent.tool(wrapped)
    return names
