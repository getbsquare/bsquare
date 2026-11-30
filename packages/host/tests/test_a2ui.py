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


def test_container_helpers_match_the_catalog():
    assert a2ui.tabs("t", [("Specs", "specs"), (a2ui.bind("/t2"), "reviews")]) == {
        "id": "t",
        "component": "Tabs",
        "tabs": [{"title": "Specs", "child": "specs"}, {"title": {"path": "/t2"}, "child": "reviews"}],
    }
    assert a2ui.modal("m", "open", "body") == {"id": "m", "component": "Modal", "trigger": "open", "content": "body"}
    assert a2ui.list_("l", ["a", "b"], direction="horizontal", align="center") == {
        "id": "l",
        "component": "List",
        "children": ["a", "b"],
        "direction": "horizontal",
        "align": "center",
    }
    assert a2ui.list_("l", a2ui.template("/p", "card")) == {
        "id": "l",
        "component": "List",
        "children": {"path": "/p", "componentId": "card"},
    }


def test_input_helpers_match_the_catalog():
    assert a2ui.choice_picker("c", "Size", [("Small", "s"), ("Large", "l")], "/size") == {
        "id": "c",
        "component": "ChoicePicker",
        "label": "Size",
        "options": [{"label": "Small", "value": "s"}, {"label": "Large", "value": "l"}],
        "value": {"path": "/size"},
    }
    assert a2ui.choice_picker(
        "c", "Extras", [("Gift wrap", "gift")], "/x", variant="multipleSelection", display_style="chips"
    ) == {
        "id": "c",
        "component": "ChoicePicker",
        "label": "Extras",
        "options": [{"label": "Gift wrap", "value": "gift"}],
        "value": {"path": "/x"},
        "variant": "multipleSelection",
        "displayStyle": "chips",
    }
    assert a2ui.choice_picker("c", None, [("One", 1), ("Two", 2.5)], "/n")["options"] == [
        {"label": "One", "value": "1"},
        {"label": "Two", "value": "2.5"},
    ]
    assert a2ui.slider("s", "Budget", "/budget", max=500) == {
        "id": "s",
        "component": "Slider",
        "label": "Budget",
        "value": {"path": "/budget"},
        "max": 500,
    }
    assert a2ui.slider("s", "Budget", "/budget", max=500, min=50)["min"] == 50
    assert a2ui.slider("s", "Budget", "/budget", max=500, step=25)["step"] == 25
    assert "step" not in a2ui.slider("s", "Budget", "/budget", max=500)
    assert a2ui.date_time_input("d", "Check-in", "/date") == {
        "id": "d",
        "component": "DateTimeInput",
        "label": "Check-in",
        "value": {"path": "/date"},
        "enableDate": True,
    }
    assert a2ui.date_time_input("d", "At", "/at", time=True, min="2026-12-01T09:00", max="2026-12-24T18:00") == {
        "id": "d",
        "component": "DateTimeInput",
        "label": "At",
        "value": {"path": "/at"},
        "enableDate": True,
        "enableTime": True,
        "min": "2026-12-01T09:00",
        "max": "2026-12-24T18:00",
    }
    assert a2ui.date_time_input("d", "Time", "/t", date=False, time=True) == {
        "id": "d",
        "component": "DateTimeInput",
        "label": "Time",
        "value": {"path": "/t"},
        "enableTime": True,
    }


def test_extension_helpers():
    assert a2ui.rating("r", a2ui.bind("rating")) == {"id": "r", "component": "Rating", "value": {"path": "rating"}}
    assert a2ui.rating("r", 4.5, max=10, count=a2ui.bind("reviews")) == {
        "id": "r",
        "component": "Rating",
        "value": 4.5,
        "max": 10,
        "count": {"path": "reviews"},
    }
    assert a2ui.stepper("q", "qty") == {"id": "q", "component": "Stepper", "value": {"path": "qty"}}
    assert a2ui.stepper("q", "qty", label="Quantity", min=0, max=9, step=1) == {
        "id": "q",
        "component": "Stepper",
        "value": {"path": "qty"},
        "label": "Quantity",
        "min": 0,
        "max": 9,
        "step": 1,
    }
