import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";

/**
 * Shown above content that came from the in-memory cache when its background
 * refresh failed: what is on screen is the last successful read, and the
 * reader is told so instead of being shown possibly outdated data silently.
 */
export function RefreshNotice({ error, onRetry, className = "" }: { error: string; onRetry: () => void; className?: string }) {
  if (!error) return null;
  return (
    <Notice tone="warn" className={`flex flex-wrap items-center justify-between gap-2 ${className}`}>
      <span>未能刷新，下面显示的是上次读取的内容：{error}</span>
      <Button size="sm" onClick={onRetry}>重新读取</Button>
    </Notice>
  );
}
