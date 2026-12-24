"""Playing a plan's sounds on the same clock as its screens.

PsychToolbox's audio (it comes with PsychoPy) is used directly: it starts a
sound at a given time, not as soon as it can, and says when it did. The
output is the computer's default one. PsychoPy's own Sound would take the
first speaker it lists unless its preferences name one.

Every sound of a segment is mixed into one buffer, cut to the segment's
length, so it ends with its screen without being told to. Buffers are filled
while the screen before is up, as pictures are, and started ahead of time: a
start asked for within the audio driver's own latency (about 10 ms) is late.

A tone's edges, and the end of anything cut, fade over FADE seconds. A
waveform stopped dead makes a click.
"""
import wave

import numpy

RATE = 48000
FADE = 0.005
# The sound that is ending, the one playing, and the one being made ready.
TRACKS = 3
PLAYBACK = 1
MASTER = 8
SHARED_LOW_LATENCY = 1


class SoundError(Exception):
    pass


def has_sound(plan):
    return any(segment.get("sounds") for segment in plan["segments"])


def read_clip(path):
    """A stored WAV as (frames, 2) samples from -1 to 1. The designer keeps
    only 16-bit files at RATE, so there is nothing to resample."""
    try:
        with wave.open(str(path)) as clip:
            if clip.getsampwidth() != 2 or clip.getframerate() != RATE or clip.getnchannels() not in (1, 2):
                raise SoundError(f"{path}: not 16-bit WAV at {RATE} Hz, mono or stereo")
            channels = clip.getnchannels()
            samples = numpy.frombuffer(clip.readframes(clip.getnframes()), dtype="<i2")
    except (OSError, EOFError, wave.Error) as error:
        raise SoundError(f"{path}: not a readable sound ({error})")
    samples = samples.reshape(-1, channels).astype(numpy.float32) / 32768
    return numpy.repeat(samples, 2, axis=1) if channels == 1 else samples


def fade(samples, start, end):
    """Fade the edges asked for, in place."""
    length = min(int(FADE * RATE), len(samples) // 2)
    if length:
        ramp = (numpy.arange(length, dtype=numpy.float32) / length)[:, None]
        if start:
            samples[:length] *= ramp
        if end:
            samples[-length:] *= ramp[::-1]


def mix(sounds, clips, seconds=None):
    """One buffer holding all of these sounds, no longer than seconds."""
    limit = None if seconds is None else max(1, int(round(seconds * RATE)))
    parts = []
    for sound in sounds:
        if sound["kind"] == "tone":
            count = max(1, int(round(sound["seconds"] * RATE)))
            count = count if limit is None else min(count, limit)
            wave_form = numpy.sin(2 * numpy.pi * sound["frequency"] * numpy.arange(count) / RATE).astype(numpy.float32)
            part = numpy.repeat(wave_form[:, None], 2, axis=1)
            fade(part, True, True)
        else:
            clip = clips[sound["media"]]
            part = clip[:limit].copy()
            fade(part, False, len(part) < len(clip))
        parts.append(part * sound["volume"])
    mixed = numpy.zeros((max(len(part) for part in parts), 2), dtype=numpy.float32)
    for part in parts:
        mixed[:len(part)] += part
    return numpy.clip(mixed, -1, 1, out=mixed)


class Speaker:
    """The audio output, open for the whole sitting. get_time is the clock
    everything here is told and tells times on."""

    def __init__(self, get_time, audio=None, get_audio_time=None):
        if audio is None:
            try:
                from psychtoolbox import GetSecs, audio
            except Exception as error:
                raise SoundError(f"this Python has no PsychToolbox audio ({error})")
            get_audio_time = GetSecs
        try:
            self.stream = audio.Stream(mode=PLAYBACK + MASTER, latency_class=SHARED_LOW_LATENCY, freq=RATE, channels=2)
            self.stream.start(0, 0, 1)
            self.tracks = [audio.Slave(self.stream.handle, mode=PLAYBACK, channels=2) for _ in range(TRACKS)]
        except Exception as error:
            raise SoundError(f"could not open the audio output ({error})")
        # Both clocks run at the same rate; only their zeros differ.
        self.offset = get_audio_time() - get_time()
        self.clips = {}
        self.next = 0

    def load(self, plan):
        """Read every clip a plan plays, before its clock starts."""
        wanted = {sound["media"] for segment in plan["segments"] for sound in segment.get("sounds") or [] if sound["kind"] == "file"}
        self.clips = {sha: self.clips[sha] if sha in self.clips else read_clip(plan["_media_paths"][sha]) for sha in wanted}

    def prepare(self, sounds, seconds=None):
        """A Cue ready to start."""
        track = self.tracks[self.next]
        self.next = (self.next + 1) % len(self.tracks)
        track.stop(block_until_stopped=0)
        track.fill_buffer(mix(sounds, self.clips, seconds))
        return Cue(track, self.offset)

    def close(self):
        for track in self.tracks:
            track.close()
        self.stream.close()


class Cue:
    """One segment's sound."""

    def __init__(self, track, offset):
        self.track = track
        self.offset = offset
        self.asked = False
        self.wanted = 0

    def start(self, at=None):
        """Start at this time, or now."""
        self.asked = True
        self.wanted = 0 if at is None else at + self.offset
        self.track.start(repetitions=1, when=self.wanted)

    def started_at(self):
        """When the first sample went out, by PsychToolbox's account of the
        sound hardware, or None if that has not happened."""
        if not self.asked:
            return None
        started = self.track.status["StartTime"]
        # Earlier than asked for is what the track played last time.
        return started - self.offset if started and started >= self.wanted - 0.001 else None

    def stop(self):
        # Without waiting for the hardware, which could cost a frame.
        self.track.stop(block_until_stopped=0)
