import { Loading, Skeleton } from "../../ui/components";
import { card } from "../../ui/styles";

/** Shown between check tasks too, so "Next question" never looks frozen. */
export default function CheckTaskLoading() {
  return (
    <Loading label="Loading the next check">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Skeleton className="aspect-[4/3] w-full rounded-xl" />
        <div className="space-y-4">
          <div className="flex justify-between">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-28" />
          </div>
          <div className={`${card} space-y-2 p-5`}>
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-3/4" />
          </div>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
          <Skeleton className="h-9 w-32" />
        </div>
      </div>
    </Loading>
  );
}
