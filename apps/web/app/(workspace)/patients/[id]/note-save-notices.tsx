"use client";

import { RefreshCw, RotateCcw, Search, Trash2 } from "lucide-react";

import { NOTE_EDIT_BUFFER_SOFT_LIMIT } from "@/lib/note-edit-buffer";
import { PENDING_STATUS_VIEW } from "@/lib/pending-save-checks";

import type { NoteWorkspaceState } from "./use-note-workspace";

/** Unconfirmed saves and recoverable local drafts for this work. */
export function NoteSaveNotices({ ws }: { ws: NoteWorkspaceState }) {
  const {
    saveProtectionUnavailable,
    busy,
    pendingChannel,
    pendingChecks,
    dirty,
    recoverableBuffers,
    restoreBuffer,
    discardBuffer,
    describePendingSaveEntry,
    retryPendingSave,
    recheckPendingSaves,
    pendingSummary,
    resumeSessionId,
  } = ws;
  return (
    <>
      {saveProtectionUnavailable ? (
        <p role="alert" className="mb-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          本次保存未能写入本地“待核对”记录：如果保存结果因刷新或断网丢失，将无法自动核对或补交。请检查浏览器存储（隐私模式/配额）后重试；现在仍会尝试提交本次保存。
        </p>
      ) : null}

      {pendingChecks.length ? (
        <div role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">
            有 {pendingSummary.total} 次保存的入库结果尚未确认：{pendingSummary.parts.join("；")}。可稍后再次核对；用原内容重试也不会产生重复版本（同一标识由服务端幂等收敛）。
          </p>
          <p className="mt-1">
            <button type="button" disabled={busy !== "" || !pendingChannel.recheckableCount} onClick={() => void recheckPendingSaves()} className="focus-ring rounded-lg border border-amber-300 bg-raised px-3 py-1.5 text-xs font-semibold text-amber-800 disabled:opacity-60"><Search aria-hidden="true" size={13} />再次核对</button>
          </p>
          <ul className="mt-2 space-y-2">
            {pendingChecks.map((check) => (
              <li key={check.entry.requestId} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 truncate">
                  {describePendingSaveEntry(check.entry)}
                  <span className={`ml-2 rounded px-1.5 py-0.5 text-2xs font-semibold ${PENDING_STATUS_VIEW[check.status].className}`}>
                    {PENDING_STATUS_VIEW[check.status].label}
                  </span>
                </span>
                <span className="flex shrink-0 gap-2">
                  {check.status !== "verifying" ? (
                    <>
                      <button type="button" disabled={busy !== ""} onClick={() => void retryPendingSave(check.entry)} className="focus-ring inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"><RefreshCw aria-hidden="true" size={13} />用原内容重试</button>
                      <button type="button" disabled={busy !== ""} onClick={() => pendingChannel.drop(check.entry)} className="focus-ring inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-raised px-3 py-1.5 text-xs text-amber-800 disabled:opacity-60"><Trash2 aria-hidden="true" size={13} />丢弃记录</button>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!dirty && recoverableBuffers.length ? (
        <div role="status" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">
            检测到 {recoverableBuffers.length} 份未保存的编辑缓冲（每个标签页独立保留，互不覆盖，不会自动删除）：
            {recoverableBuffers.length > NOTE_EDIT_BUFFER_SOFT_LIMIT
              ? `数量较多（超过 ${NOTE_EDIT_BUFFER_SOFT_LIMIT} 份），建议逐条恢复保存，或丢弃不需要的内容。`
              : ""}
          </p>
          <ul className="mt-2 space-y-2">
            {recoverableBuffers.map((record) => {
              const isResumeTarget = Boolean(resumeSessionId && record.sessionId === resumeSessionId);
              return (
                <li
                  key={`${record.versionId}.${record.sessionId}`}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-1 ${isResumeTarget ? "ring-2 ring-amber-500 bg-amber-100/70" : ""}`}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {isResumeTarget ? (
                      <span className="mr-2 inline-block rounded bg-amber-600 px-1.5 py-0.5 text-2xs font-semibold text-white">继续目标</span>
                    ) : null}
                    基于 v{record.version} · {new Date(record.savedAt).toLocaleString("zh-CN")} · {record.text.length} 字
                  </span>
                  <span className="flex shrink-0 gap-2">
                    <button type="button" onClick={() => restoreBuffer(record)} className="focus-ring inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"><RotateCcw aria-hidden="true" size={13} />恢复编辑</button>
                    <button type="button" onClick={() => discardBuffer(record)} className="focus-ring inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-raised px-3 py-1.5 text-xs text-amber-800"><Trash2 aria-hidden="true" size={13} />丢弃</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </>
  );
}
