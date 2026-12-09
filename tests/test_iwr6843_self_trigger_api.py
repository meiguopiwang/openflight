"""The kiosk menu's self-trigger sensitivity: startup source and the REST API."""

from __future__ import annotations

import argparse
import inspect
import json
import sys
from types import SimpleNamespace

import pytest

import openflight.server as server_module
from openflight.iwr6843.monitor import SelfTriggerConfig
from openflight.iwr6843.trigger_settings import load_trigger_snr, save_trigger_snr

URL = "/api/iwr6843/self-trigger"


class FakeMonitor:
    """The capture monitor's self-trigger surface: what it runs and the live change."""

    def __init__(self, snr: float = 1.0, error: Exception | None = None):
        self.self_trigger = SelfTriggerConfig(tee_bin=35, snr=snr)
        self.error = error
        self.calls: list[float] = []

    def set_self_trigger_snr(self, snr: float) -> SelfTriggerConfig:
        self.calls.append(snr)
        if self.error is not None:
            raise self.error
        self.self_trigger = SelfTriggerConfig(tee_bin=self.self_trigger.tee_bin, snr=snr)
        return self.self_trigger


class FakeSessionLog:
    def __init__(self):
        self.changes: list[tuple[dict, str]] = []

    def log_config_change(self, config: dict, source: str = "user"):
        self.changes.append((config, source))


@pytest.fixture
def running(monkeypatch):
    """A running self-trigger at snr 1, its source 'default', and a session log."""
    monitor = FakeMonitor()
    session_log = FakeSessionLog()
    monkeypatch.setattr(server_module, "iwr6843_runtime", SimpleNamespace(capture_monitor=monitor))
    monkeypatch.setattr(server_module, "get_session_logger", lambda: session_log)
    return SimpleNamespace(monitor=monitor, session_log=session_log)


def _client():
    return server_module.app.test_client()


def _post(body):
    return _client().post(URL, data=json.dumps(body), content_type="application/json")


# ---------------------------------------------------------------- GET


def test_get_is_404_without_the_iwr(monkeypatch):
    monkeypatch.setattr(server_module, "iwr6843_runtime", None)

    response = _client().get(URL)

    assert response.status_code == 404
    assert response.get_json() == {"enabled": False}


def test_get_is_404_when_the_self_trigger_is_off(monkeypatch):
    monitor = SimpleNamespace(self_trigger=None)
    monkeypatch.setattr(server_module, "iwr6843_runtime", SimpleNamespace(capture_monitor=monitor))

    assert _client().get(URL).status_code == 404


def test_get_reports_the_snr_in_force_and_the_grid(running):
    response = _client().get(URL)

    assert response.status_code == 200
    assert response.get_json() == {
        "enabled": True,
        "snr": 1.0,
        "min": 1.0,
        "max": 6.0,
        "step": 0.25,
        "default": 1.0,
        "source": "default",
        "can_adjust": True,
    }


def test_get_says_a_command_line_snr_cannot_be_adjusted(running, monkeypatch):
    monkeypatch.setattr(server_module, "self_trigger_snr_source", "command_line")

    body = _client().get(URL).get_json()

    assert body["source"] == "command_line"
    assert body["can_adjust"] is False


# ---------------------------------------------------------------- POST


def test_post_applies_saves_and_logs_the_change(running):
    response = _post({"snr": 2.5})

    assert response.status_code == 200
    body = response.get_json()
    assert body["snr"] == 2.5
    assert body["source"] == "saved"
    assert body["applied"] is True and body["saved"] is True
    assert running.monitor.calls == [2.5]
    assert load_trigger_snr(server_module.SELF_TRIGGER_SETTINGS_PATH) == 2.5
    assert running.session_log.changes == [({"iwr6843_self_trigger_snr": 2.5}, "menu")]
    assert server_module.self_trigger_snr_source == "saved"


def test_post_accepts_an_int(running):
    assert _post({"snr": 3}).get_json()["snr"] == 3.0


def test_post_without_a_session_log_still_applies(running, monkeypatch):
    monkeypatch.setattr(server_module, "get_session_logger", lambda: None)

    assert _post({"snr": 2.0}).status_code == 200
    assert running.monitor.calls == [2.0]


def test_post_is_404_when_the_self_trigger_is_off(monkeypatch):
    monkeypatch.setattr(server_module, "iwr6843_runtime", None)

    assert _post({"snr": 2.5}).status_code == 404


def test_post_is_refused_when_the_flag_set_the_snr(running, monkeypatch):
    monkeypatch.setattr(server_module, "self_trigger_snr_source", "command_line")

    response = _post({"snr": 2.5})

    assert response.status_code == 409
    assert response.get_json()["error"] == "locked_by_flags"
    assert "--iwr6843-self-trigger-snr" in response.get_json()["message"]
    assert running.monitor.calls == []
    assert not server_module.SELF_TRIGGER_SETTINGS_PATH.exists()


@pytest.mark.parametrize(
    "body",
    [
        None,
        [],
        "2.5",
        {},
        {"value": 2.5},
        {"snr": None},
        {"snr": True},
        {"snr": "2.5"},
        {"snr": 0.75},
        {"snr": 6.25},
        {"snr": 2.6},
    ],
)
def test_post_refuses_a_bad_body_without_touching_the_board(running, body):
    response = _post(body)

    assert response.status_code == 400
    assert response.get_json()["error"] == "bad_request"
    assert running.monitor.calls == []
    assert not server_module.SELF_TRIGGER_SETTINGS_PATH.exists()


def test_post_refuses_a_non_json_body(running):
    response = _client().post(URL, data="snr=2.5", content_type="text/plain")

    assert response.status_code == 400
    assert running.monitor.calls == []


def test_a_busy_radar_is_503_and_nothing_is_saved(running):
    running.monitor.error = TimeoutError(
        "the radar was busy for 20s; the sensitivity was not changed"
    )

    response = _post({"snr": 2.5})

    assert response.status_code == 503
    assert response.get_json()["error"] == "busy"
    assert "Try again" in response.get_json()["message"]
    assert not server_module.SELF_TRIGGER_SETTINGS_PATH.exists()
    assert server_module.self_trigger_snr_source == "default"
    assert running.session_log.changes == []


def test_a_refusing_board_is_502_and_nothing_is_saved(running):
    running.monitor.error = RuntimeError("IWR6843 refused the new sensitivity: Error")

    response = _post({"snr": 2.5})

    assert response.status_code == 502
    assert response.get_json() == {
        "error": "refused",
        "message": "IWR6843 refused the new sensitivity: Error",
    }
    assert not server_module.SELF_TRIGGER_SETTINGS_PATH.exists()


def test_a_failed_save_after_the_board_took_it_says_so(running, monkeypatch):
    def failing_save(*_args, **_kwargs):
        raise OSError("No space left on device")

    monkeypatch.setattr(server_module, "save_trigger_snr", failing_save)

    response = _post({"snr": 2.5})

    assert response.status_code == 500
    body = response.get_json()
    assert body["applied"] is True and body["saved"] is False
    assert body["snr"] == 2.5  # the board runs it
    assert body["source"] == "default"  # but the next start will not
    assert "No space left on device" in body["message"]
    assert server_module.self_trigger_snr_source == "default"


def test_a_later_change_replaces_the_saved_value(running):
    _post({"snr": 2.5})
    _post({"snr": 3.75})

    assert load_trigger_snr(server_module.SELF_TRIGGER_SETTINGS_PATH) == 3.75
    assert running.monitor.calls == [2.5, 3.75]


# ---------------------------------------------------------------- startup


def _args(**overrides):
    values = {"iwr6843": True, "iwr6843_self_trigger": True, "iwr6843_self_trigger_snr": None}
    values.update(overrides)
    return argparse.Namespace(**values)


def test_startup_without_the_self_trigger_reads_nothing():
    server_module.SELF_TRIGGER_SETTINGS_PATH.write_text("{not json")

    assert server_module._startup_self_trigger_snr(_args(iwr6843_self_trigger=False)) == (
        None,
        "default",
    )
    assert server_module._startup_self_trigger_snr(_args(iwr6843=False)) == (None, "default")


def test_startup_uses_the_saved_snr():
    save_trigger_snr(server_module.SELF_TRIGGER_SETTINGS_PATH, 2.5, changed_at="t")

    assert server_module._startup_self_trigger_snr(_args()) == (2.5, "saved")


def test_startup_flag_wins_over_the_saved_snr():
    save_trigger_snr(server_module.SELF_TRIGGER_SETTINGS_PATH, 2.5, changed_at="t")

    assert server_module._startup_self_trigger_snr(_args(iwr6843_self_trigger_snr=3.0)) == (
        3.0,
        "command_line",
    )


def test_startup_with_nothing_saved_is_the_default():
    assert server_module._startup_self_trigger_snr(_args()) == (None, "default")


def test_startup_skips_a_damaged_saved_file_with_a_warning(caplog, capsys):
    server_module.SELF_TRIGGER_SETTINGS_PATH.write_text('{"schema_version": 1, "snr": 9}')

    with caplog.at_level("WARNING", logger="openflight.server"):
        assert server_module._startup_self_trigger_snr(_args()) == (None, "default")

    assert "Saved self-trigger sensitivity ignored" in caplog.text
    assert "using the default" in capsys.readouterr().out


@pytest.fixture
def restore_server_globals(monkeypatch):
    """main() sets module globals (ball speed correction, ballistics, ...) for
    the process; put every plain value back so later tests see the defaults."""
    for name, value in list(vars(server_module).items()):
        if name.startswith("__") or callable(value) or inspect.ismodule(value):
            continue
        monkeypatch.setattr(server_module, name, value)


def _main_self_trigger(monkeypatch, *extra_argv):
    """Run main() up to init_iwr6843 and return the self-trigger it was given."""
    captured = {}

    def fake_init(**kwargs):
        captured.update(kwargs)
        raise SystemExit(99)

    monkeypatch.setattr(server_module, "init_iwr6843", fake_init)
    monkeypatch.setattr(
        sys,
        "argv",
        ["openflight-server", "--iwr6843", "--iwr6843-self-trigger", *extra_argv],
    )
    with pytest.raises(SystemExit):
        server_module.main()
    return captured["self_trigger"]


@pytest.mark.usefixtures("restore_server_globals")
def test_main_starts_the_board_at_the_saved_snr(monkeypatch):
    save_trigger_snr(server_module.SELF_TRIGGER_SETTINGS_PATH, 2.5, changed_at="t")

    trigger = _main_self_trigger(monkeypatch)

    assert trigger.snr == 2.5
    assert server_module.self_trigger_snr_source == "saved"


@pytest.mark.usefixtures("restore_server_globals")
def test_main_flag_wins_and_locks_the_menu(monkeypatch):
    save_trigger_snr(server_module.SELF_TRIGGER_SETTINGS_PATH, 2.5, changed_at="t")

    trigger = _main_self_trigger(monkeypatch, "--iwr6843-self-trigger-snr", "3")

    assert trigger.snr == 3.0
    assert server_module.self_trigger_snr_source == "command_line"


@pytest.mark.usefixtures("restore_server_globals")
def test_main_without_anything_saved_runs_the_firmware_default(monkeypatch):
    trigger = _main_self_trigger(monkeypatch)

    assert trigger.snr == 1.0
    assert server_module.self_trigger_snr_source == "default"


@pytest.mark.usefixtures("restore_server_globals")
def test_main_still_refuses_the_snr_flag_without_the_switch(monkeypatch, capsys):
    monkeypatch.setattr(
        sys, "argv", ["openflight-server", "--iwr6843", "--iwr6843-self-trigger-snr", "3"]
    )

    with pytest.raises(SystemExit):
        server_module.main()

    assert "requires --iwr6843-self-trigger" in capsys.readouterr().err
