import { Users } from "lucide-react";
import { setRankedAction } from "../actions/standings";
import SubmitButton from "../ui/SubmitButton";
import { card, icon } from "../ui/styles";

/**
 * The admin's checklist of who is on the standings. Anyone unticked is left off every
 * board (and the others are ranked among themselves); their work is kept, so ticking
 * them again puts them back with their scores.
 */
export default function RankedPicker({ users }: { users: { id: string; display_name: string; in_standings: boolean }[] }) {
  const on = users.filter((u) => u.in_standings).length;
  return (
    <details className={`${card} p-4`}>
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <Users className={icon} aria-hidden="true" /> Who&apos;s on the rankings
        <span className="font-normal text-muted">
          · {on} of {users.length}
        </span>
      </summary>
      <form action={setRankedAction} className="mt-3 space-y-3">
        <p className="text-sm text-muted">
          Untick anyone who shouldn&apos;t be ranked. They drop off every board, here, on the overview and on their own progress page,
          and everyone else is ranked without them. Nothing they did is lost; tick them again to bring them back.
        </p>
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {users.map((u) => (
            <li key={u.id}>
              <label className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-background">
                <input type="checkbox" name="ranked" value={u.id} defaultChecked={u.in_standings} className="h-4 w-4 accent-[var(--accent)]" />
                {u.display_name}
              </label>
            </li>
          ))}
        </ul>
        <SubmitButton>Save</SubmitButton>
      </form>
    </details>
  );
}
