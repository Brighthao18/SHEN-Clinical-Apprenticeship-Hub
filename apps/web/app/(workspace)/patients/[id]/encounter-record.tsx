import { Stethoscope } from "lucide-react";

import { ProvenanceBadge } from "@/components/provenance-badge";

import { trendLabels, type Encounter } from "./patient-types";

/** What the physician recorded for one visit: summary, symptoms, diagnoses, prescriptions. */
export function EncounterClinicalRecord({ selectedDetail }: { selectedDetail: Encounter }) {
  return (
    <>
      <section>
        <h3 className="text-xs font-bold tracking-wide text-subtle">病历摘要</h3>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-faint">主诉</dt><dd className="mt-1 leading-6 text-ink">{selectedDetail.chief_complaint_raw || "未记录"}</dd></div>
          <div><dt className="text-xs text-faint">现病史</dt><dd className="mt-1 leading-6 text-ink">{selectedDetail.present_illness_raw || "未记录"}</dd></div>
          <div><dt className="text-xs text-faint">既往史</dt><dd className="mt-1 leading-6 text-ink">{selectedDetail.past_history_raw || "未记录"}</dd></div>
          <div><dt className="text-xs text-faint">过敏史</dt><dd className="mt-1 leading-6 text-ink">{selectedDetail.allergy_raw || "未记录"}</dd></div>
        </dl>
      </section>

      <section>
        <h3 className="text-xs font-bold tracking-wide text-subtle">症状</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {selectedDetail.symptoms.length ? selectedDetail.symptoms.map((symptom) => (
            <span key={symptom.id} className="inline-flex items-center gap-2 rounded-xl border border-line-soft bg-raised px-3 py-2 text-sm text-ink-soft">
              {symptom.normalized || symptom.raw}
              {symptom.trend ? <span className="text-xs font-semibold text-accent">{trendLabels[symptom.trend] ?? symptom.trend}</span> : null}
            </span>
          )) : <span className="text-sm text-subtle">未记录</span>}
        </div>
      </section>

      <section>
        <h3 className="text-xs font-bold tracking-wide text-subtle">诊断</h3>
        <div className="mt-3 space-y-2">
          {selectedDetail.diagnoses.length ? selectedDetail.diagnoses.map((diagnosis) => (
            <div key={diagnosis.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Stethoscope aria-hidden="true" className="text-faint" size={16} />
              <span className="font-medium text-ink">{diagnosis.normalized || diagnosis.raw}</span>
              {diagnosis.is_primary ? <span className="rounded bg-sunken-strong px-1.5 py-0.5 text-2xs text-subtle">主诊断</span> : null}
              <ProvenanceBadge source={diagnosis.source} />
            </div>
          )) : <span className="text-sm text-subtle">未记录</span>}
        </div>
      </section>

      {selectedDetail.prescriptions.map((prescription) => (
        <section key={prescription.id}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-xs font-bold tracking-wide text-subtle">处方 · {prescription.total_decoctions ? `共 ${prescription.total_decoctions} 剂` : "剂数未记录"}</h3>
            <ProvenanceBadge source={prescription.source} />
          </div>
          {/* 桌面：表格；手机：条目卡片，避免横向滚动。 */}
          <div className="mt-3 hidden overflow-x-auto rounded-xl border border-line-soft sm:block">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead className="bg-paper text-xs text-subtle"><tr><th className="px-4 py-3 font-semibold">原文</th><th className="px-4 py-3 font-semibold">标准药名</th><th className="px-4 py-3 font-semibold">包装</th><th className="px-4 py-3 font-semibold">计算剂量</th><th className="px-4 py-3 font-semibold">作用域</th></tr></thead>
              <tbody className="divide-y divide-line-soft bg-raised">
                {prescription.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 text-ink-soft">{item.original_text}</td>
                    <td className="px-4 py-3"><span className="font-medium text-ink">{item.canonical_drug_name || "待确认"}</span>{item.processing_method ? <span className="ml-1 text-xs text-subtle">· {item.processing_method}</span> : null}</td>
                    <td className="px-4 py-3 tabular-nums text-muted">{item.package_count ? `${item.package_count}${item.original_package_unit ?? ""}` : "未记录"}</td>
                    <td className="px-4 py-3 font-medium tabular-nums text-ink">{item.display_dose}</td>
                    <td className="px-4 py-3 text-xs text-subtle">
                      {item.dose_scope === "per_decoction"
                        ? "每剂"
                        : item.dose_scope === "total_prescription"
                          ? "全疗程"
                          : "尚未确认"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-3 space-y-2 sm:hidden">
            {prescription.items.map((item) => (
              <li key={item.id} className="rounded-xl border border-line-soft bg-raised p-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 font-medium text-ink">
                    {item.canonical_drug_name || "待确认"}
                    {item.processing_method ? <span className="ml-1 text-xs font-normal text-subtle">· {item.processing_method}</span> : null}
                  </p>
                  <p className="shrink-0 text-right text-sm font-semibold tabular-nums text-ink">{item.display_dose}</p>
                </div>
                <p className="mt-1 text-xs text-subtle">
                  {item.dose_scope === "per_decoction" ? "每剂剂量" : item.dose_scope === "total_prescription" ? "全疗程总量" : "剂量作用域尚未确认"}
                  {item.package_count ? ` · 包装 ${item.package_count}${item.original_package_unit ?? ""}` : " · 包装未记录"}
                </p>
                <p className="mt-1 truncate text-xs text-faint">原文：{item.original_text}</p>
              </li>
            ))}
          </ul>
          {prescription.raw_instruction_text ? <p className="mt-3 whitespace-pre-wrap rounded-xl bg-sunken px-4 py-3 text-xs leading-5 text-muted">{prescription.raw_instruction_text}</p> : null}
        </section>
      ))}
    </>
  );
}

/** Later additions kept apart from the physician record: student notes and AI readings. */
export function EncounterAnnotations({ selectedDetail }: { selectedDetail: Encounter }) {
  return (
    <>
      {selectedDetail.student_notes.length ? (
        <section>
          <h3 className="text-xs font-bold tracking-wide text-subtle">学生补录</h3>
          <div className="mt-3 space-y-2">
            {selectedDetail.student_notes.map((note) => <div key={note.id} className="rounded-xl border border-blue-200 bg-blue-50 p-4"><div className="mb-2"><ProvenanceBadge source={note.source} /></div><p className="whitespace-pre-wrap text-sm leading-6 text-blue-950">{note.content}</p></div>)}
          </div>
        </section>
      ) : null}

      {selectedDetail.ai_analyses.length ? (
        <section>
          <h3 className="text-xs font-bold tracking-wide text-subtle">AI 解读</h3>
          <div className="mt-3 space-y-2">
            {selectedDetail.ai_analyses.map((analysis) => <div key={analysis.id} className="rounded-xl border border-amber-200 bg-amber-50 p-4"><div className="mb-2 flex items-center gap-2"><ProvenanceBadge source={analysis.source} /><span className="text-2xs text-amber-700">{analysis.provider} / {analysis.model}</span></div><p className="text-sm leading-6 text-amber-950">{analysis.output}</p></div>)}
          </div>
        </section>
      ) : null}
    </>
  );
}
