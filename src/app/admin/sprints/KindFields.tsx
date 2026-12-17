"use client";

import { useState } from "react";
import { hint, input, label, select } from "../../ui/styles";

/** The new-sprint form's kind, and the number that goes with it: the model-check sample, or questions per expert. */
export default function KindFields() {
  const [kind, setKind] = useState<"standard" | "expert">("standard");
  return (
    <>
      <div>
        <label className={label} htmlFor="kind">Kind</label>
        <select id="kind" name="kind" className={select} value={kind} onChange={(e) => setKind(e.target.value as "standard" | "expert")}>
          <option value="standard">Standard: topics and targets</option>
          <option value="expert">Expert: stump the models</option>
        </select>
      </div>
      {kind === "standard" ? (
        <div>
          <label className={label} htmlFor="sample_pct">Model-check sample</label>
          <div className="flex items-center gap-1">
            <input id="sample_pct" name="sample_pct" type="number" min={1} max={100} defaultValue={10} className={input} />%
          </div>
        </div>
      ) : (
        <div>
          <label className={label} htmlFor="quota">Questions per expert</label>
          <input id="quota" name="quota" type="number" min={1} max={100} defaultValue={5} className={input} required />
        </div>
      )}
      <p className={`${hint} order-last sm:col-span-4`}>
        {kind === "standard" ? (
          <>You&apos;ll assign topics and targets on the next page.</>
        ) : (
          <>
            You&apos;ll add the experts on the next page. They write on any subtype (no descriptions), every question goes to
            the models, and they score only for the models their accepted questions fool: more where that model had rarely
            been fooled on that type before.
          </>
        )}
      </p>
    </>
  );
}
