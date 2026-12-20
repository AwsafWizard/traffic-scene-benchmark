"""Builds every split in splits/ from the questions and the published model outputs.

  python code/make_splits.py            # print each split's size and the models' accuracy on it
  python code/make_splits.py --write    # (re)write splits/*.txt

Plain splits come from the questions alone (type, status, set). The hard_* splits leave out the
questions the published models find easy, judged by their answers in model_outputs/. Only the ten
published models count (config/models.json), so adding your own outputs doesn't move the splits.

The "fewest questions" splits take questions out in one fixed order, most models right first,
ties broken by "both frontier models right" first, then dataset order. For the models' mean that
is the fewest possible; for "every model" it is a greedy answer, not a proven minimum.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dhakavqa import ROOT, is_right, load_outputs, load_questions  # noqa: E402


def plain_splits(questions):
    mcq = [q for q in questions if q["type"] == "mcq"]
    free = [q for q in questions if q["type"] == "free_text"]
    ids = lambda qs: [q["id"] for q in qs]
    return {
        "mcq_all": ids(mcq),
        "mcq_accepted": ids(q for q in mcq if q["status"] == "accepted"),
        "mcq_not_accepted": ids(q for q in mcq if q["status"] != "accepted"),
        **{f"{s}_mcq": ids(q for q in mcq if q["set"] == s) for s in sorted({q["set"] for q in mcq})},
        "free_text_all": ids(free),
        "free_text_accepted": ids(q for q in free if q["status"] == "accepted"),
    }


def hard_splits(questions, outputs, models, proprietary, base):
    """Every hard split, as lists of question ids, from the questions in `base` (a list of ids)."""
    by_id = {q["id"]: q for q in questions}
    right = {m: [bool(is_right(by_id[i], outputs[m][i])) for i in base] for m in models}
    n_right = [sum(right[m][k] for m in models) for k in range(len(base))]
    hits = {m: sum(right[m]) for m in models}
    frontier = sorted(models, key=lambda m: -hits[m])[:2]
    both = [all(right[m][k] for m in frontier) for k in range(len(base))]
    keep = lambda pred: [i for k, i in enumerate(base) if pred(k)]
    order = sorted(range(len(base)), key=lambda k: (-n_right[k], -both[k]))

    def fewest(met):
        """Leave out questions in `order` until met(hits per model, questions kept) holds."""
        h, gone = dict(hits), 0
        while gone < len(order) and not met(h, len(base) - gone):
            for m in models:
                h[m] -= right[m][order[gone]]
            gone += 1
        return gone

    def without(n_gone):
        gone = set(order[:n_gone])
        return keep(lambda k: k not in gone)

    # Whole numbers only, so "under 60%" and "at most 65%" are exact.
    mean_under_65 = fewest(lambda h, n: sum(h.values()) * 100 < 65 * len(models) * n)
    every_max_65 = fewest(lambda h, n: all(v * 100 <= 65 * n for v in h.values()))
    every_under_60 = fewest(lambda h, n: all(v * 100 < 60 * n for v in h.values()))
    return frontier, {
        "hard_no_all_right": keep(lambda k: n_right[k] < len(models)),
        "hard_no_proprietary_all_right": keep(lambda k: not all(right[m][k] for m in proprietary)),
        "hard_no_frontier_both_right": keep(lambda k: not both[k]),
        "hard_mean_under65": without(mean_under_65),
        "hard_every_max65": without(every_max_65),
        "hard_every_under60": without(every_under_60),
        "hard_every_under60_minus90": without(min(len(order), every_under_60 + 90)),
    }


def build(root=ROOT):
    questions = load_questions(root)
    published = json.load(open(os.path.join(root, "config", "models.json")))
    models = [m["slug"] for m in published]
    proprietary = [m["slug"] for m in published if m["tier"].startswith("proprietary")]
    outputs = load_outputs(root=root)
    splits = plain_splits(questions)
    # The hard splits use only the questions every published model answered.
    base = [i for i in splits["mcq_all"] if all(i in outputs[m] for m in models)]
    frontier, hard = hard_splits(questions, outputs, models, proprietary, base)
    return questions, outputs, models, frontier, {**splits, **hard}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--write", action="store_true", help="write splits/*.txt")
    args = ap.parse_args()
    questions, outputs, models, frontier, splits = build()
    by_id = {q["id"]: q for q in questions}
    print(f"Frontier (two best on mcq_all): {', '.join(frontier)}")
    for name, ids in splits.items():
        mcq = [i for i in ids if by_id[i]["type"] == "mcq"]
        ran = {m: [i for i in mcq if i in outputs[m]] for m in models}
        accs = [sum(bool(is_right(by_id[i], outputs[m][i])) for i in ran[m]) / len(ran[m]) for m in models if ran[m]]
        extra = f"  models' mean {sum(accs) / len(accs):.1%}, best {max(accs):.1%}" if accs else ""
        print(f"{name:30} {len(ids):5}{extra}")
        if args.write:
            with open(os.path.join(ROOT, "splits", f"{name}.txt"), "w") as f:
                f.write("".join(f"{i}\n" for i in ids))


if __name__ == "__main__":
    main()
