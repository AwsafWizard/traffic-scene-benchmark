import { Loading, Skeleton } from "./ui/components";
import { card } from "./ui/styles";

/** Shown at once on navigation while the home page (or any route without its own) loads. */
export default function HomeLoading() {
  return (
    <Loading>
      <div className="space-y-6">
        <div className="space-y-2">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="grid gap-3 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className={`${card} space-y-3 p-4`}>
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-2 w-full rounded-full" />
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-9 w-20" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </Loading>
  );
}
