"""What a sound is, read from its bytes -- never from its name or from a
Content-Type somebody sent.

One format is kept: 16-bit PCM WAV at 48 kHz, mono or stereo. The designer
converts whatever the browser can decode (static/js/sound.js) before it
uploads, so the browser player and PsychoPy play the same samples and neither
has to resample or decompress in the middle of a run.
"""
from __future__ import annotations

import io
import wave
from dataclasses import dataclass

MIME = "audio/wav"
EXT = "wav"
RATE = 48_000
SAMPLE_BYTES = 2


class BadSoundError(ValueError):
    pass


@dataclass(frozen=True)
class SoundInfo:
    mime: str
    ext: str
    seconds: float
    rate: int
    channels: int


def is_wav(data: bytes) -> bool:
    """WebP pictures are RIFF files too, so both marks have to be there."""
    return data[:4] == b"RIFF" and data[8:12] == b"WAVE"


def inspect(data: bytes) -> SoundInfo:
    try:
        with wave.open(io.BytesIO(data)) as sound:
            channels, width, rate, frames = sound.getnchannels(), sound.getsampwidth(), sound.getframerate(), sound.getnframes()
            if width != SAMPLE_BYTES or rate != RATE or channels not in (1, 2):
                raise BadSoundError("a sound must be 16-bit PCM WAV at 48 kHz, mono or stereo (the Library screen converts others)")
            if frames < 1:
                raise BadSoundError("the sound is empty")
            # The header only claims a length; the samples have to be there.
            if len(sound.readframes(frames)) != frames * channels * width:
                raise BadSoundError("the sound is cut short")
    except BadSoundError:
        raise
    except (wave.Error, EOFError, ValueError):
        raise BadSoundError("that is not a sound this app can use (16-bit PCM WAV at 48 kHz)") from None
    return SoundInfo(mime=MIME, ext=EXT, seconds=round(frames / rate, 4), rate=rate, channels=channels)
