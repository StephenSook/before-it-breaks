"""Check the written verdict table before comparing any generated reads."""

from copy import deepcopy
from hashlib import sha256
import json
import random
import subprocess
import unittest
from pathlib import Path

from verdict import verdict

ROOT = Path(__file__).resolve().parents[2]
GOLDEN = json.loads((ROOT / "tests/golden/verdicts.json").read_text(encoding="utf-8"))


SEED = 0xB1B


def answer(read, number):
    text = json.dumps(["n", str(number)], separators=(",", ":"))
    read.update(answerText=text, answerSha256=sha256(text.encode()).hexdigest())


def generate(index):
    # Each case can be replayed alone, regardless of test order.
    rng = random.Random(SEED + index)
    # Start from valid layouts for both controls, lists only and totals only.
    row = deepcopy(rng.choice([GOLDEN[i] for i in (0, 3, 5, 6)]))
    pins, runs, walk = row["pins"], row["runs"], row["walk"]
    pins.update(scope=rng.choice(["code", "call"]), seed=rng.getrandbits(31))
    value = rng.randrange(1, 2**40)
    controls = [r for r in runs if r["which"] == "control"]
    old = [r for r in runs if r["which"].startswith("old")]
    new = next(r for r in runs if r["which"] == "new")
    for r in runs:
        r["seed"] = pins["seed"]
        answer(r, value - 1 if r in controls else value)
        if rng.randrange(5) == 0:
            r.pop("answerText")
    if rng.randrange(4) == 0:
        rng.choice([*old, new])["codeAskedAs"] = rng.choice(["app", "both"])
    if rng.randrange(3) == 0:
        answer(new, value + 1)
    if rng.randrange(2):
        repeat = deepcopy(new)
        repeat["which"] = "new2"
        if rng.randrange(4) == 0:
            answer(repeat, value + rng.choice([0, 2]))
        runs.append(repeat)

    # Include clean cases, isolated faults and collisions between different rows.
    for fault in rng.sample(range(24), rng.choice([0, 1, 1, 2, 3])):
        read = rng.choice([*old, new])
        hidden = rng.choice(controls)
        match fault:
            case 0:
                pins["unread"] = 1
            case 1:
                runs.append(deepcopy(rng.choice(old)))
            case 2:
                read["state"] = "cut"
            case 3:
                read[rng.choice(["seed", "now"])] += 1
            case 4:
                read["executedSha256"] = "0" * 64
            case 5:
                read["answerText"] = '["z"]'
            case 6:
                read["wantedWrites"] = [dict(method="PUT", path="/x", bodySha256="0" * 64)]
            case 7:
                read["readStorage"] = True
            case 8:
                read["failures"] = [dict(role="old-call", path="/x", status=410, kind="status")]
            case 9:
                read["failures"] = [dict(role="other", path="/x", status=200, kind="bad-body")]
            case 10:
                read["targetsSha256"].append("1" * 64)
            case 11:
                read.pop("answerSha256", None)
                read.update(answerText='["x","Map"]', notComparable="Map")
            case 12:
                answer(rng.choice(old), value + 3)
            case 13 if walk:
                walk["ended"] = rng.choice(["empty-page", "cut", "no-token", "isLast"])
            case 14 if walk:
                walk[rng.choice(["attemptId", "who", "targetSha256"])] = "2" * 64
            case 15 if walk:
                walk[rng.choice(["items", "failures"])] += 1
            case 16 if walk:
                rng.choice(old)["jiraTotal"] += 1
            case 17:
                read["covers"] = []
            case 18:
                runs.remove(hidden)
            case 19:
                hidden["hid"]["tried"] = 0
            case 20:
                answer(hidden, value)
            case 21:
                hidden["items"] = new["items"]
                if "jiraTotal" in new:
                    hidden["jiraTotal"] = new["jiraTotal"]
            case 22:
                hidden["patchSha256"] = "3" * 64
            case 23:
                read["state"] = "error"
    rng.shuffle(runs)
    return dict(pins=pins, runs=runs, needs=row["needs"], walk=walk)


class Golden(unittest.TestCase):
    def check(self, row):
        self.assertEqual(verdict(row["pins"], row["needs"], row["runs"], row["walk"]),
                         row["want"], row["name"])


class Rust(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        subprocess.run(["node", "scripts/build-app.mjs", "--only", "engine"], cwd=ROOT, check=True)
        cls.engine = subprocess.Popen(
            ["node", "--experimental-strip-types", "tests/oracle/engine.mjs"],
            cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE, encoding="utf-8",
        )
        cls.addClassCleanup(cls.close_engine)

    @classmethod
    def close_engine(cls):
        with cls.engine as process:
            process.stdin.close()
            if process.wait() != 0:
                raise RuntimeError("Rust verdict process failed")

    def check(self, index):
        case = generate(index)
        expected = verdict(**case)
        self.engine.stdin.write(json.dumps(case) + "\n")
        self.engine.stdin.flush()
        result = json.loads(self.engine.stdout.readline())
        self.assertEqual({k: result[k] for k in expected}, expected, f"seed {SEED + index}")
        self.assertEqual(result["scope"], case["pins"]["scope"])
        self.assertTrue(result["say"].strip())


# Give each comparison its own name and count in the gate's unittest report.
for row in GOLDEN:
    setattr(Golden, "test_" + row["id"], lambda self, row=row: self.check(row))
for i in range(16_384):
    setattr(Rust, f"test_{i:05}", lambda self, i=i: self.check(i))
