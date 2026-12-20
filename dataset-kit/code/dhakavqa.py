"""Shared pieces for DhakaDrive-VQA: loading the data, the exact prompts the models were given,
and how an answer letter is read from a reply. Standard library only.

The prompt and the letter parsing are line-for-line ports of the annotation app's own code
(src/server/models.ts), which produced every answer in model_outputs/.
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LETTERS = "ABCDE"
# JavaScript's \s and String.trim() whitespace, so parsing matches the app exactly.
JS_SPACE = "\t\n\v\f\r \u00a0\u1680" + "".join(map(chr, range(0x2000, 0x200B))) + "\u2028\u2029\u202f\u205f\u3000\ufeff"


def read_jsonl(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def load_questions(root=ROOT):
    """Every question, in the dataset's fixed order (the order the hard splits are built in)."""
    return read_jsonl(os.path.join(root, "data", "questions.jsonl"))


def load_split(name_or_path, root=ROOT):
    path = name_or_path if os.path.exists(name_or_path) else os.path.join(root, "splits", f"{name_or_path}.txt")
    with open(path) as f:
        return [line.strip() for line in f if line.strip()]


def load_outputs(folder=None, root=ROOT):
    """{model name: {question id: its latest answer}} for every <model>.jsonl in the folder."""
    folder = folder or os.path.join(root, "model_outputs")
    out = {}
    for file in sorted(os.listdir(folder)):
        if file.endswith(".jsonl"):
            latest = {}
            for a in read_jsonl(os.path.join(folder, file)):
                latest[a["question_id"]] = a
            out[file[:-6]] = latest
    return out


def scene_intro(marked):
    if marked:
        return (
            "The image shows a road traffic scene. Coloured boxes or lines were added to the image by the annotators "
            "to mark the objects or areas the question refers to; they are not part of the scene."
        )
    return "The image shows a road traffic scene."


def build_prompt(question, options, order, marked):
    """The multiple-choice prompt. `order` is the option ids in the (shuffled) order shown."""
    text = {o["id"]: o["text"] for o in options}
    lines = [f"{LETTERS[i]}. {text[oid]}" for i, oid in enumerate(order)]
    letters = list(LETTERS[: len(order)])
    choices = f"{', '.join(letters[:-1])} or {letters[-1]}"
    return (
        f"{scene_intro(marked)}\n\nQuestion: {question}\n\nOptions:\n" + "\n".join(lines)
        + f"\n\nAnswer with the letter of the correct option ({choices}) only."
    )


def free_text_prompt(question, marked):
    return f"{scene_intro(marked)}\n\nQuestion: {question}\n\nAnswer in one or two sentences."


def parse_letter(text, order):
    """The option id a reply chose, or None. Tried in turn: a reply that starts with the letter,
    "answer is X", then the last standalone letter on its line with no other letter after it."""
    valid = LETTERS[: len(order)]
    trimmed = text.strip(JS_SPACE)
    s = f"[{JS_SPACE}]"
    # re.ASCII: JavaScript's \b only counts ASCII letters, digits and _ as word characters.
    patterns = [
        re.compile(rf"^\(?([{valid}])\)?(?:[.):{JS_SPACE}]|$)", re.ASCII),
        re.compile(rf"answer(?: is)?{s}*[:\-]?{s}*\(?([{valid}])\b", re.I | re.ASCII),
        re.compile(rf"\b([{valid}])\b(?![^\n]*\b[{valid}]\b)", re.ASCII),
    ]
    for pattern in patterns:
        m = pattern.search(trimmed)
        if m:
            i = LETTERS.find(m.group(1).upper())
            return order[i] if 0 <= i < len(order) else None
    return None


def is_right(question, answer):
    """True/False for a multiple-choice answer against the dataset's answer key; None for free text."""
    if question["type"] != "mcq":
        return None
    return answer.get("chosen_option") is not None and answer["chosen_option"] == question["answer"]


def chance(question):
    return 1 / len(question["options"])
