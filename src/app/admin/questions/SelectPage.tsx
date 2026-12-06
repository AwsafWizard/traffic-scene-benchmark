"use client";

/** Ticks or clears every question checkbox on this page that belongs to the given form. */
export default function SelectPage({ form }: { form: string }) {
  const set = (on: boolean) =>
    document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][form="${form}"]`).forEach((el) => (el.checked = on));
  return (
    <span className="flex gap-3 text-xs">
      <button type="button" className="text-accent hover:underline" onClick={() => set(true)}>Tick all on this page</button>
      <button type="button" className="text-accent hover:underline" onClick={() => set(false)}>Clear</button>
    </span>
  );
}
