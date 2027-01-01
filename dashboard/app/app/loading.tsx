import { Card } from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";

/** Shown while the server answers, so it can't know which page comes. */
export default function AppLoading() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading page">
      <Skeleton className="h-[1.875rem] w-40" />
      <Card className="space-y-4 p-5">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-44 w-full" />
      </Card>
    </div>
  );
}
