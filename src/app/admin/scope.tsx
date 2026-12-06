import SprintMenu, { type SprintOption } from "./SprintMenu";

export function ScopePicker({
  path,
  sprints,
  value,
  extra = {},
}: {
  path: string;
  sprints: SprintOption[];
  value: string;
  extra?: Record<string, string>;
}) {
  const href = (sprint: string) => `${path}?${new URLSearchParams({ ...extra, sprint }).toString()}`;
  const hrefs = Object.fromEntries([...sprints.map((s) => [s.id, href(String(s.id))]), ["all", href("all")]]);
  const options = sprints.map(({ id, name, status, questions }) => ({ id, name, status, questions }));
  return <SprintMenu sprints={options} value={value} hrefs={hrefs} />;
}
