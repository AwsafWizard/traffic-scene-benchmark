import { Loading, Skeleton } from "../ui/components";
import { card } from "../ui/styles";

/** The write form's shape, so the page doesn't jump when it arrives. Also used by the edit page. */
export default function WriteLoading() {
  return (
    <Loading label="Loading the form">
      <div className="mb-6 space-y-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className={`${card} space-y-3 p-5 lg:col-span-2`}>
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-10 w-full" />
        </div>
        <div className="space-y-5">
          <div className={`${card} space-y-3 p-5`}>
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-10 w-full" />
          </div>
          <div className={`${card} space-y-3 p-5`}>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
          <Skeleton className="h-9 w-32" />
        </div>
        <div className={`${card} space-y-3 p-5`}>
          <div className="flex justify-between">
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-8 w-44" />
          </div>
          <Skeleton className="aspect-video w-full rounded-lg" />
          <div className="grid grid-cols-4 gap-1.5">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        </div>
      </div>
    </Loading>
  );
}
