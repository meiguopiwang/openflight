"""The kiosk's Radar panel data: each trigger's picture and what the radar made of it."""

from __future__ import annotations

import math
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from openflight.iwr6843 import firmware_host as fw
from openflight.iwr6843.outward_line import OutwardVerdict
from openflight.iwr6843.radar_view import (
    MPS_TO_MPH,
    PictureSetup,
    RadarViews,
    analyze_capture,
    board_summary,
    picture_from_analysis,
    setup_from_monitor,
    viewer_options,
)
from openflight.iwr6843.shot_result import Measurement, ShotResultPacket

RECORDINGS = Path(__file__).parent / "radar" / "recordings"

needs_compiler = pytest.mark.skipif(
    fw.host_compiler() is None, reason="no C compiler for the firmware modules"
)

SETUP = PictureSetup(
    tee_range_m=1.827,
    radar_height_m=0.12,
    ball_height_m=0.036,
    pitch_deg=9.4,
    trigger_snr=2.75,
    ball_snr=2.5,
)


def _fire_meta(**record) -> dict:
    return {"fire_record": {"valid": True, "tee_bin": 41, "dest_bin": 41, "snr": 2.75, **record}}


# ------------------------------------------------------------ viewer options


def test_options_take_the_boards_own_fire_record_and_the_kiosks_setup():
    options = viewer_options(_fire_meta(), SETUP)

    assert options.tee_bin == 41
    assert options.snr == 2.75
    assert options.dest_bin is None
    assert options.ball_snr == 2.5
    assert options.radar_height_m == 0.12
    assert options.ball_height_m == 0.036
    assert options.pitch_deg == 9.4
    # The monitor's tee range is already from the array, so no depth is added.
    assert options.tee_range_m == 1.827
    assert options.array_depth_m == 0.0


def test_options_follow_a_locked_ball_when_the_board_aimed_at_one():
    meta = _fire_meta(dest_source="ball", locked_bin=44, lead_bins=2)

    options = viewer_options(meta, SETUP)

    assert options.dest_bin == 44
    assert options.follow_lead_bins == 2


def test_without_a_fire_record_the_tee_comes_from_the_range_and_the_snr_from_the_setup():
    options = viewer_options({}, SETUP)

    assert options.tee_bin is None  # dump_viewer.tee_bin_for works it out from the range
    assert options.snr == 2.75


def test_a_firmware_default_ball_snr_is_passed_as_the_firmwares_value():
    options = viewer_options({}, PictureSetup(**{**SETUP.__dict__, "ball_snr": None}))

    assert options.ball_snr is None


def test_setup_is_read_from_the_running_monitor():
    board = SimpleNamespace(pitch_deg=10.1, radar_height_m=0.12, tee_ball_height_m=0.036)
    monitor = SimpleNamespace(
        tee_range_m=1.827,
        board_calibration=board,
        self_trigger=SimpleNamespace(snr=3.0),
        ball_snr=2.25,
    )

    assert setup_from_monitor(monitor) == PictureSetup(
        tee_range_m=1.827,
        radar_height_m=0.12,
        ball_height_m=0.036,
        pitch_deg=10.1,
        trigger_snr=3.0,
        ball_snr=2.25,
    )


def test_setup_without_a_self_trigger_uses_the_firmware_trigger_default():
    board = SimpleNamespace(pitch_deg=9.4, radar_height_m=0.12, tee_ball_height_m=0.036)
    monitor = SimpleNamespace(
        tee_range_m=1.6, board_calibration=board, self_trigger=None, ball_snr=None
    )

    setup = setup_from_monitor(monitor)

    assert setup.trigger_snr == 1.0
    assert setup.ball_snr is None


# ------------------------------------------------------------ picture


def _analysis(**firmware) -> dict:
    return {
        "timestamps_ms": [0.0, 2.0, 4.0],
        "bin_width_m": 0.046875,
        "freeze_frame": 2,
        "tee_bin": 41,
        "board_fire": {"fire_frame": 1, "impact_ms": 3.5},
        "maps": {
            "bin0": 40,
            "width": 43,
            "mti_db": [[1.04, None, 3.0], [4.0, 5.0, 6.0], [7, 8, 9]],
        },
        "firmware": {
            "ok": True,
            "points": [{"range_bin": 42.0, "timestamp_us": 2000}],
            "ball_points": [
                {"range_bin": 41.5, "timestamp_us": 4000, "held": True},
                {"range_bin": 50.0, "timestamp_us": 4000, "held": False},
                {"range_bin": 43.0, "timestamp_us": 6000},  # no held flag: kept
            ],
            "frames": [
                {"frame": 0, "targets": []},
                {"frame": 1, "targets": [{"range_bin": 42}, {"range_bin": 44}]},
            ],
            "launch": {"points": 2, "angle_why": "few_angles", "vla_deg": None, "hla_deg": None},
            **firmware,
        },
    }


def test_picture_keeps_the_map_and_places_each_track_in_metres_and_ms():
    picture = picture_from_analysis(_analysis())

    width = 0.046875
    assert picture["bin0"] == 40
    assert picture["bin_width_m"] == width
    assert picture["times_ms"] == [0.0, 2.0, 4.0]
    assert picture["mti_db"][0] == [1.0, None, 3.0]  # one decimal; gaps stay gaps
    assert picture["tee_m"] == pytest.approx(41 * width)
    assert picture["freeze_ms"] == 4.0
    assert picture["fire_ms"] == 2.0
    assert picture["impact_ms"] == 3.5
    assert picture["club"] == [[pytest.approx(42 * width), 2.0]]
    assert picture["ball"] == [[pytest.approx(41.5 * width), 4.0], [pytest.approx(43 * width), 6.0]]
    assert picture["ball_dropped"] == [[pytest.approx(50 * width), 4.0]]
    assert picture["targets"] == [
        [pytest.approx(42 * width), 2.0],
        [pytest.approx(44 * width), 2.0],
    ]
    assert picture["replay_error"] is None


def test_replay_summary_counts_held_ball_points_and_says_why_the_angle_is_missing():
    replay = picture_from_analysis(_analysis())["replay"]

    assert replay == {"ball_points": 2, "launch_why": "few_angles", "launch_deg": None}


def test_a_replayed_launch_angle_is_kept():
    analysis = _analysis(launch={"points": 7, "angle_why": "ok", "vla_deg": 18.24, "hla_deg": 1.0})

    assert picture_from_analysis(analysis)["replay"]["launch_deg"] == 18.2


def test_a_failed_replay_still_draws_the_map():
    analysis = _analysis()
    analysis["firmware"] = {"ok": False, "error": "RuntimeError: no host C compiler"}

    picture = picture_from_analysis(analysis)

    assert picture["mti_db"][1] == [4.0, 5.0, 6.0]
    assert picture["club"] == [] and picture["ball"] == [] and picture["targets"] == []
    assert picture["replay_error"] == "RuntimeError: no host C compiler"
    assert picture["replay"] is None


def test_a_dump_without_a_fire_record_or_freeze_has_no_marks():
    analysis = _analysis()
    analysis["board_fire"] = None
    analysis["freeze_frame"] = None

    picture = picture_from_analysis(analysis)

    assert picture["fire_ms"] is None
    assert picture["impact_ms"] is None
    assert picture["freeze_ms"] is None


def test_non_finite_map_values_become_gaps():
    analysis = _analysis()
    analysis["maps"]["mti_db"] = [[float("nan"), float("inf"), 2.0]]

    assert picture_from_analysis(analysis)["mti_db"] == [[None, None, 2.0]]


# ------------------------------------------------------------ board summary


def _measurement(name, value, *, implausible=False):
    return Measurement(
        name=name,
        value=value,
        confidence=0.9 if value is not None else 0.0,
        measured=value is not None,
        radial_only=False,
        implausible=implausible,
        fallback=False,
    )


def _packet(**values) -> ShotResultPacket:
    names = ("ball_speed", "club_speed", "vertical_launch", "horizontal_launch")
    metrics = {name: _measurement(name, values.get(name)) for name in names}
    for name, measurement in values.get("override", {}).items():
        metrics[name] = measurement
    return ShotResultPacket(
        version=1,
        shot_id=7,
        metrics=metrics,
        quality=frozenset(),
        impact_timestamp_us=0,
        verdict=values.get("verdict", "partial"),
        impact_source="fit",
        club_points=values.get("club_points", 9),
        ball_points=values.get("ball_points", 3),
        smash=None,
    )


def test_board_summary_reports_the_boards_counts_speeds_in_mph_and_angles():
    packet = _packet(
        ball_speed=45.0, club_speed=33.0, vertical_launch=17.26, horizontal_launch=-2.04
    )

    summary = board_summary(packet, OutwardVerdict(ready=True, no_ball=False))

    assert summary == {
        "verdict": "partial",
        "club_points": 9,
        "ball_points": 3,
        "ball_speed_mph": round(45.0 * MPS_TO_MPH, 1),
        "club_speed_mph": round(33.0 * MPS_TO_MPH, 1),
        "launch_deg": 17.3,
        "direction_deg": -2.0,
        "ball_left_tee": True,
    }


def test_board_summary_leaves_out_implausible_or_missing_numbers():
    packet = _packet(
        ball_speed=None,
        club_speed=33.0,
        override={"club_speed": _measurement("club_speed", 90.0, implausible=True)},
    )

    summary = board_summary(packet, OutwardVerdict(ready=True, no_ball=True))

    assert summary["ball_speed_mph"] is None
    assert summary["club_speed_mph"] is None
    assert summary["launch_deg"] is None
    assert summary["direction_deg"] is None
    assert summary["ball_left_tee"] is False


def test_board_summary_says_unknown_when_the_no_ball_check_did_not_run():
    assert (
        board_summary(_packet(), OutwardVerdict(ready=False, why="result"))["ball_left_tee"] is None
    )
    assert board_summary(_packet(), None)["ball_left_tee"] is None


def test_board_summary_is_none_without_a_board_result():
    assert board_summary(None, None) is None


# ------------------------------------------------------------ the book of views


class Recorder:
    def __init__(self):
        self.published: list[dict] = []

    def __call__(self, view: dict) -> None:
        self.published.append(view)


def _capture(
    trigger_timestamp, *, raw=b"dump", error=None, vetoed=False, onboard_only=False, result=None
):
    return SimpleNamespace(
        sequence=3,
        trigger_timestamp=trigger_timestamp,
        raw=raw,
        error=error,
        valid=raw is not None and error is None,
        vetoed=vetoed,
        onboard_only=onboard_only,
        onboard_result=result,
        outward=None,
    )


def _views(analyse=None, *, keep=10, clock=None):
    publish = Recorder()
    book = RadarViews(
        analyse=analyse or (lambda raw: {"picture": raw.decode()}),
        publish=publish,
        keep=keep,
        background=False,
        clock=clock or (lambda: 1000.0),
    )
    return book, publish


def _picture_analyse(raw):
    return {"bin0": 0, "replay": None, "raw": raw.decode()}


def test_a_trigger_opens_a_view_that_waits_for_its_recording():
    book, publish = _views()

    book.trigger(990.0)

    (view,) = book.views()
    assert view["id"] == 990000
    assert view["trigger_time"] == 990.0
    assert view["status"] == "recording"
    assert view["picture"] is None and view["board"] is None and view["outcome"] is None
    assert publish.published[-1] == view


def test_a_finished_recording_is_analysed_and_published_ready():
    book, publish = _views(analyse=_picture_analyse)
    book.trigger(990.0)

    book.capture_finished(_capture(990.0, raw=b"abc", result=_packet(ball_points=4)))

    (view,) = book.views()
    assert view["status"] == "ready"
    assert view["picture"] == {"bin0": 0, "replay": None, "raw": "abc"}
    assert view["board"]["ball_points"] == 4
    assert [v["status"] for v in publish.published] == ["recording", "analysing", "ready"]


def test_a_recording_without_a_trigger_note_still_gets_a_view():
    book, _ = _views(analyse=_picture_analyse)

    book.capture_finished(_capture(990.0))

    assert [v["status"] for v in book.views()] == ["ready"]


@pytest.mark.parametrize(
    ("capture_kwargs", "status", "detail"),
    [
        (
            {"raw": None, "error": "short IWR6843 dump: 41030 bytes"},
            "failed",
            "short IWR6843 dump: 41030 bytes",
        ),
        ({"raw": None, "vetoed": True, "error": "vetoed: no ball flight"}, "vetoed", None),
        ({"raw": None, "onboard_only": True}, "no_readback", None),
    ],
)
def test_a_recording_without_data_says_why_and_is_not_analysed(capture_kwargs, status, detail):
    calls = []
    book, _ = _views(analyse=lambda raw: calls.append(raw))
    book.trigger(990.0)

    book.capture_finished(_capture(990.0, **capture_kwargs))

    (view,) = book.views()
    assert view["status"] == status
    assert view["detail"] == detail
    assert calls == []


def test_an_analysis_that_raises_is_reported_not_raised():
    def broken(_raw):
        raise ValueError("bad header")

    book, _ = _views(analyse=broken)
    book.capture_finished(_capture(990.0))

    (view,) = book.views()
    assert view["status"] == "analysis_failed"
    assert view["detail"] == "ValueError: bad header"


def test_the_speed_radar_outcome_labels_the_newest_trigger_before_it():
    now = [990.5]
    book, _ = _views(clock=lambda: now[0])
    book.trigger(990.0)
    book.ops_outcome({"accepted": False, "reason": "no ball speed", "peak_outbound_mph": 0})
    now[0] = 1011.0
    book.trigger(1010.0)
    book.ops_outcome(
        {"accepted": True, "reason": "accepted", "ball_speed_mph": 102.4, "club_speed_mph": 73.6}
    )

    first, second = book.views()
    assert first["outcome"] == {
        "accepted": False,
        "reason": "no ball speed",
        "ball_speed_mph": None,
        "club_speed_mph": None,
    }
    assert second["outcome"] == {
        "accepted": True,
        "reason": "accepted",
        "ball_speed_mph": 102.4,
        "club_speed_mph": 73.6,
    }


def test_an_outcome_with_no_trigger_before_it_is_dropped():
    now = [900.0]
    book, publish = _views(clock=lambda: now[0])
    book.ops_outcome({"accepted": True, "reason": "accepted"})
    book.trigger(990.0)

    assert book.views()[0]["outcome"] is None
    assert len(publish.published) == 1


def test_an_outcome_long_after_the_last_trigger_is_dropped():
    now = [990.5]
    book, _ = _views(clock=lambda: now[0])
    book.trigger(990.0)
    now[0] = 990.0 + RadarViews.PAIR_WINDOW_S + 1.0
    book.ops_outcome({"accepted": True, "reason": "accepted"})

    assert book.views()[0]["outcome"] is None


def test_a_labelled_trigger_is_not_relabelled():
    now = [990.5]
    book, _ = _views(clock=lambda: now[0])
    book.trigger(990.0)
    book.ops_outcome({"accepted": False, "reason": "first"})
    book.ops_outcome({"accepted": True, "reason": "second"})

    assert book.views()[0]["outcome"]["reason"] == "first"


def test_only_the_newest_views_are_kept():
    book, _ = _views(keep=3)
    for second in range(5):
        book.trigger(900.0 + second)

    assert [v["trigger_time"] for v in book.views()] == [902.0, 903.0, 904.0]


def test_a_recording_for_a_trigger_no_longer_kept_is_ignored():
    book, publish = _views(keep=1)
    book.trigger(900.0)
    book.trigger(901.0)
    published = len(publish.published)

    book.capture_finished(_capture(900.0))

    assert [v["trigger_time"] for v in book.views()] == [901.0]
    assert len(publish.published) == published


def test_views_are_copies():
    book, _ = _views()
    book.trigger(990.0)

    book.views()[0]["status"] = "tampered"

    assert book.views()[0]["status"] == "recording"


def test_a_failing_publisher_does_not_break_the_book():
    def broken(_view):
        raise RuntimeError("socket gone")

    book = RadarViews(analyse=_picture_analyse, publish=broken, background=False)
    book.trigger(990.0)
    book.capture_finished(_capture(990.0))

    assert book.views()[0]["status"] == "ready"


def test_the_background_worker_analyses_off_the_callers_thread():
    seen_threads = []
    done = threading.Event()

    def analyse(raw):
        seen_threads.append(threading.current_thread())
        return {"raw": raw.decode()}

    def publish(view):
        if view["status"] == "ready":
            done.set()

    book = RadarViews(analyse=analyse, publish=publish)
    try:
        book.capture_finished(_capture(990.0, raw=b"xyz"))
        assert done.wait(5.0)
    finally:
        book.stop()

    assert seen_threads and seen_threads[0] is not threading.current_thread()
    assert book.views()[0]["picture"] == {"raw": "xyz"}


def test_stop_is_safe_to_call_twice():
    book = RadarViews(analyse=_picture_analyse, publish=lambda view: None)
    book.stop()
    book.stop()


# ------------------------------------------------------------ a real recording


@needs_compiler
def test_a_recorded_capture_becomes_a_picture():
    raw = (RECORDINGS / "iwr6843_20260927_144341_257_013.l3dump").read_bytes()

    picture = analyze_capture(raw, SETUP)

    assert picture["replay_error"] is None
    assert len(picture["mti_db"]) == len(picture["times_ms"]) > 0
    assert all(len(row) == len(picture["mti_db"][0]) for row in picture["mti_db"])
    assert picture["club"], "the club should be tracked in a recorded swing"
    for metres, ms in picture["club"] + picture["ball"] + picture["targets"]:
        assert math.isfinite(metres) and math.isfinite(ms)
    assert picture["replay"]["launch_why"] in fw.BALL_FIT_WHY_NAMES
