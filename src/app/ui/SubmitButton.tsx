"use client";

import { useFormStatus } from "react-dom";
import { Spinner } from "./components";
import { button } from "./styles";

export default function SubmitButton({
  children,
  pending = "Saving…",
  className = button,
  name,
  value,
  confirm,
  autoFocus,
}: {
  children: React.ReactNode;
  pending?: string;
  className?: string;
  name?: string;
  value?: string;
  confirm?: string;
  autoFocus?: boolean;
}) {
  const status = useFormStatus();
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={status.pending}
      autoFocus={autoFocus}
      className={className}
      onClick={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {status.pending ? (
        <span className="inline-flex items-center gap-2">
          <Spinner className="h-3.5 w-3.5" /> {pending}
        </span>
      ) : (
        children
      )}
    </button>
  );
}
