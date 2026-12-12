"""Per-model summary of benchmark runs: python3 -I scripts/bench/summary.py ../benchmark-v0.1

Takes the latest line per (model, question) from runs/*.jsonl. Chance-adjusted
accuracy = (acc - chance) / (1 - chance), chance = mean of 1/#options.
"""
import collections
import glob
import json
import os
import sys

root = sys.argv[1]
questions = {}
with open(os.path.join(root, "questions.raw.jsonl")) as f:
    for line in f:
        q = json.loads(line)
        questions[q["id"]] = q

print(f"{'model':<22}{'n':>5}{'acc':>7}{'adj':>7}{'err':>5}{'noltr':>6}{'tok_in':>8}{'tok_out':>8}{'cost$':>8}{'sec':>6}  providers")
for path in sorted(glob.glob(os.path.join(root, "runs", "*.jsonl"))):
    latest = {}
    with open(path) as f:
        for line in f:
            a = json.loads(line)
            latest[a["question_id"]] = a
    rows = list(latest.values())
    n = len(rows)
    if not n:
        continue
    acc = sum(a["correct"] for a in rows) / n
    chance = sum(1 / len(questions[a["question_id"]]["options"]) for a in rows) / n
    errors = sum(1 for a in rows if a["error"] and a["error"] != "no-letter")
    no_letter = sum(1 for a in rows if a["error"] == "no-letter")
    mean = lambda k: sum(a[k] or 0 for a in rows) / n
    cost = sum(a["cost"] or 0 for a in rows)
    providers = collections.Counter(a["provider"] for a in rows)
    print(f"{rows[0]['model']:<22}{n:>5}{acc:>7.1%}{(acc - chance) / (1 - chance):>7.1%}{errors:>5}{no_letter:>6}"
          f"{mean('tokens_in'):>8.0f}{mean('tokens_out'):>8.0f}{cost:>8.3f}{mean('latency_ms') / 1000:>6.1f}  {dict(providers)}")
