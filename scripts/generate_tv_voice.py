"""Python 3.11: pip install edge-tts==7.4.3 imageio-ffmpeg
Run python scripts/generate_tv_voice.py [--force]. Only fixed phrases go to TTS.
"""
import asyncio
import math
import string
import subprocess
import sys
from array import array
from pathlib import Path

import edge_tts
from imageio_ffmpeg import get_ffmpeg_exe

ROOT = Path(__file__).resolve().parents[1] / "frontend/public/audio/voice"
VOICES = {"kk": "kk-KZ-AigulNeural", "ru": "ru-RU-SvetlanaNeural"}
PHRASES = {
    "kk": ["Талон нөмірі", "кабинетке өтіңіз", "терезеге өтіңіз"],
    "ru": ["Талон номер", "пройдите в кабинет", "пройдите к окну"],
}
LETTERS = "а бэ цэ дэ е эф гэ аш и джей ка эль эм эн о пэ ку эр эс тэ у вэ дубль-вэ икс игрек зэт".split()
NUMBERS = {
    "kk": ("нөл бір екі үш төрт бес алты жеті сегіз тоғыз он он_бір он_екі он_үш он_төрт он_бес "
           "он_алты он_жеті он_сегіз он_тоғыз жиырма отыз қырық елу алпыс жетпіс сексен тоқсан "
           "жүз екі_жүз үш_жүз төрт_жүз бес_жүз алты_жүз жеті_жүз сегіз_жүз тоғыз_жүз"),
    "ru": ("ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать "
           "тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать "
           "двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто "
           "сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот"),
}


def encode(data, path, raw=False):
    fmt = ["-f", "s16le", "-ar", "24000", "-ac", "1"] if raw else []
    trim = "silenceremove=start_periods=1:start_threshold=-46dB:start_silence=0.025"
    filters = [] if raw else ["-af", f"{trim},areverse,{trim},areverse,apad=pad_dur=0.05"]
    tmp = path.with_suffix(".tmp")
    subprocess.run([get_ffmpeg_exe(), "-loglevel", "error", "-y", *fmt, "-i", "pipe:0", *filters,
                    "-ar", "24000", "-ac", "1", "-b:a", "48k", "-map_metadata", "-1", "-f", "mp3", str(tmp)],
                   input=data, check=True)
    if tmp.stat().st_size < 1100:
        raise ValueError(f"Short clip: {path.name}")
    tmp.replace(path)


def chime():
    def bell(t, freq):
        return math.sin(2 * math.pi * freq * t) * min(1, t * 65) * math.exp(-6*t) if t > 0 else 0
    pcm = array("h", (int(4800 * (bell(i/24000, 660) + bell(i/24000-.17, 880))) for i in range(24000)))
    if sys.byteorder != "little":
        pcm.byteswap()
    encode(pcm.tobytes(), ROOT / "chime.mp3", True)


async def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    chime()
    limit = asyncio.Semaphore(2)

    async def make(lang, name, text):
        path = ROOT / lang / f"{name}.mp3"
        if path.exists() and "--force" not in sys.argv:
            return
        async with limit:
            for attempt in range(4):
                try:
                    phrase = text.replace("_", " ")
                    if name == "Z" and lang == "ru":
                        phrase = ["Зет", "Зэт!", "Зэ́т", "Зет."][attempt]
                    reader = edge_tts.Communicate(phrase, VOICES[lang], rate="+4%")
                    data = b"".join([p["data"] async for p in reader.stream() if p["type"] == "audio"])
                    await asyncio.to_thread(encode, data, path)
                    print(lang, name, flush=True)
                    return
                except Exception:
                    if attempt == 3:
                        raise
                    await asyncio.sleep(2 ** attempt)

    tasks = []
    for lang in VOICES:
        (ROOT / lang).mkdir(exist_ok=True)
        numbers = [*range(20), *range(20, 100, 10), *range(100, 1000, 100)]
        words = dict(zip(numbers, NUMBERS[lang].split(), strict=True))
        words.update(zip(string.ascii_uppercase, LETTERS, strict=True))
        words.update(zip(["ticket", "room", "window"], PHRASES[lang], strict=True))
        tasks.extend(make(lang, key, text) for key, text in words.items())
    results = await asyncio.gather(*tasks, return_exceptions=True)
    for result in results:
        if isinstance(result, Exception):
            raise result


if __name__ == "__main__":
    asyncio.run(main())
