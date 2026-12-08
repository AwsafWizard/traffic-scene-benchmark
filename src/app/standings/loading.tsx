import { Loading, Skeleton } from "../ui/components";
import { card } from "../ui/styles";

export default function StandingsLoading() {
  return (
    <Loading label="Loading the standings">
      <div className="mb-6 space-y-2">
        <Skeleton className="h-6 w-36" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40 rounded-xl" />
        ))}
      </div>
      <div className={`${card} divide-y divide-line`}>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-4 p-4">
            <Skeleton className="h-6 w-6" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-2 flex-1 rounded-full" />
            <Skeleton className="h-5 w-16" />
          </div>
        ))}
      </div>
    </Loading>
  );
}
