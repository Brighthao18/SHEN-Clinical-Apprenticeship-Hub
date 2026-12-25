"use client";

import { Plus } from "lucide-react";

import { PENDING_STATUS_VIEW, describePendingSave, pendingCheckSummary } from "@/lib/pending-save-checks";

import type { StudentQuickNote } from "./use-student-quick-note";
import { type Encounter } from "./patient-types";

/** Outcome messages for student-note saves, including saves still awaiting confirmation. */
export function StudentSaveNotices({ note }: { note: StudentQuickNote }) {
  const {
    studentNotice,
    noteProtectionUnavailable,
    studentPendingChecks,
    studentPendingChannel,
    busy,
    recheckStudentPendingSaves,
    retryStudentPendingSave,
    dropStudentPendingSaveEntry,
  } = note;
  const pendingSummary = pendingCheckSummary(studentPendingChecks);
  return (
    <>
      {studentNotice ? (
        <p role="status" className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{studentNotice}</p>
      ) : null}

      {noteProtectionUnavailable ? (
        <p role="alert" className="mb-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          本次补录保存未能写入本地“待核对”记录：如果保存结果因刷新或断网丢失，将无法自动核对或补交。请检查浏览器存储（隐私模式/配额）后重试；现在仍会尝试提交本次保存。
        </p>
      ) : null}

      {studentPendingChecks.length ? (
        <div role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">
            该就诊有 {pendingSummary.total} 次补录保存的入库结果尚未确认：{pendingSummary.parts.join("；")}。可稍后再次核对；用原内容重试也不会产生重复（同一标识由服务端幂等收敛）。
          </p>
          <p className="mt-1">
            <button type="button" disabled={busy !== "" || !studentPendingChannel.recheckableCount} onClick={() => void recheckStudentPendingSaves()} className="focus-ring rounded-lg border border-amber-300 bg-raised px-3 py-1.5 text-xs font-semibold text-amber-800 disabled:opacity-60">再次核对</button>
          </p>
          <ul className="mt-2 space-y-2">
            {studentPendingChecks.map((check) => (
              <li key={check.entry.requestId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 truncate">
                  {describePendingSave(check.entry)}
                  <span className={`ml-2 rounded px-1.5 py-0.5 text-2xs font-semibold ${PENDING_STATUS_VIEW[check.status].className}`}>
                    {PENDING_STATUS_VIEW[check.status].label}
                  </span>
                </span>
                <span className="flex shrink-0 gap-2">
                  {check.status !== "verifying" ? (
                    <>
                      <button type="button" disabled={busy !== ""} onClick={() => void retryStudentPendingSave(check.entry)} className="focus-ring rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60">用原内容重试</button>
                      <button type="button" disabled={busy !== ""} onClick={() => dropStudentPendingSaveEntry(check.entry)} className="focus-ring rounded-lg border border-amber-300 bg-raised px-3 py-1.5 text-xs text-amber-800 disabled:opacity-60">丢弃记录</button>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

/** The quick 学生补录 form for the visit on screen, with its recoverable local drafts. */
export function StudentQuickNoteForm({
  note,
  selectedDetail,
  initialResumeSessionId,
}: {
  note: StudentQuickNote;
  selectedDetail: Encounter;
  initialResumeSessionId?: string;
}) {
  const {
    noteOpen,
    busy,
    noteDraft,
    setNoteDraft,
    noteFormError,
    noteBufferOffers,
    noteKindRef,
    addNote,
    restoreNoteBuffer,
    discardNoteBuffer,
  } = note;
  return (
    <form onSubmit={(event) => addNote(event, selectedDetail.id)} className="rounded-xl border border-blue-200 bg-blue-50 p-4">
      {noteBufferOffers.length ? (
        <div role="status" className="mb-3 rounded-xl border border-blue-300 bg-raised px-3 py-2 text-xs text-blue-900">
          <p className="font-semibold">检测到 {noteBufferOffers.length} 份本机留存的补录草稿（每个标签页独立保留，互不覆盖，不会自动删除）：</p>
          <ul className="mt-2 space-y-2">
            {noteBufferOffers.map((record) => {
              const isResumeTarget = Boolean(
                noteOpen &&
                  initialResumeSessionId &&
                  record.sessionId === initialResumeSessionId,
              );
              return (
                <li
                  key={record.sessionId}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1 ${isResumeTarget ? "ring-2 ring-blue-500 bg-blue-100/70" : ""}`}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {isResumeTarget ? (
                      <span className="mr-2 inline-block rounded bg-blue-700 px-1.5 py-0.5 text-2xs font-semibold text-white">继续目标</span>
                    ) : null}
                    「{record.content.length > 16 ? `${record.content.slice(0, 16)}…` : record.content}」 · {new Date(record.savedAt).toLocaleString("zh-CN")} · {record.content.length} 字
                  </span>
                  <span className="flex shrink-0 gap-2">
                    <button type="button" onClick={() => restoreNoteBuffer(record)} className="focus-ring rounded-lg bg-blue-700 px-2.5 py-1 text-2xs font-semibold text-white">恢复草稿</button>
                    <button type="button" onClick={() => discardNoteBuffer(record)} className="focus-ring rounded-lg border border-blue-300 bg-raised px-2.5 py-1 text-2xs text-blue-800">丢弃</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
        <select ref={noteKindRef} name="note_kind" aria-label="补录类型" disabled={busy !== ""} className="focus-ring rounded-xl border border-blue-200 bg-raised px-3 py-2 text-sm"><option value="tongue">舌象</option><option value="pulse">脉象</option><option value="teacher_oral">老师口头信息</option><option value="student_observation">自己观察</option><option value="student_interpretation">个人理解</option></select>
        <textarea
          name="content"
          aria-label="学生补录内容"
          disabled={busy !== ""}
          required
          placeholder="补录内容会明确标记为学生补录，不与医生病历混合。"
          rows={3}
          value={noteDraft}
          onChange={(event) => setNoteDraft(event.target.value)}
          className="focus-ring rounded-xl border border-blue-200 bg-raised p-3 text-sm"
        />
      </div>
      {noteFormError ? (
        <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{noteFormError}</p>
      ) : null}
      <button type="submit" disabled={busy === `note-${selectedDetail.id}`} className="focus-ring mt-3 inline-flex items-center gap-2 rounded-xl bg-blue-700 px-3 py-2 text-sm font-semibold text-white"><Plus size={15} />保存新版本</button>
    </form>
  );
}
