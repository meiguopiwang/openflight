"""The kiosk's Radar panel: each trigger's range x time picture and what the radar made of it.

One :class:`RadarViews` book per kiosk holds the latest few triggers. Each one
moves through three sources, in whatever order they arrive:

* the trigger itself (the capture monitor's trigger observer) opens the view;
* the finished capture (its capture observer) adds the board's own shot
  result and, when the ring was read back, queues the picture: the dump
  viewer's analysis (``dump_viewer.analyze_dump``) trimmed to what the panel
  draws. It runs on one worker thread, about 0.1 s a capture on a Pi, and
  the firmware replay is only ever called from that thread;
* the OPS outcome (the rolling-buffer monitor's trigger diagnostic) labels it
  a shot or a rejected trigger. The self-trigger sends one ``S!`` per fire,
  so the newest unlabelled trigger is the one the outcome belongs to.

Every change publishes the whole view (the server emits it as ``radar_view``).
The picture replays the dump with what the board ran (its fire record) and
the kiosk's mount, so it is close to the live board but not identical: the
board's own counts in ``board`` are what the shot actually used.
"""

from __future__ import annotations

import copy
import logging
import math
import queue
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable

from openflight.ballistics import MPS_TO_MPH

logger = logging.getLogger(__name__)

__all__ = [
    "MPS_TO_MPH",
    "PictureSetup",
    "RadarViews",
    "analyze_capture",
    "board_summary",
    "picture_from_analysis",
    "setup_from_monitor",
    "viewer_options",
]


@dataclass(frozen=True)
class PictureSetup:
    """The kiosk's mount and settings a replay needs, read when each capture is analysed."""

    tee_range_m: float  # from the antenna array (the monitor's), not the enclosure front
    radar_height_m: float | None
    ball_height_m: float | None
    pitch_deg: float
    trigger_snr: float  # only used when the dump has no fire record
    ball_snr: float | None  # None: the firmware's own default


def setup_from_monitor(monitor) -> PictureSetup:
    """The running capture monitor's setup, so a menu change shows on the next picture."""
    from openflight.iwr6843.self_trigger import (  # pylint: disable=import-outside-toplevel
        FIRMWARE_TRIGGER_DEFAULT_SNR,
    )

    board = monitor.board_calibration
    self_trigger = getattr(monitor, "self_trigger", None)
    return PictureSetup(
        tee_range_m=float(monitor.tee_range_m),
        radar_height_m=board.radar_height_m,
        ball_height_m=board.tee_ball_height_m,
        pitch_deg=float(board.pitch_deg),
        trigger_snr=(
            float(self_trigger.snr) if self_trigger is not None else FIRMWARE_TRIGGER_DEFAULT_SNR
        ),
        ball_snr=monitor.ball_snr,
    )


def viewer_options(meta: dict, setup: PictureSetup):
    """Dump-viewer options for one capture: the board's fire record over the kiosk's setup."""
    # pylint: disable=import-outside-toplevel
    from openflight.iwr6843.dump_viewer import ViewerOptions, fire_record_options

    fire = fire_record_options(meta)
    return ViewerOptions(
        tee_bin=fire.get("tee_bin"),  # None: worked out from tee_range_m
        dest_bin=fire.get("dest_bin"),
        follow_lead_bins=fire.get("follow_lead_bins", 0),
        snr=fire.get("snr", setup.trigger_snr),
        pitch_deg=setup.pitch_deg,
        tee_range_m=setup.tee_range_m,
        array_depth_m=0.0,  # tee_range_m is already from the array
        ball_snr=setup.ball_snr,
        radar_height_m=setup.radar_height_m,
        ball_height_m=setup.ball_height_m,
    )


def _round(value: Any, digits: int = 1) -> float | None:
    if value is None:
        return None
    value = float(value)
    return round(value, digits) if math.isfinite(value) else None


def _frame_ms(times_ms: list[float], frame: int | None) -> float | None:
    if frame is None or not 0 <= frame < len(times_ms):
        return None
    return times_ms[frame]


def picture_from_analysis(analysis: dict) -> dict:
    """What the panel draws, from ``dump_viewer.analyze_dump``'s output.

    Positions are [range_m, time_ms] pairs. ``mti_db`` is frames x bins from
    ``bin0`` (one decimal, None where the dump stored nothing). ``replay`` is
    None, and ``replay_error`` says why, when the firmware replay failed: the
    map still draws.
    """
    width = float(analysis["bin_width_m"])
    times = [float(t) for t in analysis["timestamps_ms"]]
    maps = analysis["maps"]
    fire = analysis.get("board_fire") or {}
    firmware = analysis.get("firmware") or {}

    def placed(points) -> list[list[float]]:
        return [[float(p["range_bin"]) * width, float(p["timestamp_us"]) / 1000.0] for p in points]

    club: list = []
    ball: list = []
    dropped: list = []
    targets: list = []
    replay = None
    if firmware.get("ok"):
        club = placed(firmware.get("points") or ())
        ball_points = firmware.get("ball_points") or ()
        ball = placed(p for p in ball_points if p.get("held") is not False)
        dropped = placed(p for p in ball_points if p.get("held") is False)
        for frame in firmware.get("frames") or ():
            at = _frame_ms(times, frame.get("frame"))
            if at is None:
                continue
            targets.extend([float(t["range_bin"]) * width, at] for t in frame.get("targets") or ())
        launch = firmware.get("launch") or {}
        replay = {
            "ball_points": len(ball),
            "launch_why": launch.get("angle_why"),
            "launch_deg": _round(launch.get("vla_deg")),
        }
    return {
        "bin0": int(maps["bin0"]),
        "bin_width_m": width,
        "times_ms": times,
        "mti_db": [[_round(v) for v in row] for row in maps["mti_db"]],
        "tee_m": int(analysis["tee_bin"]) * width,
        "freeze_ms": _frame_ms(times, analysis.get("freeze_frame")),
        "fire_ms": _frame_ms(times, fire.get("fire_frame")),
        "impact_ms": _round(fire.get("impact_ms"), 2),
        "club": club,
        "ball": ball,
        "ball_dropped": dropped,
        "targets": targets,
        "replay": replay,
        "replay_error": None if firmware.get("ok") else firmware.get("error"),
    }


def analyze_capture(raw: bytes, setup: PictureSetup) -> dict:
    """One capture's picture, replayed as the board ran it on this kiosk's mount."""
    # pylint: disable=import-outside-toplevel
    from openflight.iwr6843.dump import parse_header
    from openflight.iwr6843.dump_viewer import analyze_dump

    options = viewer_options(parse_header(raw), setup)
    return picture_from_analysis(analyze_dump(raw, options))


def board_summary(result, outward) -> dict | None:
    """The board's own shot result in the panel's terms; None without one.

    Speeds in mph (None when missing or implausible), angles in degrees,
    ``ball_left_tee`` from the board's no-ball check (None when it did not run).
    """
    if result is None:
        return None

    def usable(name: str, scale: float = 1.0) -> float | None:
        measurement = result.metrics.get(name)
        if measurement is None or not measurement.usable:
            return None
        return _round(measurement.value * scale)

    left = None
    if outward is not None and getattr(outward, "ready", False) and outward.no_ball is not None:
        left = not outward.no_ball
    return {
        "verdict": result.verdict,
        "club_points": int(result.club_points),
        "ball_points": int(result.ball_points),
        "ball_speed_mph": usable("ball_speed", MPS_TO_MPH),
        "club_speed_mph": usable("club_speed", MPS_TO_MPH),
        "launch_deg": usable("vertical_launch"),
        "direction_deg": usable("horizontal_launch"),
        "ball_left_tee": left,
    }


def _outcome(diagnostic: dict) -> dict:
    return {
        "accepted": bool(diagnostic.get("accepted")),
        "reason": diagnostic.get("reason") or "",
        "ball_speed_mph": _round(diagnostic.get("ball_speed_mph")),
        "club_speed_mph": _round(diagnostic.get("club_speed_mph")),
    }


class RadarViews:  # pylint: disable=too-many-instance-attributes
    """The latest triggers' views, kept in trigger order and published on every change."""

    KEEP = 10
    # An outcome this long after a trigger is not that trigger's: a readback
    # is about 7 s and the OPS answers within a second or two of it.
    PAIR_WINDOW_S = 30.0

    def __init__(
        self,
        analyse: Callable[[bytes], dict],
        publish: Callable[[dict], None],
        *,
        keep: int = KEEP,
        background: bool = True,
        clock: Callable[[], float] = time.time,
    ):
        self._analyse = analyse
        self._publish = publish
        self._keep = max(1, int(keep))
        self._clock = clock
        self._lock = threading.Lock()
        self._views: list[dict] = []
        self._jobs: queue.Queue | None = None
        self._worker: threading.Thread | None = None
        if background:
            self._jobs = queue.Queue()
            self._worker = threading.Thread(target=self._run, name="radar-view", daemon=True)
            self._worker.start()

    # ---------------------------------------------------------------- sources

    def trigger(self, timestamp: float) -> None:
        """The board fired: open its view."""
        with self._lock:
            view = self._find_or_open(timestamp)
        self._send(view)

    def capture_finished(self, capture) -> None:
        """The board's readback ended: its result now, its picture once analysed."""
        timestamp = float(capture.trigger_timestamp)
        with self._lock:
            view = self._find_or_open(timestamp)
            if view is None:
                return
            view["board"] = board_summary(
                getattr(capture, "onboard_result", None), getattr(capture, "outward", None)
            )
            if capture.valid:
                view["status"], view["detail"] = "analysing", None
            elif getattr(capture, "vetoed", False):
                view["status"], view["detail"] = "vetoed", None
            elif getattr(capture, "onboard_only", False):
                view["status"], view["detail"] = "no_readback", None
            else:
                view["status"], view["detail"] = "failed", capture.error
        self._send(view)
        if capture.valid:
            self._queue(timestamp, capture.raw)

    def ops_outcome(self, diagnostic: dict) -> None:
        """The OPS said shot or rejected: label the newest trigger still waiting for one."""
        now = self._clock()
        with self._lock:
            waiting = [
                view
                for view in self._views
                if view["outcome"] is None
                and view["trigger_time"] <= now <= view["trigger_time"] + self.PAIR_WINDOW_S
            ]
            if not waiting:
                return
            view = waiting[-1]
            view["outcome"] = _outcome(diagnostic)
        self._send(view)

    # ---------------------------------------------------------------- readers

    def views(self) -> list[dict]:
        """Copies of the kept views, oldest first."""
        with self._lock:
            return copy.deepcopy(self._views)

    def stop(self) -> None:
        """Stop the worker; pending analyses are dropped."""
        if self._jobs is not None and self._worker is not None:
            self._jobs.put(None)
            self._worker.join(timeout=5.0)
            self._jobs = None
            self._worker = None

    # ---------------------------------------------------------------- internals

    def _find_or_open(self, timestamp: float) -> dict | None:
        """The view for ``timestamp``; a new one when newer than every kept view, else None."""
        for view in self._views:
            if view["trigger_time"] == timestamp:
                return view
        if (
            self._views
            and timestamp < self._views[0]["trigger_time"]
            and len(self._views) >= self._keep
        ):
            return None  # older than everything kept: already scrolled away
        view = {
            "id": int(round(timestamp * 1000)),
            "trigger_time": timestamp,
            "status": "recording",
            "detail": None,
            "board": None,
            "outcome": None,
            "picture": None,
        }
        self._views.append(view)
        self._views.sort(key=lambda v: v["trigger_time"])
        del self._views[: -self._keep]
        return view if view in self._views else None

    def _queue(self, timestamp: float, raw: bytes) -> None:
        if self._jobs is not None:
            self._jobs.put((timestamp, raw))
        else:
            self._analyse_one(timestamp, raw)

    def _run(self) -> None:
        jobs = self._jobs
        while jobs is not None:
            job = jobs.get()
            if job is None:
                return
            self._analyse_one(*job)

    def _analyse_one(self, timestamp: float, raw: bytes) -> None:
        try:
            picture, status, detail = self._analyse(raw), "ready", None
        except Exception as exc:  # pylint: disable=broad-exception-caught
            logger.warning("[RADAR VIEW] Analysis failed", exc_info=True)
            picture, status, detail = None, "analysis_failed", f"{type(exc).__name__}: {exc}"
        with self._lock:
            view = next((v for v in self._views if v["trigger_time"] == timestamp), None)
            if view is None:
                return
            view["picture"], view["status"], view["detail"] = picture, status, detail
        self._send(view)

    def _send(self, view: dict | None) -> None:
        if view is None:
            return
        with self._lock:
            snapshot = copy.deepcopy(view)
        try:
            self._publish(snapshot)
        except Exception:  # pylint: disable=broad-exception-caught
            logger.warning("[RADAR VIEW] Publish failed", exc_info=True)
