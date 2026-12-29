"""Grade the chatbot: send everyday requests to the live AI and check the deals it writes.

    python3 evals/run.py                      # the live app
    python3 evals/run.py http://localhost:8787  # your own copy

Each case says what the finished deal must contain. The AI's sentence goes through the same
checker the app uses (src/parse.js), so this grades the two of them together.
Standard library only. Needs Node for the checker.
"""
import json
import pathlib
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).parent


def ask(base, message):
    body = json.dumps({"message": message}).encode()
    request = urllib.request.Request(f"{base}/api/aiai", body, {"content-type": "application/json", "user-agent": "aiai-evals", "origin": base})
    for wait in (15, 30, 60):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code != 429:
                return {"error": f"HTTP {error.code}: {error.read()[:200]!r}"}
            time.sleep(wait)
    return {"error": "rate limited"}


def check(sentence):
    out = subprocess.run(["node", HERE / "parse.js"], input=sentence, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def problems(answer, want):
    """Everything wrong with one answer. An empty list is a pass."""
    if "error" in answer:
        return [answer["error"]]
    if want.get("refuses"):
        return [f"wrote a deal it should have declined: {answer['deal']}"] if answer["deal"] else []
    if not answer["deal"]:
        return [f"no deal, only: {answer['reply']}"]
    result = check(answer["deal"])
    deal = result["deal"] or {}
    if result["errors"]:
        return ["checker refused: " + " ".join(result["errors"])]
    found = []
    for key, expected in want.items():
        if key == "asks":
            actual, expected = bool(result["asks"]), True
        elif key == "amounts":
            actual = [step["amount"] for step in deal.get("milestones", [])]
        elif key == "shares":
            actual = [share["share"] for share in deal.get("shares", [])]
        else:
            actual = deal.get(key)
        if actual != expected:
            found.append(f"{key}: wanted {expected}, got {actual}")
    return found


def main():
    base = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "https://aiai.jameskaholau.com"
    cases = [json.loads(line) for line in (HERE / "cases.jsonl").read_text().splitlines() if line.strip()]
    passed = 0
    for case in cases:
        answer = ask(base, case["say"])
        wrong = problems(answer, case["want"])
        passed += not wrong
        print(("pass  " if not wrong else "FAIL  ") + case["say"])
        print("      -> " + (answer.get("deal") or answer.get("reply") or answer.get("error", "")))
        for line in wrong:
            print("         " + line)
        time.sleep(4)
    print(f"\n{passed} of {len(cases)} passed")
    sys.exit(passed < len(cases) * 0.85)


if __name__ == "__main__":
    main()
