import asyncio
import json
from dataclasses import dataclass
from typing import Any, Dict, Optional

import pytest

pytest.importorskip("pydantic_ai")

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic_ai import Agent
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from bsquare_host import AgentState, page_tools
from bsquare_host.host_actions import (
    host_action_results,
    pending_host_actions,
    setup_host_action_endpoint,
)
from bsquare_host.page_tools import (
    DEFAULT_PAGE_TOOLS,
    PAGE_TOOL_NAMES,
    PAGE_TOOLS_SYSTEM_PROMPT,
    register,
)


@dataclass
class Deps:
    state: AgentState


class Ctx:
    def __init__(self, tool_call_id: str):
        self.tool_call_id = tool_call_id
        self.deps = Deps(AgentState())


class RecordingAgent:
    """Stands in for an Agent: keeps the functions passed to @agent.tool."""

    def __init__(self):
        self.tools: Dict[str, Any] = {}

    def tool(self, func):
        self.tools[func.__name__] = func
        return func


def _result(success=True, result=None, error=None) -> Dict[str, Any]:
    return {"result": result, "success": success, "error": error, "toolName": "x"}


async def call(name: str, host_result: Optional[Dict[str, Any]], params=None, timeout=1.0, call_id="pt-1"):
    """Run a registered tool against a fake ctx, answering like the browser would."""
    agent = RecordingAgent()
    register(agent, PAGE_TOOL_NAMES, timeout=timeout)
    ctx = Ctx(call_id)
    task = asyncio.create_task(agent.tools[name](ctx, **(params or {"target": "x"})))
    await asyncio.sleep(0.02)
    if host_result is not None:
        host_action_results[call_id] = host_result
        pending_host_actions[call_id].set()
    return await task


def test_constants():
    assert PAGE_TOOL_NAMES == ("read_page", "highlight_element", "scroll_to_element", "fill_field", "click_element")
    assert DEFAULT_PAGE_TOOLS == ("read_page", "highlight_element", "scroll_to_element")
    assert PAGE_TOOLS_SYSTEM_PROMPT.count(".") >= 4
    assert "read_page" in PAGE_TOOLS_SYSTEM_PROMPT


def test_register_returns_names_and_defaults():
    agent = RecordingAgent()
    assert register(agent) == list(DEFAULT_PAGE_TOOLS)
    assert list(agent.tools) == list(DEFAULT_PAGE_TOOLS)
    agent = RecordingAgent()
    assert register(agent, ["click_element", "fill_field"]) == ["click_element", "fill_field"]


def test_register_unknown_name_lists_valid_names():
    with pytest.raises(ValueError) as e:
        register(RecordingAgent(), ["read_page", "nuke"])
    assert "nuke" in str(e.value)
    for name in PAGE_TOOL_NAMES:
        assert name in str(e.value)


def test_model_sees_names_and_parameters_but_not_host_result():
    seen = {}

    def plan(messages, info: AgentInfo):
        for t in info.function_tools:
            seen[t.name] = t
        return ModelResponse(parts=[TextPart("ok")])

    agent = Agent(FunctionModel(plan), deps_type=Deps)
    register(agent, PAGE_TOOL_NAMES)
    agent.run_sync("hi", deps=Deps(AgentState()))

    assert set(seen) == set(PAGE_TOOL_NAMES)
    for name, tool in seen.items():
        props = tool.parameters_json_schema["properties"]
        assert "host_result" not in props
        assert "ctx" not in props
        assert tool.description, name
    assert set(seen["read_page"].parameters_json_schema["properties"]) == {"target"}
    assert "target" not in seen["read_page"].parameters_json_schema.get("required", [])
    assert seen["highlight_element"].parameters_json_schema["required"] == ["target"]
    assert seen["scroll_to_element"].parameters_json_schema["required"] == ["target"]
    assert seen["click_element"].parameters_json_schema["required"] == ["target"]
    assert set(seen["fill_field"].parameters_json_schema["required"]) == {"target", "value"}
    assert "read_page" in seen["highlight_element"].description or "ref" in seen["highlight_element"].description


async def test_read_page_outline_success():
    out = await call(
        "read_page",
        _result(result={"url": "http://x/y", "title": "Cabins", "outline": '[e1] button "Go"', "truncated": False}),
        params={},
    )
    assert out.startswith("Page: Cabins (http://x/y)")
    assert '[e1] button "Go"' in out
    assert "cut off" not in out


async def test_read_page_truncated_says_so():
    out = await call(
        "read_page",
        _result(result={"url": "u", "title": "T", "outline": "[e1] link \"a\"", "truncated": True}),
        params={},
    )
    assert "cut off" in out


async def test_read_page_with_target_returns_element_text():
    out = await call(
        "read_page", _result(result={"target": "Terms", "text": "Pets allowed"}), params={"target": "Terms"}
    )
    assert "Pets allowed" in out
    assert "Terms" in out


@pytest.mark.parametrize(
    "name,result,expected",
    [
        ("highlight_element", {"highlighted": "Pay"}, 'Highlighted "Pay".'),
        ("scroll_to_element", {"scrolled_to": "Pricing"}, 'Scrolled to "Pricing".'),
        ("click_element", {"clicked": "Search"}, 'Clicked "Search".'),
    ],
)
async def test_confirmations(name, result, expected):
    assert await call(name, _result(result=result)) == expected


async def test_fill_field_confirmation():
    out = await call(
        "fill_field", _result(result={"filled": "Email", "value": "a@b.c"}), params={"target": "Email", "value": "a@b.c"}
    )
    assert out == 'Filled "Email" with "a@b.c".'


async def test_failure_reports_the_page_error():
    out = await call("click_element", _result(success=False, error='No element matches "Zzz". Call read_page.'))
    assert out == 'Failed: No element matches "Zzz". Call read_page.'


async def test_failure_without_message_is_generic():
    out = await call("click_element", _result(success=False, error=None))
    assert out.startswith("Failed: ")
    assert len(out) > len("Failed: ")


async def test_handler_returning_success_false_is_a_failure():
    out = await call("click_element", _result(result={"success": False, "error": "nope"}))
    assert out == "Failed: nope"


async def test_timeout_message():
    out = await call("read_page", None, params={}, timeout=0.1, call_id="pt-timeout")
    assert out == "The page did not respond. Page actions may not be enabled on this page."


async def test_missing_result_is_a_failure():
    out = await call("click_element", {"result": None, "success": True})  # nothing usable came back
    assert out.startswith("Failed: ")


async def test_tool_publishes_pending_action_with_params():
    agent = RecordingAgent()
    register(agent, ["fill_field"], timeout=0.2)
    ctx = Ctx("pt-params")
    await agent.tools["fill_field"](ctx, target="Email", value="a@b.c")
    pending = ctx.deps.state.pending_host_action
    assert pending["action"] == "fill_field"
    assert pending["params"] == {"target": "Email", "value": "a@b.c"}


def test_end_to_end_with_a_real_agent_and_the_result_endpoint():
    app = FastAPI()
    setup_host_action_endpoint(app)
    client = TestClient(app)

    def plan(messages, info: AgentInfo):
        returns = [p for m in messages for p in getattr(m, "parts", []) if p.part_kind == "tool-return"]
        if not returns:
            return ModelResponse(parts=[ToolCallPart("click_element", {"target": "Search"}, tool_call_id="e2e-1")])
        return ModelResponse(parts=[TextPart(str(returns[-1].content))])

    agent = Agent(FunctionModel(plan), deps_type=Deps)
    register(agent, ["click_element"], timeout=2.0)
    # The browser's answer arrives before the tool starts waiting (see the race fix).
    client.post(
        "/host-action-result",
        json={"toolCallId": "e2e-1", "toolName": "click_element", "result": {"clicked": "Search"}, "success": True},
    )
    result = agent.run_sync("go", deps=Deps(AgentState()))
    assert result.output == 'Clicked "Search".'


# --- fix round 1 ------------------------------------------------------------------


def test_default_timeout_is_ten_seconds(monkeypatch):
    """R9: a batch of page actions runs one after another in the browser, with a cursor glide
    each, while all their timeouts start together; 10 s leaves room for that."""
    from bsquare_host import page_tools as pt

    seen = []
    real = pt.host_action_proxy

    def spy(*args, **kwargs):
        seen.append(kwargs.get("timeout"))
        return real(*args, **kwargs)

    monkeypatch.setattr(pt, "host_action_proxy", spy)
    pt.register(RecordingAgent())
    assert seen == [10.0, 10.0, 10.0]
    seen.clear()
    pt.register(RecordingAgent(), ["click_element"], timeout=3.0)
    assert seen == [3.0]


async def test_read_page_truncation_hint_does_not_suggest_scrolling():
    """R11: the outline is in document order whatever the scroll position."""
    out = await call(
        "read_page",
        _result(result={"url": "u", "title": "T", "outline": '[e1] link "a"\n[e2] link "b"', "truncated": True}),
        params={},
    )
    assert out.endswith("The list was cut off after 2 items. Call read_page with a target to read one section.")
    assert "scroll" not in out.lower()


def test_nothing_tells_the_model_to_pass_a_selector():
    """R1: targets are refs, data-bsquare names or labels, never CSS selectors."""
    agent = RecordingAgent()
    register(agent, PAGE_TOOL_NAMES)
    texts = [PAGE_TOOLS_SYSTEM_PROMPT] + [(fn.__doc__ or "") for fn in agent.tools.values()]
    for text in texts:
        assert "selector" not in text.lower()
        assert "css" not in text.lower()
