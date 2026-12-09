import { Eye, EyeOff } from "lucide-react";
import { setRealNamesAction } from "../actions/standings";
import SubmitButton from "../ui/SubmitButton";
import { buttonSecondary, icon } from "../ui/styles";

/** The admin's switch for real names: the same one on every page that shows a board. */
export default function RealNamesToggle({ on, className = buttonSecondary }: { on: boolean; className?: string }) {
  return (
    <form action={setRealNamesAction}>
      <input type="hidden" name="on" value={on ? "0" : "1"} />
      <SubmitButton className={className} pending={on ? "Hiding…" : "Showing…"}>
        {on ? <EyeOff className={icon} aria-hidden="true" /> : <Eye className={icon} aria-hidden="true" />}
        {on ? "Hide real names" : "Show real names"}
      </SubmitButton>
    </form>
  );
}
