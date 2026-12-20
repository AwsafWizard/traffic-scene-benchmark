"""Scores model outputs on one or more splits: accuracy, chance-adjusted accuracy and the blind
human baseline, per model.

  python code/score.py                                  # every split in splits/
  python code/score.py mcq_accepted hard_every_under60  # just these
  python code/score.py --outputs my_outputs/ --csv results.csv

Multiple-choice questions only (free-text replies are not graded). A reply with no option letter
counts as wrong. A model missing answers for some questions of a split is scored on the ones it
has, and the table says how many that is.
"""
import argparse
import csv
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dhakavqa import ROOT, chance, is_right, load_outputs, load_questions, load_split  # noqa: E402


def human(q):
    """Share of the question's blind checker answers that match the key, or None without any."""
    blind = [b["choice"] for b in q["blind_answers"] if b["choice"] is not None]
    return sum(c == q["answer"] for c in blind) / len(blind) if blind else None


def score(questions, outputs, ids):
    by_id = {q["id"]: q for q in questions}
    qs = [by_id[i] for i in ids if by_id[i]["type"] == "mcq"]
    if not qs:
        return []
    rows = []
    for name, answers in outputs.items():
        have = [q for q in qs if q["id"] in answers]
        if not have:
            continue
        acc = sum(bool(is_right(q, answers[q["id"]])) for q in have) / len(have)
        c = sum(chance(q) for q in have) / len(have)
        rows.append({
            "model": name, "n": len(have), "of": len(qs), "accuracy": acc, "chance": c,
            "chance_adjusted": (acc - c) / (1 - c),
            "no_letter": sum(answers[q["id"]].get("chosen_option") is None for q in have),
        })
    rows.sort(key=lambda r: -r["accuracy"])
    hs = [(human(q), chance(q)) for q in qs if human(q) is not None]
    if hs:
        acc, c = sum(h for h, _ in hs) / len(hs), sum(c for _, c in hs) / len(hs)
        rows.append({"model": "human (blind checkers)", "n": len(hs), "of": len(qs), "accuracy": acc, "chance": c,
                     "chance_adjusted": (acc - c) / (1 - c), "no_letter": ""})
    return rows


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("splits", nargs="*", help="split names or paths (default: every file in splits/)")
    ap.add_argument("--outputs", help="folder of <model>.jsonl files (default model_outputs/)")
    ap.add_argument("--csv", help="also write every row to this CSV file")
    args = ap.parse_args()
    questions = load_questions()
    outputs = load_outputs(args.outputs)
    names = args.splits or sorted(f[:-4] for f in os.listdir(os.path.join(ROOT, "splits")) if f.endswith(".txt"))
    table = []
    for name in names:
        ids = load_split(name)
        rows = score(questions, outputs, ids)
        if not rows:
            continue
        mcq = [q for q in questions if q["id"] in set(ids) and q["type"] == "mcq"]
        print(f"\n{name}: {len(mcq)} multiple-choice questions, chance {sum(chance(q) for q in mcq) / len(mcq):.1%}")
        print(f"  {'model':28} {'accuracy':>9} {'above chance':>13} {'answered':>9} {'no letter':>9}")
        for r in rows:
            print(f"  {r['model']:28} {r['accuracy']:9.1%} {r['chance_adjusted']:13.1%} {r['n']:9} {r['no_letter']:>9}")
        table += [{"split": name, **r} for r in rows]
    if args.csv:
        with open(args.csv, "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=["split", "model", "n", "of", "accuracy", "chance", "chance_adjusted", "no_letter"])
            w.writeheader()
            for r in table:
                w.writerow({k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items()})


if __name__ == "__main__":
    main()
