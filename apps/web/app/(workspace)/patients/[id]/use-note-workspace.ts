"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { SaveRequest, beginSaveSubmission, clearPendingSave, isDefinitiveSaveRejection, type PendingSave } from "@/lib/save-request";
import { apiFetch } from "@/lib/api";
import { canSaveNoteVersion, hasAiDraftForSourceContext, isNoteContentDirty } from "@/lib/note-interaction-guards";
import { clearNoteEditBuffer, listNoteEditBuffers, writeNoteEditBuffer, type NoteEditBuffer } from "@/lib/note-edit-buffer";
import { describePendingSave, pendingCheckSummary } from "@/lib/pending-save-checks";
import { findOutOfScopeReferences } from "@/lib/note-evidence-scope";
import { isNewestVersion, mergeNoteVersion } from "@/lib/note-version-merge";
import { isPreviewForSelection, type EvidencePreviewData } from "@/lib/note-evidence-preview";
import { usePendingSaveChannel } from "@/lib/use-pending-save-channel";

import { structuredRefIdsOf } from "./note-export";
import { type NoteHistory, type NoteVersionData } from "./note-types";

export type NoteWorkspaceOptions = {
  noteId: string;
  onChanged?: () => void | Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
  /** 工作台“继续工作”指派的编辑会话：只用于高亮对应缓冲，恢复仍需显式确认。 */
  resumeSessionId?: string;
};

/**
 * Everything behind one work's editor: its version history, the unsaved
 * edit and its local recovery copies, the single save path with its
 * pending-save channel, evidence re-selection and regeneration. Versions
 * are append-only — nothing here overwrites a stored version. The views
 * in note-editor.tsx only draw what this hook returns.
 */
export function useNoteWorkspace({ noteId, onChanged, onDirtyChange, resumeSessionId }: NoteWorkspaceOptions) {
  const [history, setHistory] = useState<NoteHistory | null>(null);
  const [selectedId, setSelectedId] = useState("");
  // Unsaved edits are keyed to the version they started from; switching
  // versions or reloading shows that version's stored content again.
  const [edit, setEdit] = useState<{ versionId: string; text: string } | null>(null);
  // Recovery records for this note across ALL editing sessions (tabs, prior
  // visits). Offered back as a list when the editor is clean; each record is
  // cleared only when its own edit is saved, restored, or discarded.
  const [buffers, setBuffers] = useState<NoteEditBuffer[]>([]);
  // Whether the last buffer write actually persisted. When storage is
  // unavailable the dirty-confirm guards stay authoritative.
  const [bufferHealthy, setBufferHealthy] = useState(true);
  // The 编辑与保存 module's pending-save channel is wired right after the
  // notice state below (it writes mount notices through setNotice).
  // True when the LAST save could not be registered locally: the save still
  // proceeds, but cross-refresh verification/replay is NOT in place and the
  // UI must say so instead of claiming protection.
  const [saveProtectionUnavailable, setSaveProtectionUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const saving = useRef(false);
  const saveRequest = useRef(new SaveRequest());
  // Identifies THIS mounted editor, so two tabs (or two visits) writing
  // recovery records for the same note never overwrite each other.
  const sessionRef = useRef("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // The 编辑与保存 module's pending-save channel: every save whose outcome
  // was never confirmed (lost response, refresh, crash) is shown IMMEDIATELY
  // as 核对中 and marked per entry as its lookup returns; a failed
  // verification round leaves records visible — never silently hidden.
  const lookupPendingSave = useCallback(async (entry: PendingSave) => {
    const version = await apiFetch<NoteVersionData>(`/api/v1/notes/versions/${entry.requestId}`);
    return `v${version.version}`;
  }, []);
  const handlePendingLanded = useCallback((labels: string[]) => {
    setNotice(`上次未确认的保存已核对入库（${labels.join("、")}），没有产生重复版本。`);
  }, []);
  const pendingChannel = usePendingSaveChannel({
    kind: "note_revision",
    noteId,
    lookup: lookupPendingSave,
    onLanded: handlePendingLanded,
    dropConfirmMessage: "确定丢弃这条待重试保存记录吗？其中尚未入库的正文将无法再找回。",
  });
  const pendingChecks = pendingChannel.checks;

  function editingSessionId() {
    if (!sessionRef.current) sessionRef.current = crypto.randomUUID();
    return sessionRef.current;
  }

  const refreshBuffers = useCallback(() => {
    setBuffers(listNoteEditBuffers(noteId));
  }, [noteId]);

  // Parents render this workspace with key={noteId}: every instance serves
  // exactly one note, so history, unsaved edits and notices can never leak
  // across notes, and a response that outlives a note switch lands on an
  // unmounted instance where its state updates are no-ops.
  useEffect(() => {
    let active = true;
    apiFetch<NoteHistory>(`/api/v1/notes/${noteId}`)
      .then((data) => {
        if (!active) return;
        setHistory(data);
        setError("");
        setBuffers(listNoteEditBuffers(noteId));
      })
      .catch((reason: Error) => {
        if (active) setError(reason.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [noteId]);

  const selected =
    history?.versions.find((item) => item.id === selectedId) ?? history?.versions.at(-1);
  const displayedContent =
    edit && selected && edit.versionId === selected.id ? edit.text : selected?.content ?? "";
  const dirty = Boolean(
    selected && isNoteContentDirty(selected.content, displayedContent),
  );
  // Records still worth offering: their text differs from what the base
  // version already stores (a missing base version stays offerable so the
  // user decides, never a silent drop).
  const recoverableBuffers = history
    ? buffers.filter((record) => {
        const base = history.versions.find((item) => item.id === record.versionId);
        return !base || base.content !== record.text;
      })
    : [];

  // Debounced autosave of the recovery buffer while editing. If storage is
  // unavailable the dirty-confirm guards stay authoritative.
  useEffect(() => {
    if (!edit || !dirty) return;
    const version = history?.versions.find((item) => item.id === edit.versionId);
    if (!version) return;
    const timer = window.setTimeout(() => {
      const next: NoteEditBuffer = {
        noteId,
        versionId: version.id,
        version: version.version,
        text: edit.text,
        savedAt: new Date().toISOString(),
        sessionId: editingSessionId(),
      };
      const persisted = writeNoteEditBuffer(next);
      setBufferHealthy(persisted);
      if (persisted) refreshBuffers();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [dirty, edit, history, noteId, refreshBuffers]);

  // Surface unsaved changes so a parent that switches notes can ask first;
  // the unmount cleanup clears the flag when this editor goes away.
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;

    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    const confirmLinkNavigation = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!anchor || anchor.getAttribute("target") === "_blank" || anchor.hasAttribute("download")) {
        return;
      }
      if (!window.confirm("当前笔记有未保存修改。离开后这些修改会丢失，确定离开吗？")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("beforeunload", confirmLeave);
    document.addEventListener("click", confirmLinkNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", confirmLeave);
      document.removeEventListener("click", confirmLinkNavigation, true);
    };
  }, [dirty]);

  async function run(action: string, task: () => Promise<NoteVersionData>, message: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      const version = await task();
      if (action !== "regen") saveRequest.current.complete();
      // Merge by version id and order by version number: a late/idempotent
      // response must never duplicate a row or depend on arrival order.
      setHistory((current) => (current ? { ...current, ...mergeNoteVersion(current, version) } : current));
      // Move to the saved version only when it is actually the newest one; a
      // replayed older version stays in the dropdown without yanking the
      // selection backwards.
      if (history && isNewestVersion(mergeNoteVersion(history, version).versions, version)) {
        setSelectedId(version.id);
      }
      setEdit(null);
      // AI generation must not erase user edits from the recovery buffer.
      // A completed save clears only THIS session's record for the version
      // it was based on; other tabs' records stay untouched.
      if (action !== "regen" && selected) {
        clearNoteEditBuffer(noteId, selected.id, editingSessionId());
        refreshBuffers();
      }
      // 采用后的确定性正文检查：依据换了但正文没动时，“正文待核对”必须
      // 立刻说出来，不能让替换依据哈希看起来像核对已完成。
      let finalMessage = message;
      if (action === "adopt") {
        const pending = findOutOfScopeReferences(version.content, version.evidence_encounters, {
          knownEncounterIds: knownEncounterIds(),
          structuredRefIds: structuredRefIdsOf(version),
        });
        if (pending.length) {
          finalMessage =
            `${message} 注意：已更新依据，正文待核对——正文/证据引用仍指向范围外标识（` +
            `${pending.map((finding) => finding.identifier.slice(0, 8)).join("、")}…），请核对后再定稿。`;
        }
      }
      setNotice(finalMessage);
      try {
        await onChanged?.();
      } catch {
        setNotice(`${message} 笔记列表刷新失败，已保存内容仍然保留，请稍后刷新列表。`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "操作失败");
    } finally {
      saving.current = false;
      setBusy("");
    }
  }

  // 已知就诊全集：本作品全部版本引用过的就诊 + 选择器加载过的患者就诊
  // 列表。只有出现在这里的标识才能被断言为“范围外就诊”；其余 UUID 一律
  // 按“未识别标识”提示（可能是作品/文档等其他 ID）。
  function knownEncounterIds(): string[] {
    const ids = new Set<string>();
    for (const version of history?.versions ?? []) {
      for (const id of version.evidence_encounters) ids.add(id.toLowerCase());
    }
    for (const row of evidencePreview?.patient_encounters ?? []) ids.add(row.id.toLowerCase());
    return [...ids];
  }

  function saveRevision(
    final: boolean,
    adoptEvidence = false,
    evidenceOverride?: string[],
    previewToken?: string,
  ) {
    if (busy || !selected) return;
    // 修改文字沿用常规保存门槛；采用新资料只要求有内容——即使文字未改，
    // 依据更新本身也是有意义的新版本。
    if (!adoptEvidence && !canSaveNoteVersion(selected.version_type, selected.content, displayedContent, final)) return;
    if (adoptEvidence && (displayedContent.trim().length === 0 || !previewToken)) return;
    // 保存最终版确认的是“正文与所选依据的一致性”：正文仍引用范围外标识
    // 时显式让用户确认，而不是悄悄把待核对状态定稿。
    if (final) {
      const pending = findOutOfScopeReferences(displayedContent, selected.evidence_encounters, {
        knownEncounterIds: knownEncounterIds(),
        structuredRefIds: structuredRefIdsOf(selected),
      });
      if (
        pending.length &&
        !window.confirm(
          `正文仍引用依据范围之外的标识（${pending.length} 个）。\n\n` +
            "保存最终版表示你确认正文与所选依据一致。如需保留这些引用，请先取消，再调整依据范围或修改正文。\n\n仍要保存最终版吗？",
        )
      ) {
        return;
      }
    }
    const payload: Record<string, unknown> = { content: displayedContent, final, based_on_version_id: selected.id };
    if (adoptEvidence) {
      // 采用新资料整理：显式的新依据集合 + 预览凭证。服务端按当前数据库
      // 重算并比对凭证：预览后材料已变化即拒绝，用户必须重新预览确认。
      payload.evidence_encounter_ids = evidenceOverride ?? selected.evidence_encounters;
      payload.preview_token = previewToken;
    }
    // The 编辑与保存 module's ONE submission path: continue the unresolved
    // pending request when the SAME revision is re-saved after a refresh
    // (so server idempotency keeps covering it), otherwise mint a fresh
    // request id — and always register the pending record BEFORE the request
    // leaves the browser.
    const submission = beginSaveSubmission({
      kind: "note_revision",
      filter: { noteId },
      payload,
      inMemory: saveRequest.current,
      // 定位信息：让工作台能把这条待核对保存与本编辑会话的缓冲归为一个工作条目。
      sessionId: editingSessionId(),
    });
    setSaveProtectionUnavailable(!submission.recorded);
    const action = final ? "final" : adoptEvidence ? "adopt" : "draft";
    const message = final
      ? "已保存最终版本。"
      : adoptEvidence
        ? "已按当前资料整理并保存新版本（依据已更新）。"
        : "已保存草稿版本。";
    return run(action, async () => {
      try {
        const version = await apiFetch<NoteVersionData>(`/api/v1/notes/${noteId}/revisions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: submission.body,
        });
        clearPendingSave(submission.requestId);
        setSaveProtectionUnavailable(false);
        return version;
      } catch (reason) {
        if (isDefinitiveSaveRejection(reason)) {
          clearPendingSave(submission.requestId);
          setSaveProtectionUnavailable(false);
        } else {
          // The request may have landed or may still be in flight: surface
          // the pending record NOW (暂未查到) instead of waiting for the
          // next mount to notice it.
          pendingChannel.surfaceUnresolved(submission.requestId);
        }
        throw reason;
      }
    }, message);
  }

  // “更新依据”唯一入口（医案与跟师笔记共用）：打开时默认选中当前版本的
  // 就诊集合，先预览“拟新增/拟移除/材料哪里变了”，用户明确采用后才生成
  // 新版本。跟师笔记保持固定一次就诊的范围约束；预览命中无法唯一配对的
  // 处方对比时与采用路径同样 fail closed。
  const [evidencePanelOpen, setEvidencePanelOpen] = useState(false);
  const [evidenceDraft, setEvidenceDraft] = useState<string[]>([]);
  const [evidencePreview, setEvidencePreview] = useState<EvidencePreviewData | null>(null);
  const [evidencePreviewState, setEvidencePreviewState] = useState({ loading: false, error: "" });
  // 响应归属保护：每次预览请求递增序号，只有“最后一次发出”的请求才允许
  // 写入界面。快速连续勾选时，先发后至的旧响应在这里被丢弃，确认框的
  // 增减数量永远对应最后一次选择。
  const evidencePreviewSeq = useRef(0);
  const isTeacherNote = history?.note_type === "teacher_note";

  function loadEvidencePreview(ids: string[], basedOnVersionId: string) {
    const requestSeq = ++evidencePreviewSeq.current;
    setEvidencePreviewState({ loading: true, error: "" });
    apiFetch<EvidencePreviewData>(`/api/v1/notes/${noteId}/evidence-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        based_on_version_id: basedOnVersionId,
        evidence_encounter_ids: ids,
      }),
    })
      .then((data) => {
        if (requestSeq !== evidencePreviewSeq.current) return;
        setEvidencePreview(data);
        setEvidencePreviewState({ loading: false, error: "" });
      })
      .catch((reason: Error) => {
        if (requestSeq !== evidencePreviewSeq.current) return;
        setEvidencePreview(null);
        setEvidencePreviewState({ loading: false, error: reason.message });
      });
  }

  function openEvidencePanel() {
    if (!selected || busy) return;
    if (selected.evidence_encounters.length === 0) {
      setError("当前版本没有来源就诊记录，无法更新依据。");
      return;
    }
    if (isTeacherNote && selected.evidence_encounters.length !== 1) {
      setError("跟师笔记必须且只能关联一次就诊，无法在此更新依据。");
      return;
    }
    // 默认选中当前版本的就诊集合（跟师笔记即其固定的那次就诊）。
    const draft = [...selected.evidence_encounters];
    setEvidenceDraft(draft);
    setEvidencePanelOpen(true);
    loadEvidencePreview(draft, selected.id);
  }

  function closeEvidencePanel() {
    evidencePreviewSeq.current += 1;
    setEvidencePanelOpen(false);
    setEvidenceDraft([]);
    setEvidencePreview(null);
    setEvidencePreviewState({ loading: false, error: "" });
  }

  function toggleEvidenceEncounter(id: string) {
    const picked = evidenceDraft.includes(id)
      ? evidenceDraft.filter((item) => item !== id)
      : [...evidenceDraft, id];
    // 保持时间线顺序：按服务端返回的候选列表排序（首次加载前保持原序）。
    const ordered = evidencePreview
      ? evidencePreview.patient_encounters
          .map((row) => row.id)
          .filter((value) => picked.includes(value))
      : picked;
    setEvidenceDraft(ordered);
    if (ordered.length && selected) loadEvidencePreview(ordered, selected.id);
    else {
      // 空范围不允许采用：作废在途响应并清空预览。
      evidencePreviewSeq.current += 1;
      setEvidenceDraft([]);
      setEvidencePreview(null);
      setEvidencePreviewState({ loading: false, error: "" });
    }
  }

  // 只有“回显版本 = 所选版本、回显集合 = 当前勾选”的预览才可用于展示与
  // 确认（服务端回显 + isPreviewForSelection 双保险，乱序响应永不参与）。
  const activePreview =
    evidencePreview && selected && isPreviewForSelection(evidencePreview, selected.id, evidenceDraft)
      ? evidencePreview
      : null;

  function adoptSelectedEvidence() {
    if (busy || !selected || !activePreview) return;
    if (!evidenceDraft.length || displayedContent.trim().length === 0) return;
    const { added, removed } = activePreview.proposal;
    const scopeLine = isTeacherNote
      ? `将基于 v${selected.version} 按当前数据库资料重算该作品的依据（跟师笔记范围固定为这一诊），`
      : `将把 v${selected.version} 的依据调整为所选 ${evidenceDraft.length} 次就诊（拟新增 ${added.length} 次、拟移除 ${removed.length} 次），按当前数据库资料重算依据，`;
    const message =
      scopeLine +
      "并把正在编辑的文字保存为新草稿。\n\n" +
      "历史版本与其依据不会被改动；AI 草稿不会被自动重新生成；正文也不会被自动改写。若采用前资料再次变化，服务端会拒绝并要求重新预览。确定继续吗？";
    if (!window.confirm(message)) return;
    closeEvidencePanel();
    return saveRevision(false, true, [...evidenceDraft], activePreview.proposal.preview_token);
  }

  function regenerate() {
    if (saving.current) return;
    const latest = history?.versions.at(-1);
    const sameContext = Boolean(
      latest &&
        hasAiDraftForSourceContext(
          history?.versions ?? [],
          latest.source_context_hash,
        ),
    );
    const warnings = [
      dirty ? "当前未保存修改不会进入新草稿。" : "",
      sameContext
        ? "当前来源上下文与已有 AI 草稿相同；继续会再次调用 Provider，并追加一个新版本。"
        : "",
    ].filter(Boolean);
    if (warnings.length && !window.confirm(`${warnings.join("\n")}\n\n仍要重新生成吗？`)) {
      return;
    }
    if (dirty && selected) {
      const recovery: NoteEditBuffer = {
        noteId, versionId: selected.id, version: selected.version,
        text: displayedContent, savedAt: new Date().toISOString(),
        sessionId: editingSessionId(),
      };
      if (!writeNoteEditBuffer(recovery)) {
        setBufferHealthy(false);
        setError("未保存编辑暂时无法写入恢复缓冲。请先保存草稿，再重新生成。");
        return;
      }
      setBufferHealthy(true);
      refreshBuffers();
    }
    return run("regen", () => apiFetch<NoteVersionData>(`/api/v1/notes/${noteId}/regenerate`, { method: "POST" }), "已生成新的 AI 草稿版本，旧版本保留。");
  }

  function selectVersion(nextId: string) {
    if (nextId === selected?.id) return;
    const nextVersion = history?.versions.find((item) => item.id === nextId);
    if (!nextVersion) return;
    // With a healthy local buffer the unsaved edits stay recoverable, so no
    // confirm is needed; flush the buffer synchronously first so keystrokes
    // from inside the debounce window are not lost, and switching back later
    // offers 恢复编辑.
    if (dirty && edit && selected) {
      const flushed: NoteEditBuffer = {
        noteId,
        versionId: selected.id,
        version: selected.version,
        text: edit.text,
        savedAt: new Date().toISOString(),
        sessionId: editingSessionId(),
      };
      const persisted = writeNoteEditBuffer(flushed);
      setBufferHealthy(persisted);
      if (persisted) refreshBuffers();
      if (!persisted &&
        !window.confirm("当前版本有未保存修改且本地编辑缓冲不可用，切换后修改会丢失，确定切换吗？")
      ) {
        return;
      }
    }
    setSelectedId(nextId);
    setEdit(null);
    setNotice("");
    // 依据范围面板绑定“打开时所查看的版本”；切换版本即整体重置，避免
    // 旧版本的预览/勾选被带到新版本上。
    closeEvidencePanel();
  }

  function restoreBuffer(record: NoteEditBuffer) {
    const version = history?.versions.find((item) => item.id === record.versionId);
    if (!version) {
      // Versions are append-only, so a missing base version is unexpected;
      // recovery failed, and recovery failure must never drop text quietly.
      if (
        !window.confirm(
          "该编辑缓冲基于的版本已不存在，无法自动恢复。确定丢弃这份未保存内容吗？",
        )
      ) {
        return;
      }
      clearNoteEditBuffer(noteId, record.versionId, record.sessionId);
      refreshBuffers();
      return;
    }
    // Write THIS session's copy BEFORE clearing the original: between
    // restore and the first debounced autosave there is otherwise no
    // persisted copy, and a refresh in that window would lose the text.
    const replacement: NoteEditBuffer = {
      ...record,
      sessionId: editingSessionId(),
      savedAt: new Date().toISOString(),
    };
    const persisted = writeNoteEditBuffer(replacement);
    if (persisted && record.sessionId !== editingSessionId()) {
      // A reliable copy now exists under this session; the original may go.
      // (Same-session records share the record's key — the write above
      // already replaced it in place, and clearing here would delete the
      // fresh copy.)
      clearNoteEditBuffer(noteId, record.versionId, record.sessionId);
    }
    setBufferHealthy(persisted);
    setSelectedId(version.id);
    setEdit({ versionId: version.id, text: record.text });
    refreshBuffers();
    setNotice(
      `已恢复 ${new Date(record.savedAt).toLocaleString("zh-CN")} 的未保存编辑（基于 v${record.version}）。` +
        (persisted ? "" : "注意：本地无法写入新的恢复副本，原缓冲保留，请尽快保存草稿。"),
    );
  }

  function discardBuffer(record: NoteEditBuffer) {
    clearNoteEditBuffer(noteId, record.versionId, record.sessionId);
    refreshBuffers();
    setNotice("");
  }

  function describePendingSaveEntry(entry: PendingSave) {
    return describePendingSave(entry, { finalTag: true });
  }

  async function retryPendingSave(entry: PendingSave) {
    if (saving.current) return;
    saving.current = true;
    setBusy("pending-retry");
    setError("");
    try {
      // Exact replay: the recorded body (request id included) is re-sent
      // byte-for-byte, so a save that DID land can never be duplicated.
      const version = await apiFetch<NoteVersionData>(`/api/v1/notes/${noteId}/revisions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: entry.body,
      });
      clearPendingSave(entry.requestId);
      pendingChannel.resolveLanded(entry.requestId);
      // Merge by version id / version number: the replay may return a version
      // this tab already knows (the save HAD landed) or an older one — never
      // duplicate a row or let arrival order decide what "latest" is.
      setHistory((current) => (current ? { ...current, ...mergeNoteVersion(current, version) } : current));
      // The replay must never clobber work in progress: switch the editor to
      // the replayed version only when there is no unsaved edit AND it is the
      // newest version; otherwise the user keeps their current position and
      // picks the version up in the history dropdown.
      if (!dirty && history && isNewestVersion(mergeNoteVersion(history, version).versions, version)) {
        setSelectedId(version.id);
      }
      refreshBuffers();
      setNotice(
        `已补交上次未完成的保存（v${version.version}）；请求标识保持一致，不会产生重复版本。` +
          (dirty ? "你当前的编辑保持不变。" : ""),
      );
      try {
        await onChanged?.();
      } catch {
        setNotice("已补交保存，但笔记列表刷新失败，请稍后刷新列表。");
      }
    } catch (reason) {
      // A rejected REPLAY proves nothing about the original attempt — the
      // record stays until it verifies as landed or the user drops it.
      setError(
        reason instanceof Error
          ? `补交未完成的保存失败：${reason.message}（待核对记录已保留，可稍后再次核对或重试）`
          : "补交未完成的保存失败（待核对记录已保留）",
      );
    } finally {
      saving.current = false;
      setBusy("");
    }
  }

  async function recheckPendingSaves() {
    if (saving.current || pendingChannel.checking || !pendingChannel.recheckableCount) return;
    saving.current = true;
    setBusy("pending-check");
    setError("");
    // Failures surface per entry (核对失败) instead of as a global error, so
    // the records themselves stay the source of truth.
    const landed = await pendingChannel.recheck();
    if (landed.length) {
      setNotice(`再次核对完成：${landed.join("、")} 已入库，没有产生重复版本。`);
      try {
        await onChanged?.();
      } catch {
        // 列表刷新失败不阻塞核对结论。
      }
    } else {
      setNotice("再次核对完成：仍未查到这些保存的入库结果。");
    }
    saving.current = false;
    setBusy("");
  }

  const selectedVersions = history?.versions ?? [];
  const selectedVersionIndex = selected
    ? selectedVersions.findIndex((item) => item.id === selected.id)
    : -1;
  const previousVersion = selectedVersionIndex > 0 ? selectedVersions[selectedVersionIndex - 1] : undefined;

  const pendingSummary = pendingCheckSummary(pendingChecks);


  const evidenceRefs = selected?.structured_output?.evidence_refs ?? [];
  // 正文范围的确定性检查（随编辑实时更新）：呈现文本的系统附录只含范围内
  // ID，因此命中必来自正文本身或 AI 证据引用。
  const scopeFindings = selected
    ? findOutOfScopeReferences(displayedContent, selected.evidence_encounters, {
        knownEncounterIds: knownEncounterIds(),
        structuredRefIds: structuredRefIdsOf(selected),
      })
    : [];

  return {
    history,
    setEdit,
    bufferHealthy,
    saveProtectionUnavailable,
    loading,
    busy,
    error,
    notice,
    pendingChannel,
    pendingChecks,
    selected,
    displayedContent,
    dirty,
    recoverableBuffers,
    saveRevision,
    evidencePanelOpen,
    evidenceDraft,
    evidencePreview,
    evidencePreviewState,
    isTeacherNote,
    openEvidencePanel,
    closeEvidencePanel,
    toggleEvidenceEncounter,
    activePreview,
    adoptSelectedEvidence,
    regenerate,
    selectVersion,
    restoreBuffer,
    discardBuffer,
    describePendingSaveEntry,
    retryPendingSave,
    recheckPendingSaves,
    previousVersion,
    pendingSummary,
    evidenceRefs,
    scopeFindings,
    resumeSessionId,
  };
}

export type NoteWorkspaceState = ReturnType<typeof useNoteWorkspace>;
