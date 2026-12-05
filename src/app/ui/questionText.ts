const LETTERS = "ABCDE";

/**
 * A question as plain text for the clipboard, without its answer: multiple
 * choice gets lettered options, true/false a prompt to judge, and a description
 * question only its prompt (its one stored option is the answer).
 */
export function questionText(type: string, prompt: string, options: string[]): string {
  if (type === "description") return prompt;
  if (type === "true_false") return `${prompt}\n\nTrue or false?`;
  return [prompt, "", ...options.map((o, i) => `${LETTERS[i]}. ${o}`)].join("\n");
}
