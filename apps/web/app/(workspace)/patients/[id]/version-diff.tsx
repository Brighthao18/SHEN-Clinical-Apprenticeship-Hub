import { diffLines, diffRegions, type DiffLine } from "@/lib/line-diff";

function DiffRegionView({ region, index }: { region: ReturnType<typeof diffRegions>[number]; index: number }) {
  if (region.type === "gap") {
    return (
      <li className="py-1 text-center text-xs text-faint" aria-label={`${region.count} 行未变`}>
        …（{region.count} 行未变）…
      </li>
    );
  }
  return (
    <li>
      <ul className="space-y-0.5 font-mono text-xs leading-5">
        {region.lines.map((line: DiffLine, lineIndex) => (
          <li
            key={`${index}-${lineIndex}`}
            className={
              line.type === "added"
                ? "rounded bg-emerald-50 px-2 py-0.5 text-emerald-800"
                : line.type === "removed"
                  ? "rounded bg-rose-50 px-2 py-0.5 text-rose-800"
                  : "px-2 py-0.5 text-faint"
            }
          >
            {line.type === "added" ? "+ " : line.type === "removed" ? "− " : "  "}
            {line.text || "（空行）"}
          </li>
        ))}
      </ul>
    </li>
  );
}

export function VersionDiff({ previousContent, currentContent }: { previousContent: string; currentContent: string }) {
  const lines = diffLines(previousContent, currentContent);
  if (!lines) {
    return (
      <p className="mt-3 rounded-lg bg-raised px-3 py-2 text-xs text-subtle">
        版本内容过长，未生成行级对比；请直接阅读上下两版正文。
      </p>
    );
  }
  const regions = diffRegions(lines);
  const changedCount = lines.filter((line) => line.type !== "same").length;
  if (!changedCount) {
    return (
      <p className="mt-3 rounded-lg bg-raised px-3 py-2 text-xs text-subtle">两版正文完全一致（可能是仅保存动作）。</p>
    );
  }
  return (
    <div className="mt-3">
      <p className="text-xs text-subtle">共 {changedCount} 处行级变化（绿为新增，红为删除）。</p>
      <ul className="mt-2 space-y-2">
        {regions.map((region, index) => (
          <DiffRegionView key={index} region={region} index={index} />
        ))}
      </ul>
    </div>
  );
}
