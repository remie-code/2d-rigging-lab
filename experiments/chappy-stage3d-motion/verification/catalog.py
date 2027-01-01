"""Cross-check the 63 actual choices against Unity and the read-only W5 receiver."""
import json
import sys
import uuid

sys.dont_write_bytecode = True
from acting import BASE, measure


def inspect(root):
    build = json.loads((root / "build.json").read_text())
    assert build["mode"] == "--live" and build["wave"] == "w5"
    takes = json.loads((BASE / "experiments/chappy-stage3d-motion/catalog/takes.json").read_text(encoding="utf8"))
    report, captures, rows = measure(root, takes)
    assert len(takes) == len({r["id"] for r in takes}) == 52
    neutral = {key.split("/")[-1][:-5] for key in build["hashes"] if key.startswith("stage3d-motions/neutral/")}
    assert len(neutral) == 22
    assert all(not row[k] or row[k] in neutral for row in rows for k in ("poseId", "gestureId"))
    first = captures[0]["unixMs"]
    plays = report["plays"]
    # A sustained pose is masked during speech, then restored after releaseCurrent.
    starts = [p["startMs"] for p in plays if p["sectionIndex"] == 0]
    ends = [p["lastMs"] for p in plays if p["sectionIndex"] == 8]
    windows = [(0, starts[0]), *zip(ends, starts[1:] + [report["durationMs"]])]
    restored = []
    for begin, end in windows:
        poses = [r["poseId"] for r in rows if begin < r["unixMs"]-first < end and r["poseId"]]
        assert poses, (begin, end)
        restored.append(dict(fromMs=begin, toMs=end, samples=len(poses), poses=sorted(set(poses))))
    switches = [b["startMs"]-a["startMs"] for a,b in zip(plays,plays[1:]) if b["sectionIndex"]]
    assert len(switches) == 56
    # Inspect the actual row order, including samples outside both active clips.
    first_row, last_row = {}, {}
    for index, row in enumerate(rows):
        seq = row["playSeq"]
        first_row.setdefault(seq, index)
        last_row[seq] = index
    gaps = []
    for current, following in zip(plays, plays[1:]):
        if following["sectionIndex"]:
            clip = build["clips"][current["clip"]]
            # Include the inter-frame gap to avoid counting natural completion as an interruption.
            end = current["clipMs"][1] + following["startMs"] - current["lastMs"]
            assert end < clip["durationMs"], (current, following)
            current["remainingAtSwitchMs"] = clip["durationMs"] - end
            left, right = last_row[current["seq"]], first_row[following["seq"]]
            assert left < right
            if right > left + 1:
                assert all(not r["playSeq"] and not r["clipId"] for r in rows[left+1:right])
                fields = ("playSeq", "frameSeq", "clipId", "poseId", "gestureId", "contact",
                          "footSlipMm", "hipsStepDeg", "chestStepDeg", "headStepDeg",
                          "armStepDeg", "fingerStepDeg")
                gaps.append(dict(previous=current["seq"], following=following["seq"],
                                 between=right-left-1, intervalMs=rows[right]["unixMs"]-rows[left]["unixMs"],
                                 samples=[dict(atMs=r["unixMs"]-first, **{k:r[k] for k in fields})
                                          for r in rows[left:right+1]]))
    report.update(waiting=restored, switchesMs=switches, directSwitches=len(switches)-len(gaps),
                  switchGaps=gaps)
    return report


if __name__ == "__main__":
    assert sys.argv[2:] in ([], ["--measure"])
    folder = BASE / "apps/runtime-player/local/chappy-w5" / str(uuid.UUID(sys.argv[1]))
    result = inspect(folder)
    print(json.dumps(result), flush=True)
    if not sys.argv[2:]:
        with (folder / "report.json").open("x", encoding="utf8") as f:
            json.dump(result, f, indent=2)
    assert not result["expiredMs"] and not result["unityGapsOver250Ms"]
    polls = result["continuous"]
    assert not polls["absent"] and not polls["blank"]
    assert polls["visibleIntervals"]["maxMs"] <= 250
