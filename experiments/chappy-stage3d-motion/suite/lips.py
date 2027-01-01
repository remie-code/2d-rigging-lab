"""Rebuild the four take-specific vowel controls from the original mouth envelopes."""

import json
from pathlib import Path

# Frame windows and vowels from take49/make.py and wry/build.py.
windows = {
    47: [(7, 72, "OAAIAOOEAIAOAA"), (105, 141, "IAOOAIAI"), (155, 203, "EIOUEAOEEUEU")],
    48: [(7, 45, "IUAUAOOI"), (45, 89, "OIEAAEIEUUO"), (122, 147, "IUIOE")],
    49: [(7, 47, "AEAEOAEE"), (81, 163, "AEIAOAOOOAOEIUE")],
    50: [(7, 65, "AAOIUEUAIE"), (80, 113, "AAUOAOIO"), (113, 145, "AOUIUA"), (177, 207, "IAUIUA")],
}

rows = json.loads(Path("suite/timing.json").read_text(encoding="utf8"))
for take, parts in windows.items():
    mouth = rows[take - 1]["mouth"]
    width, gain = (1, .79) if take == 49 else (.93, .82)
    folder = Path(f"take{take}")
    folder.mkdir()
    with (folder / "lips.txt").open("w", encoding="utf8") as out:
        for i in range(len(mouth)):
            values = [0.] * 5
            for start, end, phones in parts:
                if start <= i < end:
                    u = (i - start) * len(phones) / (end - start) - .5
                    level = .25 * mouth[i - 1] + .5 * mouth[i] + .25 * mouth[i + 1]
                    for j, phone in enumerate(phones):
                        values["AIUEO".index(phone)] += max(0, 1 - abs(u - j) * width) * level * gain
            print(*(f"{x:.4f}" for x in values), file=out)
