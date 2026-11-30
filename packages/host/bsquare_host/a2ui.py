"""A2UI (v0.9.x) helpers: let a backend tool render UI inside the BSquare widget.

A tool builds a flat list of A2UI components plus a data model and returns
``render_surface(...)``. The model only sees the short ``summary``; the widget
receives the A2UI messages as an AG-UI ``CUSTOM`` event named ``"a2ui"`` and
renders them as an interactive surface in the chat.

When a user clicks a Button with an ``event`` action, the widget sends the
agent a user message starting with ``A2UI action:`` followed by JSON
(``{"version", "action": {name, surfaceId, sourceComponentId, timestamp,
context}}``). If the action name matches a registered host action, the widget
runs it on the page immediately and the message (with a ``performed`` result)
reaches the agent with the user's next turn instead. Add :data:`A2UI_SYSTEM_PROMPT` to your agent's instructions so
it knows to act on those, or parse them with :func:`parse_action`.

Spec: https://a2ui.org/specification/v0.9.1-a2ui/
"""

from __future__ import annotations

import json
import uuid
from typing import Any, Iterable, Mapping, Optional, Sequence

A2UI_VERSION = "v0.9.1"
BASIC_CATALOG_ID = "https://a2ui.org/specification/v0_9_1/catalogs/basic/catalog.json"
A2UI_EVENT_NAME = "a2ui"
A2UI_ACTION_PREFIX = "A2UI action:"

A2UI_SYSTEM_PROMPT = (
    f"Some tools render interactive UI (cards, buttons) in the chat. A user message that "
    f"starts with '{A2UI_ACTION_PREFIX}' is a click on that UI, not typed text: its JSON "
    f"'action.name' says what the user wants and 'action.context' holds the arguments. "
    f"Carry it out with the matching tool, then confirm in one short line. If the JSON has "
    f"'performed', the page already did it (its result is included): never repeat that action, "
    f"just take it into account."
)

Component = dict
Dynamic = Any  # literal, bind(path) or fmt(template)


# ---- dynamic values ---------------------------------------------------------


def bind(path: str) -> dict:
    """Data binding. Absolute (``/a/b``) or, inside a template, relative (``name``)."""
    return {"path": path}


def fmt(template: str) -> dict:
    """``formatString`` call, e.g. ``fmt("${category} · ${price}")``."""
    return {"call": "formatString", "args": {"value": template}}


def template(path: str, component_id: str) -> dict:
    """ChildList template: render ``component_id`` once per item of the array at ``path``."""
    return {"path": path, "componentId": component_id}


def _c(id: str, component: str, **props: Any) -> Component:
    return {"id": id, "component": component, **{k: v for k, v in props.items() if v is not None}}


# ---- basic catalog components -----------------------------------------------


def text(id: str, value: Dynamic, *, variant: Optional[str] = None, weight: Optional[float] = None) -> Component:
    """Text. ``variant``: h1–h5, caption, body."""
    return _c(id, "Text", text=value, variant=variant, weight=weight)


def image(
    id: str,
    url: Dynamic,
    *,
    description: Optional[Dynamic] = None,
    fit: Optional[str] = None,
    variant: Optional[str] = None,
) -> Component:
    return _c(id, "Image", url=url, description=description, fit=fit, variant=variant)


def row(id: str, children: Sequence[str] | dict, *, justify: Optional[str] = None, align: Optional[str] = None) -> Component:
    return _c(id, "Row", children=list(children) if not isinstance(children, dict) else children, justify=justify, align=align)


def column(id: str, children: Sequence[str] | dict, *, justify: Optional[str] = None, align: Optional[str] = None) -> Component:
    return _c(id, "Column", children=list(children) if not isinstance(children, dict) else children, justify=justify, align=align)


def list_(id: str, children: Sequence[str] | dict, *, direction: Optional[str] = None) -> Component:
    return _c(id, "List", children=list(children) if not isinstance(children, dict) else children, direction=direction)


def card(id: str, child: str) -> Component:
    return _c(id, "Card", child=child)


def divider(id: str, *, axis: Optional[str] = None) -> Component:
    return _c(id, "Divider", axis=axis)


def button(
    id: str,
    child: str,
    action: str,
    *,
    context: Optional[Mapping[str, Dynamic]] = None,
    variant: Optional[str] = None,
) -> Component:
    """Button firing a server ``event`` action. ``variant``: default, primary, borderless."""
    event: dict = {"name": action}
    if context:
        event["context"] = dict(context)
    return _c(id, "Button", child=child, action={"event": event}, variant=variant)


def text_field(id: str, label: Dynamic, value_path: str, *, variant: Optional[str] = None) -> Component:
    """Two-way bound input. ``variant``: shortText, longText, number, obscured."""
    return _c(id, "TextField", label=label, value=bind(value_path), variant=variant)


def checkbox(id: str, label: Dynamic, value_path: str) -> Component:
    return _c(id, "CheckBox", label=label, value=bind(value_path))


def chart(id: str, spec: Mapping[str, Any] | dict) -> Component:
    """BSquare extension: inline bar/line chart (see the widget's CHART_SPEC.md)."""
    return _c(id, "Chart", spec=dict(spec))


# ---- messages ---------------------------------------------------------------


def surface_messages(
    surface_id: str,
    components: Iterable[Component],
    data: Any = None,
    *,
    catalog_id: str = BASIC_CATALOG_ID,
    send_data_model: bool = False,
) -> list[dict]:
    """The createSurface → updateComponents → updateDataModel sequence for a new surface."""
    comps = list(components)
    ids = [c.get("id") for c in comps]
    if len(set(ids)) != len(ids):
        raise ValueError("A2UI component ids must be unique within a surface")
    if "root" not in ids:
        raise ValueError("A2UI surface needs a component with id 'root'")
    create: dict = {"surfaceId": surface_id, "catalogId": catalog_id}
    if send_data_model:
        create["sendDataModel"] = True
    msgs = [
        {"version": A2UI_VERSION, "createSurface": create},
        {"version": A2UI_VERSION, "updateComponents": {"surfaceId": surface_id, "components": comps}},
    ]
    if data is not None:
        msgs.append({"version": A2UI_VERSION, "updateDataModel": {"surfaceId": surface_id, "path": "/", "value": data}})
    return msgs


def a2ui_event(messages: Sequence[dict]):
    """Wrap A2UI messages in the AG-UI CUSTOM event the widget listens for."""
    from ag_ui.core import CustomEvent, EventType

    return CustomEvent(type=EventType.CUSTOM, name=A2UI_EVENT_NAME, value=list(messages))


def render_surface(
    summary: str,
    components: Iterable[Component],
    data: Any = None,
    *,
    surface_id: Optional[str] = None,
    catalog_id: str = BASIC_CATALOG_ID,
    send_data_model: bool = False,
):
    """Tool return value that renders a surface in the widget.

    ``summary`` is what the model sees as the tool result; keep it short and
    factual (e.g. "Showed 3 product cards: …"). Returns a PydanticAI
    ``ToolReturn`` whose metadata carries the A2UI CUSTOM event.
    """
    from pydantic_ai import ToolReturn

    sid = surface_id or f"surface-{uuid.uuid4().hex[:12]}"
    msgs = surface_messages(sid, components, data, catalog_id=catalog_id, send_data_model=send_data_model)
    return ToolReturn(return_value=summary, metadata=[a2ui_event(msgs)])


def parse_action(message: str) -> Optional[dict]:
    """Return the ``action`` dict from an ``A2UI action:`` user message, else None."""
    if not isinstance(message, str) or not message.startswith(A2UI_ACTION_PREFIX):
        return None
    try:
        payload = json.loads(message[len(A2UI_ACTION_PREFIX):])
    except ValueError:
        return None
    action = payload.get("action") if isinstance(payload, dict) else None
    return action if isinstance(action, dict) and isinstance(action.get("name"), str) else None
