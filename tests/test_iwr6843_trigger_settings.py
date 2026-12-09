"""The self-trigger sensitivity the kiosk menu sets and saves."""

import json
import math

import pytest

from openflight.iwr6843.trigger_settings import (
    SCHEMA_VERSION,
    SNR_MAX,
    SNR_MIN,
    SNR_STEP,
    TriggerSettingsError,
    check_adjustable_snr,
    load_trigger_snr,
    resolve_trigger_snr,
    save_trigger_snr,
)


def test_the_grid_runs_1_to_6_in_quarters():
    assert (SNR_MIN, SNR_MAX, SNR_STEP) == (1.0, 6.0, 0.25)


@pytest.mark.parametrize("value", [1, 1.0, 1.25, 2.5, 2.75, 3, 5.75, 6.0])
def test_values_on_the_grid_are_accepted(value):
    assert check_adjustable_snr(value) == pytest.approx(float(value))


def test_an_int_comes_back_as_a_float():
    assert isinstance(check_adjustable_snr(3), float)


def test_float_noise_is_snapped_to_the_exact_step():
    assert check_adjustable_snr(2.5000000001) == 2.5
    assert check_adjustable_snr(0.1 + 0.2 + 2.2) == 2.5  # 2.5000000000000004


@pytest.mark.parametrize("value", [0.0, 0.75, 0.999, 6.25, 7, -1, 100])
def test_values_outside_the_range_are_refused(value):
    with pytest.raises(TriggerSettingsError, match="1 to 6"):
        check_adjustable_snr(value)


@pytest.mark.parametrize("value", [1.1, 2.4, 2.6, 5.9, 1.125])
def test_values_off_the_grid_are_refused(value):
    with pytest.raises(TriggerSettingsError, match="multiple of 0.25"):
        check_adjustable_snr(value)


@pytest.mark.parametrize("value", [math.nan, math.inf, -math.inf])
def test_non_finite_values_are_refused(value):
    with pytest.raises(TriggerSettingsError, match="finite"):
        check_adjustable_snr(value)


@pytest.mark.parametrize("value", [True, False, None, "2.5", [2.5], {"snr": 2.5}])
def test_non_numbers_are_refused(value):
    with pytest.raises(TriggerSettingsError, match="must be a number"):
        check_adjustable_snr(value)


def test_save_then_load_round_trips(tmp_path):
    path = tmp_path / "trigger.json"

    save_trigger_snr(path, 2.5, changed_at="2026-12-09T22:00:00")

    assert load_trigger_snr(path) == 2.5
    assert json.loads(path.read_text()) == {
        "schema_version": SCHEMA_VERSION,
        "snr": 2.5,
        "changed_at": "2026-12-09T22:00:00",
    }


def test_save_creates_the_config_folder(tmp_path):
    path = tmp_path / "missing" / "folder" / "trigger.json"

    save_trigger_snr(path, 3.0, changed_at="t")

    assert load_trigger_snr(path) == 3.0


def test_save_refuses_a_bad_value_and_leaves_the_old_file(tmp_path):
    path = tmp_path / "trigger.json"
    save_trigger_snr(path, 2.0, changed_at="t")

    with pytest.raises(TriggerSettingsError):
        save_trigger_snr(path, 9.0, changed_at="t")

    assert load_trigger_snr(path) == 2.0


def test_nothing_saved_loads_as_none(tmp_path):
    assert load_trigger_snr(tmp_path / "absent.json") is None


@pytest.mark.parametrize(
    "content, match",
    [
        ("{not json", "not valid JSON"),
        ("[]", "schema_version"),
        ('{"snr": 2.5}', "schema_version"),
        ('{"schema_version": 99, "snr": 2.5}', "schema_version"),
        ('{"schema_version": 1}', "has no snr"),
        ('{"schema_version": 1, "snr": 9}', "1 to 6"),
        ('{"schema_version": 1, "snr": 2.6}', "multiple of 0.25"),
        ('{"schema_version": 1, "snr": "2.5"}', "must be a number"),
    ],
)
def test_a_damaged_saved_file_raises(tmp_path, content, match):
    path = tmp_path / "trigger.json"
    path.write_text(content)

    with pytest.raises(TriggerSettingsError, match=match):
        load_trigger_snr(path)


def test_the_flag_wins_over_a_saved_value(tmp_path):
    path = tmp_path / "trigger.json"
    save_trigger_snr(path, 2.5, changed_at="t")

    assert resolve_trigger_snr(3.0, path) == (3.0, "command_line")


def test_the_flag_wins_even_when_the_saved_file_is_damaged(tmp_path):
    path = tmp_path / "trigger.json"
    path.write_text("{not json")

    assert resolve_trigger_snr(4.0, path) == (4.0, "command_line")


def test_the_flag_is_not_held_to_the_menu_grid(tmp_path):
    """The firmware takes any snr >= 1; the flag keeps that freedom."""
    assert resolve_trigger_snr(7.3, tmp_path / "absent.json") == (7.3, "command_line")


def test_a_saved_value_is_used_without_the_flag(tmp_path):
    path = tmp_path / "trigger.json"
    save_trigger_snr(path, 2.5, changed_at="t")

    assert resolve_trigger_snr(None, path) == (2.5, "saved")


def test_nothing_saved_and_no_flag_is_the_firmware_default(tmp_path):
    assert resolve_trigger_snr(None, tmp_path / "absent.json") == (None, "default")


def test_a_damaged_saved_file_without_the_flag_raises(tmp_path):
    path = tmp_path / "trigger.json"
    path.write_text("{not json")

    with pytest.raises(TriggerSettingsError):
        resolve_trigger_snr(None, path)
