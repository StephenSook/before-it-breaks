"""Independent verdict for the recorded reads. No engine or fixture imports."""

from hashlib import sha256
import json
import re

OLD = ("old", "old2", "old3")
NEW = ("new", "new2")
IDENTITY = ("attemptId", "who", "argsSha256", "now", "seed")


def ordered(value):
    """Only object keys commute. Never sort a returned list."""
    match value:
        case ["o", list(fields)]:
            pairs = sorted(fields, key=lambda pair: pair[0].encode("utf-8"))
            if len({k for k, _ in pairs}) == len(pairs):
                return ["o", [[k, ordered(v)] for k, v in pairs]]
        case ["a", list(items)]:
            return ["a", [ordered(item) for item in items]]
        case ["n", str(number)]:
            if re.fullmatch(r"-?\d+", number) and abs(int(number)) > 2**53 - 1:
                raise ValueError("Integer outside the exact range")
            return value
        case ["s" | "d", str()] | ["b", bool()] | ["z" | "u"]:
            return value
    raise ValueError("Cannot compare this answer")


def valid_answer(read):
    digest = read.get("answerSha256", "")
    if not re.fullmatch("[a-f0-9]{64}", digest):
        return False
    if "answerText" not in read:
        return True
    try:
        value = ordered(json.loads(read["answerText"]))
        text = json.dumps(value, separators=(",", ":"), ensure_ascii=False)
        return sha256(text.encode("utf-8")).hexdigest() == digest
    except (ValueError, TypeError, IndexError, AttributeError):
        return False


def bound(read, pins):
    if any(read[k] != pins[k] for k in IDENTITY):
        return False
    if read["which"] in OLD:
        return read["executedSha256"] == pins["oldExecutedSha256"]
    return (read["executedSha256"] == pins["newExecutedSha256"]
            and read.get("patchSha256") == pins["patchSha256"])


def right_question(read, pins):
    old = read["which"] in OLD
    return (read["usedOld"] == old and read["usedNew"] != old
            and set(read["targetsSha256"]) == {pins["targetSha256"]})


def failed(read):
    return read["state"] != "ok" or read["failures"] or read["refusals"]


def control_state(pins, runs):
    controls = [r for r in runs if r["which"] == "control"]
    if not controls:
        return "not-run"
    new = [r for r in runs if r["which"] == "new"]
    if len(new) != 1 or not pins["mustCatch"]:
        return "not-caught"
    base = new[0]

    def sound(r):
        return (not failed(r) and not r["wantedWrites"] and not r["readStorage"]
                and bound(r, pins) and right_question(r, pins)
                and "notComparable" not in r and valid_answer(r))

    if not sound(base):
        return "not-caught"
    for kind in pins["mustCatch"]:
        hidden = [r for r in controls if r.get("hid", {}).get("what") == kind]
        if len(hidden) != 1:
            return "not-caught"
        test = hidden[0]
        hid = test["hid"]
        if (not sound(test) or test["answerSha256"] == base["answerSha256"]
                or not hid["inCall"] or hid["tried"] < 1
                or hid["role"] not in ("new-call", "count-call")):
            return "not-caught"
        if kind == "item":
            if test["items"] >= base["items"]:
                return "not-caught"
        elif "jiraTotal" not in test or test["jiraTotal"] >= base.get("jiraTotal", 0):
            return "not-caught"
    return "caught"


def reason(pins, needs, reads, walk, control):
    # The first matching row decides, even when several things went wrong.
    if pins["unread"] or not pins["mustCatch"] or "" in pins.values():
        return "not-pinned"
    labels = [r["which"] for r in reads]
    if any(labels.count(w) != 1 for w in (*OLD, "new")) or labels.count("new2") > 1:
        return "read-missing"
    for r in reads:
        if r["state"] == "cut" or not bound(r, pins):
            return "read-missing"
        if r["state"] == "ok" and "notComparable" not in r and not valid_answer(r):
            return "read-missing"
    if any(r["wantedWrites"] for r in reads):
        return "tried-to-change-jira"
    if any(r["readStorage"] for r in reads):
        return "reads-saved-settings"
    if any(f["role"] == "old-call" and f["status"] == 410
           for r in reads for f in r["failures"]):
        return "old-call-gone"
    if any(map(failed, reads)):
        return "read-failed"
    if not all(right_question(r, pins) for r in reads):
        return "wrong-question"
    if any("notComparable" in r for r in reads):
        return "not-comparable"

    old = [r for r in reads if r["which"] in OLD]
    new = [r for r in reads if r["which"] in NEW]
    original = {r["answerSha256"] for r in old}
    if len(original) != 1:
        return "data-moved"
    if pins["holdsTotal"]:
        if (not walk or any(walk[k] != pins[k] for k in ("attemptId", "who", "targetSha256"))
                or walk["failures"] or walk["ended"] not in ("isLast", "empty-page")
                or walk["uniqueIds"] != walk["items"] or any("jiraTotal" not in r for r in old)):
            return "our-count-failed"
        if any(r["jiraTotal"] != walk["uniqueIds"] for r in old):
            return "our-count-disagrees"

    repaired = {r["answerSha256"] for r in new}
    if repaired == original:
        required = set(needs) | {"not-empty"}
        if any(not required.issubset(r["covers"]) or not (r["items"] or r.get("jiraTotal"))
               for r in old):
            return "need-not-tested"
        evidence = "items" if "item" in pins["mustCatch"] else "jiraTotal"
        if any("not-empty" not in r["covers"] or not r.get(evidence) for r in new):
            return "need-not-tested"
        return "same" if control == "caught" else "control-not-caught"
    if len(new) == 2 and len(repaired) == 1:
        return "different-twice"
    return "difference-not-repeated"


def verdict(pins, needs, runs, walk=None):
    reads = [r for r in runs if r["which"] in OLD + NEW]
    control = control_state(pins, runs)
    why = reason(pins, needs, reads, walk, control)
    cautions = []
    if any(r["codeAskedAs"] != "user" for r in reads):
        cautions.append("asked-as-you-not-as-the-app")
    if any(r["which"] in NEW and r["usedCount"] for r in reads):
        cautions.append("count-is-approximate")
    if pins["scope"] == "call":
        cautions.append("call-only")
    result = {"same": "SAME", "different-twice": "DIFFERENT"}.get(why, "NOT PROVEN")
    return dict(result=result, reason=why, control=control, cautions=cautions)
