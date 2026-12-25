"use client";

import {
  BookOpenText,
  BrainCircuit,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPlus,
  ExternalLink,
  FileImage,
  GitCompareArrows,
  ScrollText,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { ProvenanceBadge } from "@/components/provenance-badge";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { RefreshNotice } from "@/components/ui/refresh-notice";
import { CardSkeleton, Skeleton } from "@/components/ui/skeleton";
import { apiContentUrl } from "@/lib/api";
import { prefetchApi, reloadApi, useApiQuery } from "@/lib/use-api-query";

import {
  CASE_RECORD_TOOL_ID,
  ClinicalToolsSection,
  LONGITUDINAL_TOOL_ID,
  openClinicalTool,
} from "./clinical-tools-section";
import { EncounterDateIndex, EncounterDateSelect } from "./encounter-date-index";
import { EncounterAnnotations, EncounterClinicalRecord } from "./encounter-record";
import { formatDay, type Encounter, type PatientSummary } from "./patient-types";
import { PatientWorksList } from "./patient-works-list";
import { DiffRequest, PrescriptionDiffPanel } from "./prescription-diff-panel";
import { StudentQuickNoteForm, StudentSaveNotices } from "./student-quick-note";
import { TeacherNotePanel } from "./teacher-note-panel";
import { useStudentQuickNote } from "./use-student-quick-note";

const encounterPath = (patientId: string, encounterId: string) =>
  `/api/v1/patients/${patientId}/encounters/${encounterId}`;

function PatientWorkspaceSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="正在打开患者工作区">
      <div className="surface rounded-2xl p-5 sm:p-6">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="mt-3 h-8 w-48" />
        <Skeleton className="mt-3 h-3.5 w-40" />
      </div>
      <div className="mt-5 lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:gap-5">
        <Skeleton className="hidden h-72 rounded-2xl lg:block" />
        <CardSkeleton lines={8} label="正在读取就诊内容" />
      </div>
    </div>
  );
}

/**
 * The patient workspace: the visit index on one side, the selected visit's
 * record with its notes and tools on the other. Data comes through the
 * in-memory read cache, so returning to a patient or a visit already seen
 * paints at once and refreshes behind the scenes; each concern (record,
 * quick notes, tools, works) lives in its own module beside this one.
 */
export function PatientTimeline({
  patientId,
  initialEncounterId,
  initialResumeSessionId,
}: {
  patientId: string;
  initialEncounterId?: string;
  /** 工作台“继续工作”指派的补录会话：自动展开表单并高亮该草稿，恢复仍需显式确认。 */
  initialResumeSessionId?: string;
}) {
  const summary = useApiQuery<PatientSummary>(`/api/v1/patients/${patientId}?view=summary`);
  const patient = summary.data;
  // The visit on screen. Chosen ONCE when the index first arrives — a
  // ?encounter= deep link (from the writing library or a note's evidence
  // list) names it, otherwise the latest visit — and after that only the
  // user changes it: a background refresh of the index must never move the
  // record (or a half-typed note) to a different visit.
  const [chosenId, setChosenId] = useState("");
  if (!chosenId && patient?.encounters.length) {
    const linked = initialEncounterId && patient.encounters.some((item) => item.id === initialEncounterId);
    setChosenId(linked ? initialEncounterId : patient.encounters[0].id);
  }
  const summaries = patient?.encounters ?? [];
  const selectedSummary = summaries.find((item) => item.id === chosenId) ?? summaries[0];
  const selectedId = selectedSummary?.id ?? "";

  // Full content of the selected visit, read on demand and kept per visit.
  const detail = useApiQuery<Encounter>(selectedId ? encounterPath(patientId, selectedId) : null);
  const loadDetail = useCallback(
    (encounterId: string) => reloadApi(encounterPath(patientId, encounterId)),
    [patientId],
  );

  const [sourceOpen, setSourceOpen] = useState(false);
  const [teacherNoteOpen, setTeacherNoteOpen] = useState(false);
  const [diffRequest, setDiffRequest] = useState<DiffRequest | null>(null);
  // Unsaved state of the open teacher-note editor. Collapsing the panel or
  // switching encounters unmounts that editor, so both buttons must confirm
  // before discarding it.
  const teacherEditorDirtyRef = useRef(false);
  const handleTeacherDirtyChange = useCallback((dirty: boolean) => {
    teacherEditorDirtyRef.current = dirty;
  }, []);

  const note = useStudentQuickNote({
    patientId,
    selectedId,
    initialEncounterId,
    initialResumeSessionId,
    loadDetail,
    loadSummary: summary.reload,
  });
  const { toggleQuickNote } = note;

  function confirmTeacherEditorLeave() {
    return (
      !teacherEditorDirtyRef.current ||
      window.confirm("跟师笔记有未保存修改。切换或收起后修改会丢失，确定继续吗？")
    );
  }

  function syncEncounterUrl(id: string) {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("encounter", id);
    window.history.replaceState(null, "", url.toString());
  }

  function selectEncounter(id: string) {
    if (!id || id === selectedId) return;
    if (!confirmTeacherEditorLeave()) return;
    if (!note.confirmQuickNoteLeave()) return;
    setSourceOpen(false);
    note.resetForEncounterSwitch();
    setTeacherNoteOpen(false);
    setDiffRequest(null);
    setChosenId(id);
    syncEncounterUrl(id);
  }

  function compareWithPrevious(currentId: string, previousId: string) {
    setDiffRequest({ currentId, previousId });
  }

  function toggleTeacherNote() {
    if (teacherNoteOpen) {
      if (!confirmTeacherEditorLeave()) return;
      setTeacherNoteOpen(false);
      return;
    }
    setTeacherNoteOpen(true);
  }

  if (!patient) {
    if (!summary.error) return <PatientWorkspaceSkeleton />;
    return (
      <div role="alert">
        <EmptyState title="患者工作区暂时无法读取" detail={summary.error} />
        <div className="mt-3 text-center">
          <Button onClick={() => void summary.reload()}>重新读取</Button>
        </div>
      </div>
    );
  }

  const selectedIndex = selectedSummary
    ? summaries.findIndex((item) => item.id === selectedSummary.id)
    : -1;
  const olderSummary = selectedIndex >= 0 ? summaries[selectedIndex + 1] : undefined;
  const newerSummary = selectedIndex > 0 ? summaries[selectedIndex - 1] : undefined;
  const selectedDetail = detail.data;
  const detailError = detail.error;

  return (
    <div>
      <RefreshNotice error={summary.error} onRetry={() => void summary.reload()} className="mb-4" />
      <header className="surface rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="text-sm font-medium text-accent">患者工作区</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">{patient.internal_patient_code}</h1>
              {patient.display_name ? <span className="text-base text-subtle">{patient.display_name}</span> : null}
            </div>
            <p className="mt-2 text-sm text-subtle">
              {patient.sex === "male" ? "男" : patient.sex === "female" ? "女" : "性别未记录"}
              {patient.estimated_birth_year ? ` · 约 ${patient.estimated_birth_year} 年出生` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {summaries.length >= 2 ? (
              <button type="button" onClick={() => openClinicalTool(LONGITUDINAL_TOOL_ID)} className="focus-ring inline-flex items-center gap-2 rounded-xl border border-jade-line bg-jade-tint px-4 py-3 text-sm font-semibold text-accent-strong"><BrainCircuit aria-hidden="true" size={17} />病程分析</button>
            ) : null}
            {summaries.length >= 1 ? (
              <button type="button" onClick={() => openClinicalTool(CASE_RECORD_TOOL_ID)} className="focus-ring inline-flex items-center gap-2 rounded-xl border border-jade-line bg-jade-tint px-4 py-3 text-sm font-semibold text-accent-strong"><ScrollText aria-hidden="true" size={17} />医案整理</button>
            ) : null}
            <div className="rounded-xl bg-sunken-strong px-4 py-3 text-sm text-muted">
              共 <strong className="text-ink">{summaries.length}</strong> 次就诊
            </div>
          </div>
        </div>
      </header>

      {!selectedSummary ? (
        <div className="mt-5">
          <EmptyState
            title="该患者暂无就诊记录"
            detail="成功导入并匹配到该患者的病历会按日期出现在这里。"
          />
          <div className="mt-3 text-center">
            <Link href="/imports" className="focus-ring inline-flex rounded-xl bg-jade px-4 py-2 text-sm text-white">去导入病历</Link>
          </div>
        </div>
      ) : (
        <div className="mt-5 lg:grid lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start lg:gap-5">
          <div className="lg:sticky lg:top-20">
            {/* 手机：下拉选择就诊；桌面：左侧日期索引。 */}
            <EncounterDateSelect summaries={summaries} selectedSummary={selectedSummary} selectEncounter={selectEncounter} />
            <div className="mt-3 hidden lg:mt-0 lg:block">
              <EncounterDateIndex
                summaries={summaries}
                selectedSummary={selectedSummary}
                selectEncounter={selectEncounter}
                onPreview={(id) => prefetchApi(encounterPath(patientId, id))}
              />
            </div>
          </div>

          <div className="mt-4 lg:mt-0">
            <article className="surface overflow-hidden rounded-2xl">
              <div className="border-b border-line-soft bg-sunken px-5 py-4 sm:px-6">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="flex items-center gap-3">
                    <CalendarDays aria-hidden="true" className="text-accent" size={18} />
                    <div>
                      <h2 className="font-bold text-ink">{formatDay(selectedSummary.encounter_at)}</h2>
                      <p className="mt-0.5 text-xs text-subtle">{selectedSummary.department ?? selectedSummary.hospital}{selectedSummary.physician ? ` · ${selectedSummary.physician}` : ""}</p>
                    </div>
                  </div>
                  <ProvenanceBadge source={selectedSummary.source} />
                </div>
              </div>

              <div className="space-y-7 p-5 sm:p-6">
                {detailError ? (
                  <Notice tone="danger">
                    <p>{selectedDetail ? `未能刷新，下面显示的是上次读取的内容：${detailError}` : detailError}</p>
                    <Button variant="danger" size="sm" className="mt-2" onClick={() => void loadDetail(selectedSummary.id)}>重试</Button>
                  </Notice>
                ) : null}
                {!selectedDetail && !detailError ? (
                  <div role="status" aria-busy="true" aria-label="正在读取就诊内容" className="space-y-4">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-20 w-full rounded-xl" />
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-40 w-full rounded-xl" />
                  </div>
                ) : null}
                {selectedDetail ? (
                  <>
                <EncounterClinicalRecord selectedDetail={selectedDetail} />

                <StudentSaveNotices note={note} />

                <EncounterAnnotations selectedDetail={selectedDetail} />

                <section className="flex flex-wrap gap-2 border-t border-line-soft pt-5">
                  {olderSummary ? (
                    <button type="button" onClick={() => compareWithPrevious(selectedDetail.id, olderSummary.id)} className="focus-ring inline-flex items-center gap-2 rounded-xl border border-jade-line bg-jade-tint px-3 py-2 text-sm font-medium text-accent-strong"><GitCompareArrows aria-hidden="true" size={16} />与上次就诊比较</button>
                  ) : null}
                  <button type="button" onClick={() => setSourceOpen(!sourceOpen)} className="focus-ring inline-flex items-center gap-2 rounded-xl border border-line bg-raised px-3 py-2 text-sm text-ink-soft"><FileImage aria-hidden="true" size={16} />原始资料<ChevronDown aria-hidden="true" size={15} /></button>
                  <button type="button" onClick={toggleQuickNote} className="focus-ring inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800"><ClipboardPlus aria-hidden="true" size={16} />学生补录</button>
                  <button type="button" onClick={toggleTeacherNote} className="focus-ring inline-flex items-center gap-2 rounded-xl border border-jade-line bg-jade-tint px-3 py-2 text-sm font-medium text-accent-strong"><BookOpenText aria-hidden="true" size={16} />跟师笔记</button>
                </section>

                {teacherNoteOpen ? (
                  <TeacherNotePanel
                    patientId={patientId}
                    encounterId={selectedDetail.id}
                    onDirtyChange={handleTeacherDirtyChange}
                  />
                ) : null}

                {sourceOpen ? (
                  <div className="overflow-hidden rounded-xl border border-line bg-sunken-strong">
                    <div className="flex items-center justify-between border-b border-line px-4 py-2 text-xs text-muted"><span>受保护原始资料</span><a href={apiContentUrl(selectedDetail.document_url)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-accent">新窗口打开<ExternalLink size={13} /></a></div>
                    <p className="border-b border-line-soft bg-raised px-4 py-2 text-xs leading-5 text-subtle">
                      当前入口可核对：原始页面图像。OCR 全文查看与字段级证据定位暂未提供；处方表中的文字即来自该图像的识别结果。
                    </p>
                    <iframe title={`${patient.internal_patient_code} 原始病历`} src={apiContentUrl(selectedDetail.document_url)} className="h-[520px] w-full bg-raised" />
                  </div>
                ) : null}

                {note.noteOpen ? (
                  <StudentQuickNoteForm
                    note={note}
                    selectedDetail={selectedDetail}
                    initialResumeSessionId={initialResumeSessionId}
                  />
                ) : null}

                {diffRequest ? (
                  <div className="rounded-2xl border border-jade-line-soft bg-jade-wash p-1">
                    <div className="flex items-center justify-between px-4 pt-3">
                      <p className="text-xs font-bold tracking-wide text-accent-strong">与上次就诊对比结果</p>
                      <button type="button" onClick={() => setDiffRequest(null)} className="focus-ring inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-subtle hover:bg-raised"><X aria-hidden="true" size={13} />关闭对比</button>
                    </div>
                    <PrescriptionDiffPanel
                      encounters={summaries}
                      requestedPair={diffRequest}
                    />
                  </div>
                ) : null}
                  </>
                ) : null}

                <nav aria-label="就诊切换" className="flex items-center justify-between gap-3 border-t border-line-soft pt-4 text-sm">
                  {olderSummary ? (
                    <button type="button" onClick={() => selectEncounter(olderSummary.id)} className="focus-ring inline-flex items-center gap-1 rounded-xl border border-line bg-raised px-3 py-2 text-ink-soft"><ChevronLeft aria-hidden="true" size={15} />上一次 {formatDay(olderSummary.encounter_at)}</button>
                  ) : <span className="text-xs text-faint">这是最早一次就诊</span>}
                  {newerSummary ? (
                    <button type="button" onClick={() => selectEncounter(newerSummary.id)} className="focus-ring inline-flex items-center gap-1 rounded-xl border border-line bg-raised px-3 py-2 text-ink-soft">{formatDay(newerSummary.encounter_at)} 下一次<ChevronRight aria-hidden="true" size={15} /></button>
                  ) : <span className="text-xs text-faint">这是最近一次就诊</span>}
                </nav>
              </div>
            </article>

            <ClinicalToolsSection patientId={patientId} summaries={summaries} />

            <PatientWorksList patientId={patientId} />
          </div>
        </div>
      )}
    </div>
  );
}

