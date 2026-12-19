import { Loading, Skeleton } from "../ui/components";

export default function BaselineLoading() {
  return (
    <Loading label="Loading the next question">
      <div className="space-y-4">
        <Skeleton className="h-2 w-full rounded-full" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Skeleton className="aspect-video w-full" />
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        </div>
      </div>
    </Loading>
  );
}
