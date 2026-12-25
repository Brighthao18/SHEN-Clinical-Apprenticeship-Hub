"use client";

import { BookOpenText, ChevronDown, Download, FileSearch, Landmark, LoaderCircle, PencilLine, RefreshCw, Save, Stamp } from "lucide-react";
import Link from "next/link";

import { CardSkeleton } from "@/components/ui/skeleton";
import { canSaveNoteVersion } from "@/lib/note-interaction-guards";

import { NoteEvidencePanel, NoteScopeFindings } from "./note-evidence-panel";
import { exportVersion, versionLabel } from "./note-export";
import { NoteSaveNotices } from "./note-save-notices";
import { evidenceTypeLabels, versionTypeLabels } from "./note-types";
import { useNoteWorkspace, type NoteWorkspaceOptions } from "./use-note-workspace";
import { VersionDiff } from "./version-diff";

/**
 * The editor for one teacher note or case record. All state and saving
 * rules live in useNoteWorkspace; this component lays the pieces out.
 */
export function NoteWorkspace(props: NoteWorkspaceOptions) {
  const ws = useNoteWorkspace(props);
  const {
    history,
    setEdit,
    bufferHealthy,
    loading,
    busy,
    error,
    notice,
    selected,
    displayedContent,
    dirty,
    saveRevision,
    openEvidencePanel,
    regenerate,
    selectVersion,
    previousVersion,
    evidenceRefs,
  } = ws;

  if (loading) return <CardSkeleton lines={5} label="正在读取作品" className="mt-4" />;

  return (
    <div className="mt-4">
      {error ? (
        <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p role="status" className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>
      ) : null}

      <NoteSaveNotices ws={ws} />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="text-xs font-semibold text-muted">
          版本历史（所有版本永久保留）
          <select
            value={selected?.id ?? ""}
            disabled={busy !== "" || loading}
            onChange={(event) => selectVersion(event.target.value)}
            className="focus-ring mt-1 block rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal"
          >
            {history?.versions.map((version) => (
              <option key={version.id} value={version.id}>
                {versionLabel(version)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={regenerate}
          disabled={busy !== "" || loading}
          className="focus-ring inline-flex items-center gap-2 rounded-xl border border-jade-line bg-jade-tint px-3 py-2 text-sm font-medium text-accent-strong disabled:opacity-60"
        >
          {busy === "regen" ? <LoaderCircle aria-hidden="true" className="animate-spin" size={15} /> : <RefreshCw aria-hidden="true" size={15} />}
          重新生成（不覆盖旧草稿）
        </button>
      </div>

      {selected ? (
        <div className="mt-3 rounded-xl border border-line-soft bg-raised p-3 text-2xs text-subtle">
          <span className={`mr-2 rounded px-1.5 py-0.5 font-semibold ${selected.version_type === "ai_draft" ? "bg-amber-100 text-amber-800" : "bg-blue-100 text-blue-800"}`}>
            {versionTypeLabels[selected.version_type] ?? selected.version_type}
          </span>
          <span>{selected.source === "ai_inferred" ? "AI 生成，供修改定稿" : "用户本人文字"}</span>
          {selected.provider ? (
            <span className="ml-2">· {selected.provider} / {selected.model} · 提示词 v{selected.prompt_version}</span>
          ) : null}
          <span className="ml-2">· 内容依据上下文 {selected.source_context_hash.slice(0, 10)}…</span>
          {selected.evidence_snapshot ? (
            <span className="ml-2">
              · 依据快照 v{selected.evidence_snapshot.set_version}：{selected.evidence_snapshot.encounter_count} 次就诊 · 学生记录 {selected.evidence_snapshot.student_note_count} 条 · 处方条目 {selected.evidence_snapshot.prescription_item_count} 条{selected.evidence_snapshot.has_prescription_diff ? " · 含处方对比" : ""}
            </span>
          ) : (
            <span className="ml-2 text-amber-700">· 历史版本未保存依据快照（依据以就诊 ID 与哈希为准，不按当前资料补建）</span>
          )}
          <button
            type="button"
            onClick={() => exportVersion(selected, history?.patient ?? null)}
            className="focus-ring ml-2 inline-flex items-center gap-1 rounded-lg border border-line bg-sunken px-2 py-1 text-2xs font-medium text-muted"
          >
            <Download aria-hidden="true" size={12} />
            导出当前版本 (.md)
          </button>
        </div>
      ) : null}

      {/* 两类提示之二：已采用的资料发生变化 → 提醒可以重新核对，绝不把
          历史作品判成错误或过期，也绝不自动改写本稿。 */}
      {history?.evidence_status?.status === "ok" && history.evidence_status.matches_current_data === false ? (
        <p role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-900">
          该版本采用的资料与当前数据已有差异（如就诊内容被更新，或整理规范版本变化）。需要时可用「更新依据」按现在的资料生成新版本核对；本稿与历史版本不会被自动改写。
        </p>
      ) : null}
      {history?.evidence_status?.status === "ambiguous" ? (
        <p role="status" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs leading-5 text-amber-900">
          该版本依据涉及无法唯一配对的处方对比，暂时无法自动比较资料变化；如需更新请在患者工作区处理，原依据保持不变。
        </p>
      ) : null}

      {/* 正文范围的确定性检查：定位提醒，绝不自动改写；只有能明确识别为
          就诊的才断言“范围外就诊”，其余标识只提示“未识别”；普通叙述是否
          仍成立由用户核对，“保存最终版”即确认正文与所选依据一致。 */}
      <NoteScopeFindings ws={ws} />

      {previousVersion && selected ? (
        <details className="mt-3 rounded-xl border border-line-soft bg-sunken p-4">
          <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-ink-soft">
            <BookOpenText aria-hidden="true" size={15} className="text-accent" />
            与上一版（v{previousVersion.version}）对比，看这次改了什么
            <ChevronDown aria-hidden="true" size={15} />
          </summary>
          <VersionDiff previousContent={previousVersion.content} currentContent={selected.content} />
        </details>
      ) : null}

      <textarea
        aria-label="笔记内容"
        disabled={busy !== "" || !selected}
        value={displayedContent}
        onChange={(event) =>
          setEdit({ versionId: selected?.id ?? "", text: event.target.value })
        }
        rows={18}
        className="focus-ring mt-3 w-full rounded-xl border border-line bg-raised p-4 font-mono text-xs leading-6 text-ink"
      />

      <p
        role="status"
        className={`mt-2 text-xs font-medium ${dirty ? "text-amber-700" : "text-faint"}`}
      >
        {dirty
          ? bufferHealthy
            ? "有未保存修改（已自动保留在本地编辑缓冲，切换版本后可恢复）"
            : "有未保存修改（本地编辑缓冲不可用，请尽快保存）"
          : "内容与当前已保存版本一致"}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => saveRevision(false)}
          disabled={busy !== "" || !selected || !canSaveNoteVersion(selected.version_type, selected.content, displayedContent, false)}
          className="focus-ring inline-flex items-center gap-2 rounded-xl border border-line bg-raised px-4 py-2.5 text-sm font-medium text-ink-soft disabled:opacity-60"
        >
          {busy === "draft" ? <LoaderCircle aria-hidden="true" className="animate-spin" size={15} /> : <PencilLine aria-hidden="true" size={15} />}
          保存为草稿
        </button>
        <button
          type="button"
          onClick={() => saveRevision(true)}
          disabled={busy !== "" || !selected || !canSaveNoteVersion(selected.version_type, selected.content, displayedContent, true)}
          className="focus-ring inline-flex items-center gap-2 rounded-xl bg-jade px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy === "final" ? <LoaderCircle aria-hidden="true" className="animate-spin" size={15} /> : <Stamp aria-hidden="true" size={15} />}
          保存最终版
        </button>
        <button
          type="button"
          onClick={openEvidencePanel}
          disabled={busy !== "" || !selected || displayedContent.trim().length === 0}
          className="focus-ring inline-flex items-center gap-2 rounded-xl border border-jade-line bg-jade-tint px-4 py-2.5 text-sm font-medium text-accent-strong disabled:opacity-60"
        >
          <FileSearch aria-hidden="true" size={15} />
          更新依据…
        </button>
      </div>
      <p className="mt-2 text-xs font-medium text-subtle">
        保存最终版表示你已人工核对正文与所选依据；系统仅检查显式标识引用。
      </p>
      <p className="mt-1 text-xs text-faint">
        每次保存都会产生新版本；原始 AI 草稿与你的原稿永远不会被覆盖。「更新依据」先按你正在查看的版本预览变化（医案可调整就诊集合，跟师笔记范围固定），确认后携带预览凭证保存新草稿；若采用前资料再次变化，服务端会要求重新预览。需要新的 AI 草稿时使用「重新生成」，两者相互独立。
      </p>

      <NoteEvidencePanel ws={ws} />

      <details className="mt-4 rounded-xl border border-line-soft bg-sunken p-4">
        <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-ink-soft">
          <BookOpenText aria-hidden="true" size={16} className="text-accent" />
          内容依据（Encounter 与证据）
          <ChevronDown aria-hidden="true" size={15} />
        </summary>
        <div className="mt-3 space-y-2 text-xs text-muted">
          <p className="flex flex-wrap items-center gap-1.5">
            <Landmark aria-hidden="true" size={13} />
            来源就诊：
            {selected?.evidence_encounters.map((id) => (
              <Link
                key={id}
                href={`/patients/${selected.patient_id}?encounter=${id}`}
                className="focus-ring rounded bg-raised px-1.5 py-0.5 font-mono text-2xs text-accent underline decoration-dotted"
              >
                {id}
              </Link>
            ))}
          </p>
          {evidenceRefs.length ? (
            <ul className="space-y-1.5">
              {evidenceRefs.map((item) => (
                <li key={item.evidence_ref_id} className="rounded-lg bg-raised px-3 py-2">
                  <span className="rounded bg-sunken-strong px-1.5 py-0.5 text-2xs text-subtle">
                    {evidenceTypeLabels[item.evidence_type] ?? item.evidence_type}
                  </span>
                  <span className="ml-2">{item.claim}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>用户版本不携带 AI 证据结构；来源就诊仍如上保留。</p>
          )}
        </div>
      </details>

      <p className="mt-3 flex items-center gap-1.5 text-xs text-faint">
        <Save aria-hidden="true" size={13} />
        系统只负责把真实病例资料组织成可靠草稿；师承材料以你的定稿为准。
      </p>
    </div>
  );
}
