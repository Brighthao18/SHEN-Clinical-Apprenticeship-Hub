"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { SaveRequest, beginSaveSubmission, clearPendingSave, isDefinitiveSaveRejection, leavesCurrentPage, type PendingSave } from "@/lib/save-request";
import { apiFetch } from "@/lib/api";
import { clearStudentNoteBuffer, listStudentNoteBuffers, readStudentNoteBuffer, writeStudentNoteBuffer, type StudentNoteBuffer } from "@/lib/student-note-buffer";
import { usePendingSaveChannel } from "@/lib/use-pending-save-channel";

export type StudentQuickNoteOptions = {
  patientId: string;
  /** The visit on screen; "" until one is known. */
  selectedId: string;
  initialEncounterId?: string;
  /** 工作台“继续工作”指派的补录会话：自动展开表单并高亮该草稿，恢复仍需显式确认。 */
  initialResumeSessionId?: string;
  /** Re-read one visit's content after a note landed. Never rejects. */
  loadDetail: (encounterId: string) => Promise<void>;
  /** Re-read the visit index (its counts change when a note lands). */
  loadSummary: () => Promise<unknown>;
};

/**
 * Everything behind the quick 学生补录 form on a visit: the draft and its
 * local recovery copies, the leave guards, the one submission path, and the
 * pending-save channel that keeps unconfirmed saves visible until verified.
 * The screen only decides where the pieces are drawn.
 */
export function useStudentQuickNote({
  patientId,
  selectedId,
  initialEncounterId,
  initialResumeSessionId,
  loadDetail,
  loadSummary,
}: StudentQuickNoteOptions) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [busy, setBusy] = useState("");
  // Mirror of the quick student-note textarea. The field itself stays
  // uncontrolled; this mirror only drives the leave/refresh guards so an
  // unsaved sentence can never disappear without a confirm.
  const [noteDraft, setNoteDraft] = useState("");
  const [noteFormError, setNoteFormError] = useState("");
  // Persistent local drafts for the quick form, keyed per encounter + editing
  // session (same isolation as the note editor); offered back as a list,
  // never auto-filled.
  const [noteBufferOffers, setNoteBufferOffers] = useState<StudentNoteBuffer[]>([]);
  const [noteBufferHealthy, setNoteBufferHealthy] = useState(false);
  // True when the LAST student-note save could not be registered locally:
  // the save proceeds, but the UI must stop claiming cross-refresh
  // verification is in place.
  const [noteProtectionUnavailable, setNoteProtectionUnavailable] = useState(false);
  const [studentNotice, setStudentNotice] = useState("");
  // The quick form no longer keeps its own pending-check machinery; see the
  // shared 编辑与保存 channel below (created after loadDetail).
  const noteSave = useRef(new SaveRequest());
  const noteSaving = useRef(false);
  const noteKindRef = useRef<HTMLSelectElement | null>(null);
  // Identifies THIS mounted timeline, so two tabs taking notes on the same
  // encounter keep separate recovery records.
  const timelineSessionRef = useRef("");

  function noteEditingSessionId() {
    if (!timelineSessionRef.current) timelineSessionRef.current = crypto.randomUUID();
    return timelineSessionRef.current;
  }
  const quickNoteDirty = noteDraft.trim().length > 0;

  // The teacher-note editor registers its own beforeunload (with a recovery
  // buffer behind it); the quick form also has a local draft buffer, but a
  // refresh/close still gets this explicit guard first.
  useEffect(() => {
    if (!quickNoteDirty) return;
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    const confirmNavigation = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!anchor || event.defaultPrevented || !leavesCurrentPage(
        event, anchor.getAttribute("href")!, window.location.href,
        anchor.getAttribute("target"), anchor.hasAttribute("download"),
      )) return;
      if (!window.confirm(
        noteBufferHealthy
          ? "学生补录表单有未保存内容；本机缓冲已留存草稿，下次打开该就诊时可恢复。确定继续吗？"
          : "学生补录表单有未保存内容。本地缓冲不可用，离开后内容会丢失，确定继续吗？",
      )) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("beforeunload", confirmLeave);
    document.addEventListener("click", confirmNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", confirmLeave);
      document.removeEventListener("click", confirmNavigation, true);
    };
  }, [quickNoteDirty, noteBufferHealthy]);

  // Debounced local draft for the quick form. If storage is unavailable the
  // confirm guards above stay authoritative.
  useEffect(() => {
    if (!noteOpen || !selectedId || !quickNoteDirty) return;
    const timer = window.setTimeout(() => {
      const kind = noteKindRef.current?.value ?? "tongue";
      const persisted = writeStudentNoteBuffer({
        encounterId: selectedId,
        noteKind: kind,
        content: noteDraft,
        savedAt: new Date().toISOString(),
        sessionId: noteEditingSessionId(),
        // 定位信息：让工作台能直达 /patients/{id}?encounter=… 接续这份草稿。
        patientId,
      });
      setNoteBufferHealthy(persisted);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [noteOpen, selectedId, quickNoteDirty, noteDraft, patientId]);

  // The 编辑与保存 module's pending-save channel: student-note saves whose
  // outcome was never confirmed become visible IMMEDIATELY (核对中) when an
  // encounter is selected, then are marked per entry as their lookups return;
  // a failed verification round leaves them visible — never silently hidden.
  const lookupStudentPendingSave = useCallback(async (entry: PendingSave) => {
    await apiFetch(`/api/v1/encounters/${entry.encounterId}/student-notes/${entry.requestId}`);
    return "已入库";
  }, []);
  const handleStudentPendingLanded = useCallback((labels: string[]) => {
    void labels;
    setStudentNotice("上次未确认的补录保存已核对入库，没有产生重复。");
    // 补录影响当前就诊正文和索引计数；核对命中后刷新正文。
    if (selectedId) void loadDetail(selectedId).catch(() => {
      // Detail refresh failure keeps the notice; content is on the server.
    });
  }, [loadDetail, selectedId]);
  const studentPendingChannel = usePendingSaveChannel({
    kind: "student_note",
    encounterId: selectedId || undefined,
    enabled: Boolean(selectedId),
    lookup: lookupStudentPendingSave,
    onLanded: handleStudentPendingLanded,
    dropConfirmMessage: "确定丢弃这条待重试的补录保存记录吗？其中尚未入库的内容将无法再找回。",
  });
  const studentPendingChecks = studentPendingChannel.checks;

  // 工作台“继续工作”深链（?encounter=…&resume=<sessionId>）：落到该就诊后
  // 展开补录表单并把指派的草稿置顶高亮——绝不自动恢复内容，恢复仍由用户
  // 点击“恢复草稿”显式完成。仅执行一次；记录已不存在时安静跳过。
  const resumeAppliedRef = useRef(false);
  useEffect(() => {
    if (!initialResumeSessionId || !selectedId || selectedId !== initialEncounterId) return;
    const timer = window.setTimeout(() => {
      if (resumeAppliedRef.current) return;
      if (!readStudentNoteBuffer(selectedId, initialResumeSessionId)) return;
      resumeAppliedRef.current = true;
      setNoteFormError("");
      setStudentNotice("");
      setNoteBufferOffers(
        listStudentNoteBuffers(selectedId).filter((item) => item.content !== noteDraft),
      );
      setNoteOpen(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedId, initialEncounterId, initialResumeSessionId, noteDraft]);

  // The quick student-note form keeps a local draft buffer, but the guards
  // still ask before discarding an in-progress sentence, whether the form
  // unmounts via the toggle or via an encounter switch.
  function confirmQuickNoteLeave() {
    if (noteSaving.current) return false;
    if (!quickNoteDirty) return true;
    return window.confirm(
      noteBufferHealthy
        ? "学生补录表单有未保存内容；本机缓冲已留存草稿，下次打开该就诊时可恢复。确定继续吗？"
        : "学生补录表单有未保存内容。本地缓冲不可用，离开后内容会丢失，确定继续吗？",
    );
  }

  function toggleQuickNote() {
    if (noteOpen) {
      if (!confirmQuickNoteLeave()) return;
      setNoteOpen(false);
      setNoteDraft("");
      setNoteFormError("");
      setNoteBufferOffers([]);
      return;
    }
    setNoteFormError("");
    setStudentNotice("");
    // Offer (never auto-fill) this encounter's local drafts from every
    // editing session, excluding one identical to the current field text.
    const offers = listStudentNoteBuffers(selectedId).filter(
      (record) => record.content !== noteDraft,
    );
    setNoteBufferOffers(offers);
    setNoteOpen(true);
  }

  function restoreNoteBuffer(record: StudentNoteBuffer) {
    // Write THIS session's copy BEFORE clearing the original: between
    // restore and the first debounced autosave there is otherwise no
    // persisted copy, and a refresh in that window would lose the text.
    const replacement: StudentNoteBuffer = {
      ...record,
      sessionId: noteEditingSessionId(),
      savedAt: new Date().toISOString(),
      patientId,
    };
    const persisted = writeStudentNoteBuffer(replacement);
    if (persisted && record.sessionId !== noteEditingSessionId()) {
      clearStudentNoteBuffer(record.encounterId, record.sessionId);
    }
    setNoteBufferHealthy(persisted);
    setNoteDraft(record.content);
    const options = noteKindRef.current?.options;
    if (noteKindRef.current && options) {
      for (let index = 0; index < options.length; index += 1) {
        if (options[index].value === record.noteKind) {
          noteKindRef.current.value = record.noteKind;
          break;
        }
      }
    }
    setNoteBufferOffers(
      listStudentNoteBuffers(record.encounterId).filter((item) => item.content !== record.content),
    );
    setStudentNotice(
      `已恢复 ${new Date(record.savedAt).toLocaleString("zh-CN")} 的补录草稿。` +
        (persisted ? "" : "注意：本地无法写入新的恢复副本，原缓冲保留，请尽快保存。"),
    );
  }

  function discardNoteBuffer(record: StudentNoteBuffer) {
    clearStudentNoteBuffer(record.encounterId, record.sessionId);
    setNoteBufferOffers((current) =>
      current.filter((item) => item.sessionId !== record.sessionId),
    );
  }

  async function addNote(event: FormEvent<HTMLFormElement>, encounterId: string) {
    event.preventDefault();
    if (noteSaving.current) return;
    noteSaving.current = true;
    setBusy(`note-${encounterId}`);
    setNoteFormError("");
    const form = new FormData(event.currentTarget);
    const payload = {
      note_kind: String(form.get("note_kind") ?? ""),
      content: String(form.get("content") ?? ""),
    };
    // The 编辑与保存 module's ONE submission path: continue the unresolved
    // pending request when the SAME revision is re-saved after a refresh
    // (restored draft, unchanged content and kind), otherwise mint a fresh
    // request id — and always register the pending record BEFORE the request
    // leaves the browser.
    const submission = beginSaveSubmission({
      kind: "student_note",
      filter: { encounterId, patientId },
      payload,
      inMemory: noteSave.current,
      identityPayload: JSON.stringify({ encounterId, ...payload }),
      // 定位信息：让工作台能把这条待核对保存与本编辑会话的草稿归为一个工作条目。
      sessionId: noteEditingSessionId(),
    });
    setNoteProtectionUnavailable(!submission.recorded);
    try {
      await apiFetch(`/api/v1/encounters/${encounterId}/student-notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: submission.body,
      });
      clearPendingSave(submission.requestId);
      setNoteProtectionUnavailable(false);
      noteSave.current.complete();
      clearStudentNoteBuffer(encounterId, noteEditingSessionId());
      setNoteDraft("");
      setNoteOpen(false);
      setNoteBufferOffers([]);
      // 补录影响当前就诊正文和索引计数，两处都要刷新。
      await loadDetail(encounterId);
      try {
        await loadSummary();
      } catch {
        // 索引刷新失败不阻塞主流程；正文已更新。
      }
    } catch (reason) {
      // 保存失败必须就地可见；全局错误在此页面不会渲染。
      if (isDefinitiveSaveRejection(reason)) {
        clearPendingSave(submission.requestId);
        setNoteProtectionUnavailable(false);
      } else {
        // The request may have landed or may still be in flight: surface the
        // pending record NOW (暂未查到) instead of waiting for the next
        // encounter selection to notice it.
        studentPendingChannel.surfaceUnresolved(submission.requestId);
      }
      setNoteFormError(reason instanceof Error ? reason.message : "保存学习笔记失败，已填内容仍保留在表单中");
    } finally {
      noteSaving.current = false;
      setBusy("");
    }
  }

  async function retryStudentPendingSave(entry: PendingSave) {
    if (!entry.encounterId || noteSaving.current) return;
    noteSaving.current = true;
    setBusy(`note-${entry.encounterId}`);
    setNoteFormError("");
    setStudentNotice("");
    try {
      // Exact replay: the recorded body (request id included) is re-sent
      // byte-for-byte, so a save that DID land can never be duplicated.
      await apiFetch(`/api/v1/encounters/${entry.encounterId}/student-notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: entry.body,
      });
      clearPendingSave(entry.requestId);
      studentPendingChannel.resolveLanded(entry.requestId);
      setStudentNotice("已补交上次未完成的补录保存；请求标识保持一致，不会产生重复。表单中未保存的内容保持不变。");
      await loadDetail(entry.encounterId);
      try {
        await loadSummary();
      } catch {
        // 索引刷新失败不阻塞主流程。
      }
    } catch (reason) {
      // A rejected REPLAY proves nothing about the original attempt — the
      // record stays until it verifies as landed or the user drops it.
      setNoteFormError(
        reason instanceof Error
          ? `补交未完成的保存失败：${reason.message}（待核对记录已保留，可稍后再次核对或重试）`
          : "补交未完成的保存失败（待核对记录已保留）",
      );
    } finally {
      noteSaving.current = false;
      setBusy("");
    }
  }

  async function recheckStudentPendingSaves() {
    if (noteSaving.current || studentPendingChannel.checking || !studentPendingChannel.recheckableCount) return;
    noteSaving.current = true;
    setBusy("student-pending-check");
    setNoteFormError("");
    // Failures surface per entry (核对失败) instead of as a global error, so
    // the records themselves stay the source of truth.
    const landed = await studentPendingChannel.recheck();
    if (landed.length) {
      setStudentNotice("再次核对完成：部分保存已核对入库，没有产生重复。");
      try {
        await loadDetail(selectedId);
      } catch {
        // 正文刷新失败不影响核对结论。
      }
    } else {
      setStudentNotice("再次核对完成：仍未查到这些保存的入库结果。");
    }
    noteSaving.current = false;
    setBusy("");
  }

  function dropStudentPendingSaveEntry(entry: PendingSave) {
    studentPendingChannel.drop(entry);
  }

  /** The visit on screen changed (after the leave guards agreed): start clean. */
  function resetForEncounterSwitch() {
    setNoteOpen(false);
    setNoteDraft("");
    setNoteFormError("");
    setNoteBufferOffers([]);
    setStudentNotice("");
    studentPendingChannel.resetScope();
  }

  return {
    noteOpen,
    busy,
    noteDraft,
    setNoteDraft,
    noteFormError,
    noteBufferOffers,
    noteProtectionUnavailable,
    studentNotice,
    noteKindRef,
    studentPendingChannel,
    studentPendingChecks,
    confirmQuickNoteLeave,
    toggleQuickNote,
    restoreNoteBuffer,
    discardNoteBuffer,
    addNote,
    retryStudentPendingSave,
    recheckStudentPendingSaves,
    dropStudentPendingSaveEntry,
    resetForEncounterSwitch,
  };
}

export type StudentQuickNote = ReturnType<typeof useStudentQuickNote>;
