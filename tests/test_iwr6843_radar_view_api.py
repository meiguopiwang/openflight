"""The server side of the kiosk's Radar panel: wiring, socket events and the API."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

import openflight.server as server_module
from openflight.iwr6843.radar_view import RadarViews


@pytest.fixture(autouse=True)
def _no_radar_views(monkeypatch):
    monkeypatch.setattr(server_module, "radar_views", None)


@pytest.fixture
def emitted(monkeypatch):
    events: list[tuple[str, dict]] = []
    monkeypatch.setattr(
        server_module.socketio, "emit", lambda name, data=None, **_: events.append((name, data))
    )
    return events


class FakeCaptureMonitor:
    def __init__(self):
        self.trigger_observers = []
        self.capture_observers = []
        self.tee_range_m = 1.827
        self.board_calibration = SimpleNamespace(
            pitch_deg=9.4, radar_height_m=0.12, tee_ball_height_m=0.036
        )
        self.self_trigger = SimpleNamespace(snr=2.75)
        self.ball_snr = 2.5
        self.readback = True  # --debug: the ring is read back, so there is a picture

    def add_trigger_observer(self, observer):
        self.trigger_observers.append(observer)

    def add_capture_observer(self, observer):
        self.capture_observers.append(observer)


def test_get_is_404_without_the_iwr():
    response = server_module.app.test_client().get("/api/iwr6843/radar-views")

    assert response.status_code == 404
    assert response.get_json() == {"enabled": False, "views": []}


def test_get_lists_the_kept_views_oldest_first(monkeypatch):
    book = RadarViews(analyse=lambda raw: {}, publish=lambda view: None, background=False)
    book.trigger(100.0)
    book.trigger(130.0)
    monkeypatch.setattr(server_module, "radar_views", book)

    response = server_module.app.test_client().get("/api/iwr6843/radar-views")

    assert response.status_code == 200
    body = response.get_json()
    assert body["enabled"] is True
    assert [view["trigger_time"] for view in body["views"]] == [100.0, 130.0]


def test_starting_the_views_listens_to_the_board_and_emits_each_change(monkeypatch, emitted):
    monitor = FakeCaptureMonitor()
    started = server_module._start_radar_views(monitor, background=False)  # pylint: disable=protected-access
    monkeypatch.setattr(server_module, "radar_views", started)

    assert monitor.trigger_observers == [started.trigger]
    assert monitor.capture_observers == [started.capture_finished]
    monitor.trigger_observers[0](100.0)
    assert emitted[-1][0] == "radar_view"
    assert emitted[-1][1]["status"] == "recording"


def test_the_picture_uses_the_monitors_setup_at_analysis_time(monkeypatch, emitted):
    monitor = FakeCaptureMonitor()
    seen = []

    def fake_analyze(raw, setup):
        seen.append(setup)
        return {"raw": raw.decode()}

    monkeypatch.setattr("openflight.iwr6843.radar_view.analyze_capture", fake_analyze)
    book = server_module._start_radar_views(monitor, background=False)  # pylint: disable=protected-access
    monitor.ball_snr = 3.25  # a menu change after start
    capture = SimpleNamespace(
        trigger_timestamp=100.0,
        raw=b"abc",
        error=None,
        valid=True,
        vetoed=False,
        onboard_only=False,
        onboard_result=None,
        outward=None,
    )

    monitor.capture_observers[0](capture)

    assert seen[0].ball_snr == 3.25
    assert book.views()[0]["picture"] == {"raw": "abc"}
    assert emitted[-1][1]["status"] == "ready"


def test_the_views_start_only_when_the_ring_is_read_back(emitted):
    monitor = FakeCaptureMonitor()
    monitor.readback = False  # no --debug: no recording, so no picture to show

    assert server_module._radar_views_for(monitor) is None  # pylint: disable=protected-access
    assert monitor.trigger_observers == [] and monitor.capture_observers == []


def test_the_views_start_with_the_readback(emitted):
    monitor = FakeCaptureMonitor()

    book = server_module._radar_views_for(monitor)  # pylint: disable=protected-access

    try:
        assert isinstance(book, RadarViews)
        assert monitor.capture_observers == [book.capture_finished]
    finally:
        book.stop()


def test_trigger_diagnostics_go_to_the_ui_and_label_the_radar_view(monkeypatch, emitted):
    book = RadarViews(
        analyse=lambda raw: {}, publish=lambda view: None, background=False, clock=lambda: 100.5
    )
    book.trigger(100.0)
    monkeypatch.setattr(server_module, "radar_views", book)
    diagnostic = {"accepted": False, "reason": "no ball speed"}

    server_module._on_trigger_diagnostic(diagnostic)  # pylint: disable=protected-access

    assert ("trigger_diagnostic", diagnostic) in emitted
    assert book.views()[0]["outcome"]["reason"] == "no ball speed"


def test_trigger_diagnostics_without_radar_views_still_reach_the_ui(emitted):
    server_module._on_trigger_diagnostic({"accepted": True})  # pylint: disable=protected-access

    assert emitted == [("trigger_diagnostic", {"accepted": True})]
