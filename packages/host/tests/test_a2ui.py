import json

import pytest

from bsquare_host import a2ui


def _surface():
    return [
        a2ui.column("root", a2ui.template("/items", "card")),
        a2ui.card("card", "name"),
        a2ui.text("name", a2ui.bind("name"), variant="h4"),
    ]


def test_component_helpers_drop_none_props():
    assert a2ui.text("t", "hi") == {"id": "t", "component": "Text", "text": "hi"}
    b = a2ui.button("b", "lbl", "add_to_cart", context={"product": a2ui.bind("name")}, variant="primary")
    assert b == {
        "id": "b",
        "component": "Button",
        "child": "lbl",
        "variant": "primary",
        "action": {"event": {"name": "add_to_cart", "context": {"product": {"path": "name"}}}},
    }
    assert a2ui.fmt("${a}") == {"call": "formatString", "args": {"value": "${a}"}}


def test_surface_messages_sequence():
    msgs = a2ui.surface_messages("s1", _surface(), {"items": [{"name": "Tent"}]}, send_data_model=True)
    assert [next(k for k in m if k != "version") for m in msgs] == ["createSurface", "updateComponents", "updateDataModel"]
    assert all(m["version"] == a2ui.A2UI_VERSION for m in msgs)
    assert msgs[0]["createSurface"] == {"surfaceId": "s1", "catalogId": a2ui.BASIC_CATALOG_ID, "sendDataModel": True}
    assert msgs[2]["updateDataModel"]["path"] == "/"
    json.dumps(msgs)  # wire-serialisable


def test_surface_messages_without_data_and_validation():
    assert len(a2ui.surface_messages("s", [a2ui.text("root", "x")])) == 2
    with pytest.raises(ValueError, match="root"):
        a2ui.surface_messages("s", [a2ui.text("a", "x")])
    with pytest.raises(ValueError, match="unique"):
        a2ui.surface_messages("s", [a2ui.text("root", "x"), a2ui.text("root", "y")])


def test_parse_action_roundtrip():
    action = {"name": "add_to_cart", "surfaceId": "s", "sourceComponentId": "b", "timestamp": "t", "context": {"product": "Tent"}}
    msg = f"{a2ui.A2UI_ACTION_PREFIX} " + json.dumps({"version": a2ui.A2UI_VERSION, "action": action})
    assert a2ui.parse_action(msg) == action
    assert a2ui.parse_action("hello") is None
    assert a2ui.parse_action(f"{a2ui.A2UI_ACTION_PREFIX} not json") is None


def test_render_surface_returns_tool_return_with_custom_event():
    pytest.importorskip("pydantic_ai")
    pytest.importorskip("ag_ui")
    from ag_ui.core import CustomEvent

    out = a2ui.render_surface("Showed 1 card", _surface(), {"items": []}, surface_id="s9")
    assert out.return_value == "Showed 1 card"
    (event,) = out.metadata
    assert isinstance(event, CustomEvent)
    assert event.name == a2ui.A2UI_EVENT_NAME
    assert event.value[0]["createSurface"]["surfaceId"] == "s9"


def test_render_surface_generates_unique_ids():
    pytest.importorskip("pydantic_ai")
    a = a2ui.render_surface("x", _surface()).metadata[0].value[0]["createSurface"]["surfaceId"]
    b = a2ui.render_surface("x", _surface()).metadata[0].value[0]["createSurface"]["surfaceId"]
    assert a != b
