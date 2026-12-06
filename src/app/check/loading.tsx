import { Loading, Skeleton } from "../ui/components";
import { card } from "../ui/styles";

export default function CheckQueueLoading() {
  return (
    <Loading label="Loading your checks">
      <div className="mb-6 space-y-2">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-4 w-56" />
      </div>
      <div className="space-y-4">
        <Skeleton className="h-2 w-full rounded-full" />
        <Skeleton className="h-9 w-24" />
        <ul className={`${card} divide-y divide-line`}>
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="h-5 w-6" />
              <Skeleton className="h-4 w-10" />
              <Skeleton className="h-4 flex-1" />
            </li>
          ))}
        </ul>
      </div>
    </Loading>
  );
}
