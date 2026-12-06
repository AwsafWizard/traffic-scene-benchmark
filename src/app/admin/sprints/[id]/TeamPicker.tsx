"use client";

import { useRef } from "react";

/** Checkboxes for picking the grounding team, with select all / none. */
export default function TeamPicker({
  people,
  disabled = false,
}: {
  people: { id: string; name: string; checked: boolean; note?: string }[];
  disabled?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const setAll = (on: boolean) => {
    box.current?.querySelectorAll<HTMLInputElement>('input[name="team"]').forEach((el) => (el.checked = on));
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-3 text-xs">
        <button type="button" className="text-accent hover:underline disabled:opacity-50" onClick={() => setAll(true)} disabled={disabled}>Select all</button>
        <button type="button" className="text-accent hover:underline disabled:opacity-50" onClick={() => setAll(false)} disabled={disabled}>Select none</button>
      </div>
      <div ref={box} className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {people.map((p) => (
          <label key={p.id} className="flex items-baseline gap-2 text-sm">
            <input type="checkbox" name="team" value={p.id} defaultChecked={p.checked} disabled={disabled} className="translate-y-0.5" />
            <span>
              {p.name}
              {p.note && <span className="ml-1 text-xs text-muted">{p.note}</span>}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
