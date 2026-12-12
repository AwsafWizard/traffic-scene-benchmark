"""Benchmark results as markdown: python3 -I scripts/bench/analyze.py ../benchmark-v0.1 > ../benchmark-v0.1/results.md

Latest answer per (model, question). No-letter replies count as wrong. 95% CIs are a
bootstrap over images (questions on one image move together). Chance-adjusted
accuracy = (acc - chance) / (1 - chance), chance = 1/#options per question.
Human = checkers' blind answers, on the questions that have them (consensus and inferential only).
"""
import collections
import glob
import json
import os
import random
import sys

root = sys.argv[1]
qs = {}
with open(os.path.join(root, "questions.raw.jsonl")) as f:
    for line in f:
        q = json.loads(line)
        qs[q["id"]] = q
roster = json.load(open(os.path.join(root, "models.json")))
names = {m["slug"]: m["name"] for m in roster}
tiers = {m["slug"]: m["tier"] for m in roster}

answers = {}  # slug -> {qid: correct}
meta = {}
for path in glob.glob(os.path.join(root, "runs", "*.jsonl")):
    latest = {}
    with open(path) as f:
        for line in f:
            a = json.loads(line)
            latest[a["question_id"]] = a
    slug = os.path.basename(path)[:-6]
    answers[slug] = {k: bool(a["correct"]) for k, a in latest.items()}
    meta[slug] = {
        "no_answer": sum(a["error"] == "no-letter" for a in latest.values()),
        "errors": sum(bool(a["error"]) and a["error"] != "no-letter" for a in latest.values()),
        "cost": sum(a["cost"] or 0 for a in latest.values()),
        "out": sum(a["tokens_out"] or 0 for a in latest.values()) / len(latest),
    }
    assert set(latest) == set(qs), f"{slug}: {len(latest)} of {len(qs)} answered"

# Human: mean over each question's blind answers.
human = {}
for qid, q in qs.items():
    blind = [b["blind_choice"] for b in q["blind_answers"] if b["blind_choice"]]
    if blind:
        human[qid] = sum(b == q["correct_option"] for b in blind) / len(blind)

by_image = collections.defaultdict(list)
for qid, q in qs.items():
    by_image[q["image_id"]].append(qid)
images = list(by_image)
rng = random.Random(0)
boots = [[qid for img in (rng.choice(images) for _ in images) for qid in by_image[img]] for _ in range(1000)]


def acc(scores, ids):
    ids = [i for i in ids if i in scores]
    return sum(scores[i] for i in ids) / len(ids) if ids else float("nan")


def pct(x):
    return "—" if x != x else f"{x:.0%}"


def ci(scores):
    vals = sorted(acc(scores, b) for b in boots)
    return vals[25], vals[974]


def chance(ids):
    return sum(1 / len(qs[i]["options"]) for i in ids) / len(ids)


def adj(a, ids):
    c = chance(ids)
    return (a - c) / (1 - c)


tier_order = ["proprietary-fast", "proprietary-reasoning", "open-small", "open-large", "open-reasoning"]
order = sorted(answers, key=lambda s: (tier_order.index(tiers[s]), -acc(answers[s], qs)))
all_ids = list(qs)
hum_ids = list(human)

print(f"# DhakaDrive-VQA results ({os.path.basename(os.path.abspath(root))})\n")
print(f"{len(qs)} MCQs on {len(images)} images; chance level {chance(all_ids):.1%}. "
      f"Human baseline on the {len(hum_ids)} questions with blind checker answers.\n")
print("## Overall\n")
print("| Model | Tier | Accuracy | 95% CI | Chance-adj. | On human subset | No answer | Avg out tokens | Cost |")
print("|---|---|---|---|---|---|---|---|---|")
for s in order:
    a = acc(answers[s], all_ids)
    lo, hi = ci(answers[s])
    print(f"| {names[s]} | {tiers[s]} | {a:.1%} | {lo:.1%}–{hi:.1%} | {adj(a, all_ids):.1%} | "
          f"{acc(answers[s], hum_ids):.1%} | {meta[s]['no_answer']} | {meta[s]['out']:.0f} | ${meta[s]['cost']:.2f} |")
h = sum(human.values()) / len(human)
print(f"| **Human (blind checkers)** | — | — | — | {adj(h, hum_ids):.1%} (on its subset) | **{h:.1%}** | — | — | — |")
print(f"\nTotal API cost: ${sum(m['cost'] for m in meta.values()):.2f}\n")


def table(title, key, labels=None):
    groups = collections.defaultdict(list)
    for qid, q in qs.items():
        groups[key(q)].append(qid)
    cols = sorted(groups)
    print(f"## {title}\n")
    print("| Model | " + " | ".join(f"{labels.get(c, c) if labels else c} (n={len(groups[c])})" for c in cols) + " |")
    print("|---|" + "---|" * len(cols))
    for s in order:
        print(f"| {names[s]} | " + " | ".join(pct(acc(answers[s], groups[c])) for c in cols) + " |")
    print("| Human | " + " | ".join(pct(acc(human, groups[c])) for c in cols) + " |")
    print("| Chance | " + " | ".join(pct(chance(groups[c])) for c in cols) + " |\n")


cats = {q["category"]: q["category_name"] for q in qs.values()}
table("By category", lambda q: q["category"], {c: f"{c}. {n.split(' (')[0]}" for c, n in cats.items()})
table("By verifiability", lambda q: q["verifiability"], {"V": "Verifiable", "C": "Consensus", "I": "Inferential"})
table("By number of options", lambda q: len(q["options"]))
table("By time of day", lambda q: (q["tags"].get("Time of day") or ["untagged"])[0])
table("By view", lambda q: (q["tags"].get("View") or ["untagged"])[0])
