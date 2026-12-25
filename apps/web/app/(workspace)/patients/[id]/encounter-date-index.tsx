import { CalendarDays } from "lucide-react";

import { formatDay, type EncounterSummary } from "./patient-types";

type DateIndexProps = {
  summaries: EncounterSummary[];
  selectedSummary: EncounterSummary | undefined;
  selectEncounter: (id: string) => void;
  /** Pointer or focus reached a visit: lets the caller warm its content. */
  onPreview?: (id: string) => void;
};

const encounterLabel = (encounter: EncounterSummary) =>
  `${formatDay(encounter.encounter_at)}${encounter.department ? ` · ${encounter.department}` : ""}`;

/** Desktop: the list of visit dates beside the record. */
export function EncounterDateIndex({ summaries, selectedSummary, selectEncounter, onPreview }: DateIndexProps) {
  return (
    <div className="surface rounded-2xl p-3">
      <p className="flex items-center gap-2 px-2 pb-2 pt-1 text-xs font-bold tracking-wide text-subtle">
        <CalendarDays aria-hidden="true" size={14} className="text-accent" />
        就诊索引（{summaries.length}）
      </p>
      <div className="flex gap-2 overflow-x-auto lg:max-h-[60vh] lg:flex-col lg:overflow-y-auto">
        {summaries.map((encounter) => {
          const active = encounter.id === selectedSummary?.id;
          return (
            <button
              key={encounter.id}
              type="button"
              onClick={() => selectEncounter(encounter.id)}
            onPointerEnter={() => onPreview?.(encounter.id)}
            onFocus={() => onPreview?.(encounter.id)}
              aria-current={active ? "true" : undefined}
              className={`focus-ring shrink-0 rounded-xl border px-3 py-2 text-left text-sm transition-colors lg:w-full lg:shrink ${
                active
                  ? "border-accent bg-jade-tint font-semibold text-accent-strong"
                  : "border-line-soft bg-raised text-muted hover:border-jade-line"
              }`}
            >
              <span className="block whitespace-nowrap font-medium lg:whitespace-normal">{formatDay(encounter.encounter_at)}</span>
              <span className="mt-0.5 hidden max-w-[15rem] truncate text-xs text-faint lg:block">
                {encounter.chief_complaint_raw || "主诉未记录"}
              </span>
              <span className="mt-0.5 hidden text-2xs text-faint lg:block">
                {encounter.prescription_item_count} 味药
                {encounter.student_note_count ? ` · 补录 ${encounter.student_note_count}` : ""}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Phone: the same choice as a single dropdown. */
export function EncounterDateSelect({
  summaries,
  selectedSummary,
  selectEncounter,
}: Omit<DateIndexProps, "onPreview" | "selectedSummary"> & { selectedSummary: EncounterSummary }) {
  return (
    <div className="lg:hidden">
      <label className="surface flex items-center gap-3 rounded-2xl px-4 py-3 text-sm">
        <CalendarDays aria-hidden="true" size={16} className="shrink-0 text-accent" />
        <span className="sr-only">选择就诊</span>
        <select
          value={selectedSummary.id}
          onChange={(event) => selectEncounter(event.target.value)}
          className="focus-ring w-full bg-transparent text-sm font-medium text-ink"
        >
          {summaries.map((encounter) => (
            <option key={encounter.id} value={encounter.id}>
              {encounterLabel(encounter)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
