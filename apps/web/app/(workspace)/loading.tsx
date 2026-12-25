import { ListSkeleton, PageHeaderSkeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div>
      <PageHeaderSkeleton />
      <div className="mt-7">
        <ListSkeleton rows={4} label="正在打开页面" />
      </div>
    </div>
  );
}
