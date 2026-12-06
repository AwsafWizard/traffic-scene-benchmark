import { Loading, Skeleton } from "../ui/components";
import { card } from "../ui/styles";

export default function MyQuestionsLoading() {
  return (
    <Loading label="Loading your questions">
      <div className="mb-6 space-y-2">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-20" />
      </div>
      <ul className="space-y-3">
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i} className={`${card} flex gap-4 p-4`}>
            <Skeleton className="h-20 w-28 shrink-0 rounded" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-56" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          </li>
        ))}
      </ul>
    </Loading>
  );
}
