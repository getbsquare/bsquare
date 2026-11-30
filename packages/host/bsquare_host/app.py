"""One-call wiring for an injectable agent backend."""

from typing import Callable, Optional, Sequence

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from .host_actions import setup_host_action_endpoint


def mount_agent_app(
    agent,
    app: FastAPI,
    deps_factory: Callable[[], object],
    *,
    path: str = "/agent",
    cors_origins: Optional[Sequence[str]] = None,
) -> FastAPI:
    """Wire an AG-UI agent, the host-action endpoint, and (optionally) CORS.

    A PydanticAI agent is served with ``AGUIAdapter.dispatch_request`` as a
    plain ``POST`` route at ``path`` (and ``path/``). That works with
    PydanticAI 1.x and 2.x and any Starlette version, and avoids the
    ``/agent`` -> ``/agent/`` redirect. Other objects exposing
    ``to_ag_ui(deps=...)`` are mounted as before.

    Args:
        agent: a PydanticAI ``Agent``, or an object exposing ``to_ag_ui(deps=...)``.
        app: the FastAPI app to mount onto.
        deps_factory: zero-arg callable returning the agent's deps instance.
            Called once at mount time (not per request).
        path: mount path for the AG-UI app (default ``/agent``).
        cors_origins: if given, a permissive CORS middleware is added for them.
    """
    if cors_origins is not None:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(cors_origins),
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )
    setup_host_action_endpoint(app)

    adapter = _ag_ui_adapter_for(agent)
    if adapter is not None:
        deps = deps_factory()

        async def run_agent(request: Request):
            return await adapter.dispatch_request(request, agent=agent, deps=deps)

        for route in (path, path.rstrip("/") + "/"):
            app.add_api_route(route, run_agent, methods=["POST"], include_in_schema=route == path)
    else:
        app.mount(path, agent.to_ag_ui(deps=deps_factory()))
    return app


def _ag_ui_adapter_for(agent):
    """PydanticAI's AGUIAdapter if ``agent`` is a PydanticAI agent, else None."""
    try:
        from pydantic_ai.agent import AbstractAgent
        from pydantic_ai.ui.ag_ui import AGUIAdapter
    except ImportError:
        return None
    return AGUIAdapter if isinstance(agent, AbstractAgent) else None
