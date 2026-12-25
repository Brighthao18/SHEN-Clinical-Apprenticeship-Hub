"use client";

import { BrainCircuit, ChevronDown, ScrollText } from "lucide-react";
import { useState } from "react";

import { CaseRecordPanel } from "./case-record-panel";
import { LongitudinalAnalysisPanel } from "./longitudinal-analysis-panel";
import type { EncounterSummary } from "./patient-types";

export const LONGITUDINAL_TOOL_ID = "longitudinal-analysis-tool";
export const CASE_RECORD_TOOL_ID = "case-record-tool";

/** Expand one of the patient-level tools and bring it into view. */
export function openClinicalTool(detailsId: string) {
  const target = document.getElementById(detailsId) as HTMLDetailsElement | null;
  if (!target) return;
  target.open = true;
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

/**
 * Patient-level tools, folded by default. A panel mounts — and reads its
 * existing analyses or case records — only once it has been expanded, so
 * opening a patient does not pay for tools that are not being used. Once
 * expanded it stays mounted: folding it again never discards work in it.
 */
export function ClinicalToolsSection({ patientId, summaries }: { patientId: string; summaries: EncounterSummary[] }) {
  const [analysisOpened, setAnalysisOpened] = useState(false);
  const [caseRecordOpened, setCaseRecordOpened] = useState(false);

  return (
    <section aria-labelledby="clinical-tools-title" className="mt-8">
      <h2 id="clinical-tools-title" className="text-xl font-bold text-ink">病程分析与医案整理</h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-subtle">
        两项工具都只读取该患者已记录的事实；展开后才读取已有内容。跨就诊写作也可在「写作」库中继续。
      </p>

      {summaries.length >= 2 ? (
        <details id="longitudinal-analysis-tool" className="group mt-4" onToggle={(event) => { if (event.currentTarget.open) setAnalysisOpened(true); }}>
          <summary className="surface focus-ring flex cursor-pointer list-none items-center justify-between rounded-2xl px-5 py-4 font-semibold text-ink">
            <span className="flex items-center gap-2"><BrainCircuit aria-hidden="true" size={18} className="text-accent" />病程分析</span>
            <ChevronDown aria-hidden="true" size={17} className="transition-transform group-open:rotate-180" />
          </summary>
          {analysisOpened ? <LongitudinalAnalysisPanel patientId={patientId} encounters={summaries} /> : null}
        </details>
      ) : null}

      <details id="case-record-tool" className="group mt-4" onToggle={(event) => { if (event.currentTarget.open) setCaseRecordOpened(true); }}>
        <summary className="surface focus-ring flex cursor-pointer list-none items-center justify-between rounded-2xl px-5 py-4 font-semibold text-ink">
          <span className="flex items-center gap-2"><ScrollText aria-hidden="true" size={18} className="text-accent" />医案整理</span>
          <ChevronDown aria-hidden="true" size={17} className="transition-transform group-open:rotate-180" />
        </summary>
        <p className="mt-4 rounded-xl border border-line-soft bg-sunken px-4 py-3 text-xs leading-5 text-muted">
          先选择就诊范围，再生成跨就诊医案草稿；单次就诊的跟师笔记入口在上方就诊卡片内。
        </p>
        {caseRecordOpened ? <CaseRecordPanel patientId={patientId} encounters={summaries} /> : null}
      </details>
    </section>
  );
}
