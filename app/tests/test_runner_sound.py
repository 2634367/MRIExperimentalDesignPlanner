"""The runner's sound: what goes into a buffer (needs numpy, which PsychoPy
has and this server does not), and when the player starts and stops it (a fake
speaker on test_player's fake clock)."""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import types
import unittest
import wave
from pathlib import Path

from app.core.psychopy import RUNNER_DIR
from app.tests import test_player
from app.tests.test_player import FRAME, Clock, plan

sys.path.insert(0, str(RUNNER_DIR))
from fmri_runner import keys as _keys, log as logging_, plan as plans  # noqa: E402,F401  (keys: loaded before the fakes, so it is one module throughout)

TONE = {"kind": "tone", "frequency": 440, "seconds": 0.5, "volume": 1, "label": "440 Hz"}


class Cue:
    def __init__(self, made: list, sounds: list, seconds: float | None) -> None:
        self.sounds, self.seconds, self.asked, self.at, self.stopped = sounds, seconds, False, None, None
        made.append(self)

    def start(self, at: float | None = None) -> None:
        self.asked, self.at = True, Clock.now if at is None else at

    def started_at(self) -> float | None:
        return self.at if self.asked and Clock.now >= self.at - 1e-9 else None

    def stop(self) -> None:
        if self.stopped is None:
            self.stopped = Clock.now


class Speaker:
    def __init__(self) -> None:
        self.cues: list[Cue] = []
        self.loaded: list[dict] = []

    def load(self, the_plan: dict) -> None:
        self.loaded.append(the_plan)

    def prepare(self, sounds: list, seconds: float | None = None) -> Cue:
        return Cue(self.cues, sounds, seconds)


class SoundTimingTest(test_player.PlayerTest):
    """PlayerTest's own tests run again here, with a speaker attached: having
    one changes nothing for a plan without sound."""

    def setUp(self) -> None:
        super().setUp()
        self.speaker = Speaker()

    def player_for(self, *args: object, **kwargs: object) -> object:
        player = super().player_for(*args, **kwargs)
        player.speaker = self.speaker
        return player

    def noisy(self, *indexes: int) -> dict:
        the_plan = plan()
        for index in indexes:
            the_plan["segments"][index]["sounds"] = [TONE]
        return the_plan

    def test_a_sound_starts_on_the_flip_that_shows_its_screen(self) -> None:
        record, rows = self.player_for(self.noisy(0, 1), "none", self.keyboard).play()
        self.assertEqual(len(self.speaker.cues), 2)
        for cue, row in zip(self.speaker.cues, rows):
            self.assertAlmostEqual(cue.at - 100.0, row["onset"], places=3)
            self.assertAlmostEqual(row["sound_onset"], row["onset"], places=3)
            self.assertEqual((cue.seconds, row["sound"]), (2, "440 Hz"))
        self.assertEqual(record["segments"][1]["sound_onset"], rows[1]["sound_onset"])

    def test_screen_and_sound_agree_wherever_the_boundary_falls(self) -> None:
        for tenths in range(20):
            with self.subTest(tenths=tenths):
                Clock.now = 100.0
                self.speaker.cues.clear()
                the_plan = self.noisy(1)
                the_plan["segments"][0]["duration"] = the_plan["segments"][1]["onset"] = 1 + tenths * FRAME / 10
                _, rows = self.player_for(the_plan, "none", self.keyboard).play()
                self.assertAlmostEqual(rows[1]["sound_onset"], rows[1]["onset"], places=3)

    def test_a_response_that_ends_the_phase_ends_its_sound(self) -> None:
        the_plan = self.noisy(1)
        the_plan["segments"][1]["response"] = {"keys": ["1"], "ends_phase": True}
        self.keyboard.script = [(103.0, "1")]
        self.player_for(the_plan, "none", self.keyboard).play()
        self.assertAlmostEqual(self.speaker.cues[0].stopped, 103.0, delta=2 * FRAME)

    def test_a_pause_stops_the_sound_and_the_next_one_still_plays_on_time(self) -> None:
        self.keyboard.script = [(101.0, "space"), (104.0, "space")]
        _, rows = self.player_for(self.noisy(0, 1), "none", self.keyboard, ("space",)).play()
        self.assertAlmostEqual(self.speaker.cues[0].stopped, 101.0, delta=2 * FRAME)
        # Measured before the pause moved the clock.
        self.assertAlmostEqual(rows[0]["sound_onset"], rows[0]["onset"], places=3)
        self.assertAlmostEqual(rows[1]["sound_onset"], rows[1]["onset"], places=3)

    def test_a_pause_on_the_last_frame_does_not_lose_the_next_sound(self) -> None:
        for at in (101.7, 101.8, 101.9):
            with self.subTest(at=at):
                Clock.now = 100.0
                self.speaker.cues.clear()
                self.keyboard.script = [(at, "space"), (104.0, "space")]
                _, rows = self.player_for(self.noisy(1), "none", self.keyboard, ("space",)).play()
                self.assertAlmostEqual(rows[1]["sound_onset"], rows[1]["onset"], delta=FRAME + 0.001)

    def test_quitting_stops_the_sound(self) -> None:
        self.keyboard.script = [(100.5, "escape")]
        with self.assertRaises(self.schedule.Abort):
            self.player_for(self.noisy(0), "none", self.keyboard).play()
        self.assertIsNotNone(self.speaker.cues[0].stopped)

    def test_instructions_play_theirs_whole_until_dismissed(self) -> None:
        the_plan = plan()
        the_plan["segments"].insert(0, {"kind": "instructions", "label": "i", "onset": 0, "duration": 0, "layers": [], "sounds": [TONE]})
        self.keyboard.script = [(100.5, "space")]
        self.player_for(the_plan, "none", self.keyboard).play()
        [cue] = self.speaker.cues
        self.assertIsNone(cue.seconds)
        self.assertAlmostEqual(cue.stopped, 100.5, delta=2 * FRAME)

    def test_muted_says_what_would_have_played(self) -> None:
        player = self.player_for(self.noisy(1), "none", self.keyboard)
        player.speaker = None
        _, rows = player.play()
        self.assertEqual((rows[1]["sound"], rows[1]["sound_onset"]), ("440 Hz", None))


class SoundFilesTest(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)

    def test_the_events_file_has_sound_columns_only_for_a_run_with_sound(self) -> None:
        log = logging_.Log(self.folder)
        quiet, noisy = plan()["segments"], plan()["segments"]
        noisy[0]["sounds"] = [TONE]
        self.assertNotIn("sound", log.open_events("sub-a_task-x", quiet).columns)
        self.assertIn("sound_onset", log.open_events("sub-b_task-x", noisy).columns)
        sidecar = json.loads(log.write_sidecar("sub-b_task-x", noisy, {"aborted": False}).read_text())
        self.assertEqual(sidecar["sound_onset"]["Units"], "s")

    def test_both_formats_load_and_a_missing_sound_is_named(self) -> None:
        (self.folder / "plans").mkdir()
        path = self.folder / "plans" / "run-01.json"
        made = dict(plan(), run={"label": "run-01"}, format="fmri-run-plan/2", media={"b" * 64: {"ext": "wav", "seconds": 1}})
        path.write_text(json.dumps(made))
        with self.assertRaisesRegex(plans.PlanError, "sound b+.wav"):
            plans.load(path)
        path.write_text(json.dumps(dict(made, media={}, format="fmri-run-plan/1")))
        plans.load(path)
        path.write_text(json.dumps(dict(made, media={}, format="fmri-run-plan/3")))
        with self.assertRaises(plans.PlanError):
            plans.load(path)


@unittest.skipUnless(importlib.util.find_spec("numpy"), "needs numpy")
class MixTest(unittest.TestCase):
    def setUp(self) -> None:
        from fmri_runner import sound
        self.sound = sound
        self.np = sound.numpy

    def clip(self, seconds: float, level: float = 0.5) -> object:
        return self.np.full((int(seconds * self.sound.RATE), 2), level, dtype=self.np.float32)

    def file(self, volume: float = 1) -> dict:
        return {"kind": "file", "media": "a", "volume": volume, "label": "a"}

    def test_a_clip_that_fits_is_untouched(self) -> None:
        mixed = self.sound.mix([self.file()], {"a": self.clip(1)}, 2)
        self.assertEqual(mixed.shape, (48000, 2))
        self.assertTrue((mixed == 0.5).all())

    def test_a_long_clip_is_cut_and_faded_and_the_original_kept(self) -> None:
        clip = self.clip(3)
        mixed = self.sound.mix([self.file()], {"a": clip}, 1)
        self.assertEqual(len(mixed), 48000)
        self.assertEqual((float(mixed[0, 0]), float(mixed[-1, 0])), (0.5, 0.0))
        self.assertTrue((clip == 0.5).all())

    def test_a_tone_has_its_pitch_length_and_soft_edges(self) -> None:
        mixed = self.sound.mix([dict(TONE, frequency=1000)], {}, None)
        self.assertEqual(len(mixed), 24000)
        spectrum = self.np.abs(self.np.fft.rfft(mixed[:, 0]))
        self.assertAlmostEqual(float(self.np.argmax(spectrum)) * 48000 / 24000, 1000, delta=2)
        self.assertLess(float(self.np.abs(mixed[:5]).max()), 0.05)
        self.assertLess(float(self.np.abs(mixed[-5:]).max()), 0.05)

    def test_sounds_add_up_at_their_volumes_and_never_overflow(self) -> None:
        clips = {"a": self.clip(1), "b": self.clip(0.5)}
        both = [self.file(0.5), dict(self.file(1), media="b")]
        mixed = self.sound.mix(both, clips, 2)
        self.assertAlmostEqual(float(mixed[10, 0]), 0.75, places=4)
        self.assertAlmostEqual(float(mixed[40000, 0]), 0.25, places=4)
        self.assertEqual(float(self.sound.mix([self.file()] * 5, clips, 2).max()), 1.0)

    def test_mono_plays_on_both_sides_and_other_formats_are_refused(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "a.wav"
            for rate, good in ((48000, True), (44100, False)):
                with wave.open(str(path), "wb") as out:
                    out.setparams((1, 2, rate, 0, "NONE", ""))
                    out.writeframes(b"\x00\x40" * 100)
                if good:
                    self.assertTrue((self.sound.read_clip(path) == 0.5).all())
                    self.assertEqual(self.sound.read_clip(path).shape, (100, 2))
                else:
                    with self.assertRaises(self.sound.SoundError):
                        self.sound.read_clip(path)

    def test_a_start_time_left_from_the_last_sound_is_not_this_ones(self) -> None:
        track = types.SimpleNamespace(status={"StartTime": 1005.0}, start=lambda **_: None)
        cue = self.sound.Cue(track, 1000.0)
        cue.start(7.0)
        self.assertIsNone(cue.started_at())
        track.status = {"StartTime": 1007.002}
        self.assertAlmostEqual(cue.started_at(), 7.002)


if __name__ == "__main__":
    unittest.main()
