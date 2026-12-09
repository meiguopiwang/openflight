"""The self-trigger sensitivity the kiosk menu adjusts, and its saved copy.

The firmware takes any ``triggerCfg`` snr of at least 1 (a decimal; see
``l3_cli_triggerCfg``). The menu offers a bounded grid of it so a finger can
step through the useful range: 1 (the stock default, which fires on noise on
some units) to 6 (the replay tool's default). The chosen value is saved so a
restart keeps it; ``--iwr6843-self-trigger-snr`` still wins when it is given.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

from openflight.json_files import atomic_write_json

SNR_MIN = 1.0
SNR_MAX = 6.0
SNR_STEP = 0.25
SCHEMA_VERSION = 1
DEFAULT_SETTINGS_PATH = Path.home() / ".config" / "openflight" / "iwr6843_self_trigger.json"

# A value counts as on the grid when it is this close to a step.
_GRID_TOLERANCE = 1e-6


class TriggerSettingsError(ValueError):
    """A sensitivity the menu may not set, or a saved file that cannot be used."""


def check_adjustable_snr(value: object) -> float:
    """The snr as a float when the menu may set it, else TriggerSettingsError.

    Refuses booleans (``True`` is an int in Python), non-numbers, NaN and
    infinities, values outside SNR_MIN..SNR_MAX, and values off the
    SNR_STEP grid.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TriggerSettingsError(f"snr must be a number, got {value!r}")
    snr = float(value)
    if not math.isfinite(snr):
        raise TriggerSettingsError(f"snr must be finite, got {snr}")
    if not SNR_MIN <= snr <= SNR_MAX:
        raise TriggerSettingsError(f"snr must be {SNR_MIN:g} to {SNR_MAX:g}, got {snr:g}")
    steps = (snr - SNR_MIN) / SNR_STEP
    if abs(steps - round(steps)) > _GRID_TOLERANCE:
        raise TriggerSettingsError(f"snr must be a multiple of {SNR_STEP:g}, got {snr:g}")
    # Snap away float noise so the board and the file get the exact step.
    return SNR_MIN + round(steps) * SNR_STEP


def save_trigger_snr(path: Path | str, snr: float, *, changed_at: str) -> None:
    """Atomically save a checked snr with when it was set."""
    checked = check_adjustable_snr(snr)
    atomic_write_json(
        path,
        {"schema_version": SCHEMA_VERSION, "snr": checked, "changed_at": changed_at},
    )


def load_trigger_snr(path: Path | str) -> float | None:
    """The saved snr, None when nothing was saved.

    Raises TriggerSettingsError when the file exists but is not valid JSON,
    has another schema, or holds an snr the menu could not have set.
    """
    path = Path(path)
    if not path.exists():
        return None
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as error:
        raise TriggerSettingsError(f"{path} is not valid JSON: {error}") from error
    if not isinstance(record, dict) or record.get("schema_version") != SCHEMA_VERSION:
        raise TriggerSettingsError(f"{path} must have schema_version {SCHEMA_VERSION}")
    if "snr" not in record:
        raise TriggerSettingsError(f"{path} has no snr")
    return check_adjustable_snr(record["snr"])


def resolve_trigger_snr(flag_snr: float | None, path: Path | str) -> tuple[float | None, str]:
    """Which snr the kiosk starts with, and where it came from.

    The flag wins (``"command_line"``), then the saved file (``"saved"``),
    else None for the firmware default (``"default"``). A saved file that
    cannot be used raises TriggerSettingsError, so the caller can warn and
    fall back instead of starting on a value nobody chose.
    """
    if flag_snr is not None:
        return float(flag_snr), "command_line"
    saved = load_trigger_snr(path)
    if saved is not None:
        return saved, "saved"
    return None, "default"
