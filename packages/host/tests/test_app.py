from dataclasses import dataclass
from typing import Any, Dict, Optional

from fastapi import FastAPI
from fastapi.testclient import TestClient

from bsquare_host.app import mount_agent_app


@dataclass
class _State:
    pending_host_action: Optional[Dict[str, Any]] = None
    host_action_result: Optional[Dict[str, Any]] = None


@dataclass
class _Deps:
    state: _State


class _FakeAgent:
    """Stands in for a PydanticAI agent; mirrors the .to_ag_ui() contract."""

    def __init__(self):
        self.deps_passed = None

    def to_ag_ui(self, deps=None):
        self.deps_passed = deps
        sub = FastAPI()

        @sub.get("/")
        def root():
            return {"ok": True}

        return sub


def test_mount_agent_app_wires_endpoints_and_mount():
    app = FastAPI()
    agent = _FakeAgent()
    mount_agent_app(agent, app, lambda: _Deps(_State()), cors_origins=["*"])
    client = TestClient(app)

    # host-action-result endpoint is present
    r = client.post(
        "/host-action-result",
        json={"toolCallId": "x", "toolName": "t", "result": {}, "success": True},
    )
    assert r.status_code == 200

    # agent is mounted at /agent
    r2 = client.get("/agent/")
    assert r2.status_code == 200
    assert r2.json() == {"ok": True}

    # deps factory was invoked and passed through
    assert isinstance(agent.deps_passed, _Deps)


def test_real_pydantic_ai_agent_runs_at_agent_without_redirect():
    """A real PydanticAI agent served by mount_agent_app: no 307 to /agent/,
    a page action resolves, and an A2UI surface is streamed. Runs on whatever
    PydanticAI / Starlette versions are installed (1.x and 2.x)."""
    import json

    import pytest

    pytest.importorskip("pydantic_ai")
    pytest.importorskip("ag_ui")
    from pydantic_ai import Agent, RunContext
    from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart
    from pydantic_ai.models.function import AgentInfo, DeltaToolCall, FunctionModel

    from bsquare_host import AgentState, a2ui, host_action_proxy

    @dataclass
    class Deps:
        state: AgentState

    def plan(messages, info: AgentInfo):
        return ModelResponse(parts=[TextPart("done")])

    async def stream(messages, info: AgentInfo):
        returns = sum(1 for m in messages for p in getattr(m, "parts", []) if p.part_kind == "tool-return")
        if returns == 0:
            yield {0: DeltaToolCall(name="add_to_cart", json_args='{"product": "Tent"}', tool_call_id="call-cart")}
        elif returns == 1:
            yield {0: DeltaToolCall(name="show_products", json_args="{}", tool_call_id="call-cards")}
        else:
            yield "done"

    agent = Agent(FunctionModel(plan, stream_function=stream), deps_type=Deps)

    @agent.tool
    @host_action_proxy(timeout=2.0, auto_format=True)
    async def add_to_cart(ctx: RunContext[Deps], product: str) -> str:
        """Add to cart."""

    @agent.tool_plain
    def show_products():
        """Cards."""
        return a2ui.render_surface("Showed 1 card", [a2ui.text("root", "Tent")])

    app = FastAPI()
    mount_agent_app(agent, app, lambda: Deps(state=AgentState()), cors_origins=["*"])
    client = TestClient(app)

    # The browser's result arrives before the tool starts waiting (see the race fix).
    client.post("/host-action-result", json={
        "toolCallId": "call-cart", "toolName": "add_to_cart",
        "result": {"success": True, "cart_count": 1}, "success": True,
    })
    body = {"threadId": "t", "runId": "r", "messages": [{"id": "u1", "role": "user", "content": "go"}],
            "tools": [], "context": [], "state": {}, "forwardedProps": {}}
    r = client.post("/agent", json=body, headers={"Accept": "text/event-stream"}, follow_redirects=False)
    assert r.status_code == 200, r.text[:300]

    events = [json.loads(line[6:]) for line in r.text.splitlines() if line.startswith("data: ")]
    types = [e["type"] for e in events]
    assert "RUN_ERROR" not in types, [e for e in events if e["type"] == "RUN_ERROR"]
    results = [e["content"] for e in events if e["type"] == "TOOL_CALL_RESULT"]
    assert any("completed successfully" in c for c in results), results
    assert any(e["type"] == "CUSTOM" and e["name"] == "a2ui" for e in events)
    assert types[-1] == "RUN_FINISHED"
