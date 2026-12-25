"use client";

import { Stamp } from "lucide-react";

import { describeMaterialsBreakdown } from "@/lib/note-evidence-preview";

import type { NoteWorkspaceState } from "./use-note-workspace";

/** Choose which visits a work is based on, preview the materials, then adopt them. */
export function NoteEvidencePanel({ ws }: { ws: NoteWorkspaceState }) {
  const {
    busy,
    selected,
    displayedContent,
    evidencePanelOpen,
    evidenceDraft,
    evidencePreview,
    evidencePreviewState,
    isTeacherNote,
    closeEvidencePanel,
    toggleEvidenceEncounter,
    activePreview,
    adoptSelectedEvidence,
  } = ws;
  return (
    <>
      {evidencePanelOpen ? (
        <div className="mt-3 rounded-xl border border-line-soft bg-raised p-4">
          <p className="text-xs font-semibold text-ink-soft">
            {isTeacherNote
              ? "更新依据（跟师笔记固定关联一次就诊，不调整范围）"
              : "更新依据（医案整理可选择多次就诊）"}
          </p>
          <p className="mt-1 text-xs text-subtle">
            {isTeacherNote
              ? "按当前数据库资料重算这一诊的写作材料；只有点击“采用”才会生成新草稿。"
              : "勾选后自动预览将要发生的变化；只有点击“采用”才会生成新草稿。"}{" "}
            预览与采用都基于你正在查看的
            {selected ? ` v${selected.version}` : ""}，不随最新版本移动。
          </p>
          {evidencePreview ? (
            <ul className="mt-3 space-y-1.5">
              {evidencePreview.patient_encounters
                .filter((row) => !isTeacherNote || evidenceDraft.includes(row.id))
                .map((row) => (
                  <li key={row.id}>
                    <label className="flex items-center gap-2 text-xs text-ink-soft">
                      {isTeacherNote ? (
                        <span className="rounded bg-sunken-strong px-1.5 py-0.5 text-2xs font-semibold text-subtle">
                          固定依据
                        </span>
                      ) : (
                        <input
                          type="checkbox"
                          checked={evidenceDraft.includes(row.id)}
                          onChange={() => toggleEvidenceEncounter(row.id)}
                          disabled={evidencePreviewState.loading}
                          className="accent-jade"
                        />
                      )}
                      <span>
                        {new Date(row.encounter_at).toLocaleDateString("zh-CN")} · {row.chief_complaint_raw || "（未记录主诉）"}
                      </span>
                    </label>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-faint" aria-busy="true">
              {evidencePreviewState.loading ? "正在读取就诊列表…" : "暂无可选就诊。"}
            </p>
          )}
          {evidencePreviewState.loading && evidencePreview ? (
            <p className="mt-2 text-xs text-faint" aria-busy="true">正在预览所选范围…</p>
          ) : null}
          {evidencePreviewState.error ? (
            <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{evidencePreviewState.error}</p>
          ) : null}
          {activePreview && !evidencePreviewState.loading && !evidencePreviewState.error ? (
            <div className="mt-3 rounded-lg bg-sunken p-3 text-xs leading-5 text-muted">
              <p>
                基于 v{activePreview.based_on_version.version} 的依据：{activePreview.current.evidence_encounters.length} 次就诊 → 所选：
                {activePreview.proposal.evidence_encounters.length} 次就诊；拟新增 {activePreview.proposal.added.length} 次、拟移除{" "}
                {activePreview.proposal.removed.length} 次。
              </p>
              {activePreview.latest_version.id !== activePreview.based_on_version.id ? (
                <p className="mt-1 text-amber-800">
                  注意：最新版本已是 v{activePreview.latest_version.version}；本次预览与采用始终基于你正在查看的
                  v{activePreview.based_on_version.version}。
                </p>
              ) : null}
              <p className={activePreview.materials_changed ? "mt-1 font-medium text-amber-800" : "mt-1"}>
                {activePreview.materials_changed
                  ? "按所选范围重算后，写作材料将发生变化（新版本会记录新的依据快照）。"
                  : "按所选范围重算后，写作材料与当前版本一致。"}
              </p>
              {describeMaterialsBreakdown(activePreview.materials_breakdown).map((line) => (
                <p key={line} className="mt-1">{line}</p>
              ))}
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={adoptSelectedEvidence}
              disabled={
                busy !== "" ||
                !selected ||
                !activePreview ||
                evidencePreviewState.loading ||
                evidenceDraft.length === 0 ||
                displayedContent.trim().length === 0
              }
              className="focus-ring inline-flex items-center gap-2 rounded-xl bg-jade px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              <Stamp aria-hidden="true" size={14} />
              采用所选资料（保存新草稿）
            </button>
            <button
              type="button"
              onClick={closeEvidencePanel}
              className="focus-ring rounded-xl border border-line bg-raised px-4 py-2 text-sm text-muted"
            >
              收起
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Mentions in the text that fall outside the visits the work is based on. */
export function NoteScopeFindings({ ws }: { ws: NoteWorkspaceState }) {
  const {
    scopeFindings,
  } = ws;
  return (
    <>
      {scopeFindings.length ? (
        <div role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-900">
          <p className="font-semibold">
            正文待核对：发现依据范围之外的显式标识引用（{scopeFindings.length} 个）。
          </p>
          <ul className="mt-1 space-y-1">
            {scopeFindings.map((finding) => (
              <li key={finding.identifier} className="break-all">
                <span className={`mr-1.5 rounded px-1.5 py-0.5 text-2xs font-semibold text-white ${finding.kind === "out_of_scope_encounter" ? "bg-fill-warn" : "bg-fill-neutral"}`}>
                  {finding.kind === "out_of_scope_encounter" ? "范围外就诊" : "未识别标识"}
                </span>
                <span className="font-mono text-2xs">{finding.identifier}</span>
                {finding.locations.length ? (
                  <ul className="mt-0.5 space-y-0.5 font-sans text-muted">
                    {finding.locations.map((location) => (
                      <li key={location.line} className="truncate">
                        行 {location.line}：{location.snippet}
                      </li>
                    ))}
                  </ul>
                ) : finding.inStructuredRefs ? (
                  <span className="ml-2 font-sans text-muted">· AI 证据引用</span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-1">
            普通叙述（如“第三诊…”）是否仍成立由你核对，系统不会自动改写正文；保存最终版即表示确认正文与所选依据一致。
          </p>
        </div>
      ) : null}
    </>
  );
}
