"""Read text from stdin and write it as a WAV file with Kokoro TTS: Novak's engine and voice.

Run with Novak's Python (it has kokoro-onnx and the model files):
    <voice-claude>/.venv/Scripts/python.exe tools/kokoro_tts.py --novak <voice-claude> --out x.wav < script.txt

It reuses voice-claude's own KokoroVoice (desk/tts.py), so the voice, model files and settings
stay in one place. Paragraphs (blank lines) get a longer pause than sentences.
Free and local: no network, nothing leaves the PC.
"""

from __future__ import annotations

import argparse
import sys
import wave
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--novak", required=True, help="path to the voice-claude repo")
    ap.add_argument("--out", required=True, help="WAV file to write")
    ap.add_argument("--voice", default="bm_george")
    ap.add_argument("--speed", type=float, default=1.0)
    args = ap.parse_args()

    sys.path.insert(0, str(Path(args.novak).resolve()))
    import numpy as np
    from desk.tts import KokoroVoice, sentences

    text = sys.stdin.buffer.read().decode("utf-8")
    paragraphs = [p.strip() for p in text.replace("\r\n", "\n").split("\n\n") if p.strip()]
    if not paragraphs:
        print("empty script", file=sys.stderr)
        return 2

    voice = KokoroVoice(voice=args.voice, speed=args.speed)
    chunks, rate = [], None
    for i, para in enumerate(paragraphs):
        for s in sentences(para):
            audio, r = voice._synth_one(s)
            rate = rate or r
            chunks.append(audio)
            chunks.append(np.zeros(int(r * 0.22), dtype=np.float32))
        if i < len(paragraphs) - 1:
            chunks.append(np.zeros(int(rate * 0.55), dtype=np.float32))
        print(f"paragraph {i + 1}/{len(paragraphs)}", file=sys.stderr, flush=True)

    pcm = (np.clip(np.concatenate(chunks), -1.0, 1.0) * 32767).astype("<i2")
    with wave.open(args.out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    print(f"wrote {args.out}: {pcm.size / rate:.1f}s", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
