"use client";

import {
  ArrowRight,
  BookOpenText,
  FileText,
  ScrollText,
  Stamp,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { Button, buttonClass } from "@/components/ui/button";
import { controlClass } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { PageHeader } from "@/components/ui/page-header";
import { RefreshNotice } from "@/components/ui/refresh-notice";
import { CardSkeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";

import { versionTypeLabels, type NoteVersionSummary } from "../patients/[id]/note-editor";

type LibraryPatient = {
  id: string;
  internal_patient_code: string;
  display_name: string | null;
};

type LibraryNoteItem = {
  note_id: string;
  patient_id: string;
  patient: LibraryPatient | null;
  note_type: string;
  version_count: number;
  first_created_at: string;
  latest: NoteVersionSummary;
  latest_final: NoteVersionSummary | null;
  evidence_window?: {
    latest_evidence_encounter_at: string | null;
    later_encounter_count: number;
  };
};

type PatientOption = {
  id: string;
  internal_patient_code: string;
  display_name: string | null;
};

const noteTypeLabels: Record<string, string> = {
  teacher_note: "跟师笔记",
  case_record: "医案整理",
};

// A note is "进行中" while its newest version is not the user's final save.
// A previously saved final stays visible through `latest_final` and never
// disappears just because a new draft was appended after it.
function isFinalized(item: LibraryNoteItem) {
  return item.latest.version_type === "user_final";
}

function noteTitle(item: LibraryNoteItem) {
  const heading = item.latest.title || noteTypeLabels[item.note_type] || item.note_type;
  const evidenceCount = item.latest.evidence_encounters.length;
  return evidenceCount
    ? `${heading} · 依据 ${evidenceCount} 次就诊`
    : heading;
}

function formatTime(value: string) {
  return new Date(value).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" });
}

function encounterLink(item: LibraryNoteItem) {
  const first = item.latest.evidence_encounters[0];
  return first ? `/patients/${item.patient_id}?encounter=${first}` : `/patients/${item.patient_id}`;
}

function NoteCard({ item }: { item: LibraryNoteItem }) {
  return (
    <article className="rounded-xl border border-line-soft bg-raised p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-jade-tint px-2 py-1 text-2xs font-semibold text-accent-strong">
              {item.note_type === "teacher_note" ? <BookOpenText aria-hidden="true" size={12} /> : <ScrollText aria-hidden="true" size={12} />}
              {noteTypeLabels[item.note_type] ?? item.note_type}
            </span>
            {isFinalized(item) ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-2xs font-semibold text-emerald-700">
                <Stamp aria-hidden="true" size={12} /> 已定稿
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 px-2 py-1 text-2xs font-semibold text-amber-800">进行中</span>
            )}
          </div>
          <h3 className="mt-2 truncate font-bold text-ink">{noteTitle(item)}</h3>
          {item.patient ? (
            <Link href={encounterLink(item)} className="focus-ring mt-1 inline-flex flex-wrap items-center gap-1 text-xs text-subtle hover:text-accent">
              患者 {item.patient.internal_patient_code}
              {item.patient.display_name ? ` · ${item.patient.display_name}` : ""}
              <ArrowRight aria-hidden="true" size={12} />
            </Link>
          ) : null}
          {item.evidence_window && item.evidence_window.later_encounter_count > 0 ? (
            <p className="mt-1 text-xs text-amber-700">
              适用范围：基于 {item.evidence_window.latest_evidence_encounter_at ? new Date(item.evidence_window.latest_evidence_encounter_at).toLocaleDateString("zh-CN") : "记录"} 之前的就诊；此后该患者还有 {item.evidence_window.later_encounter_count} 次就诊未包含，需要时可在患者页重新生成（追加新版本，不覆盖本稿）。
            </p>
          ) : null}
        </div>
        <Link href={`/notes/${item.note_id}`} className={buttonClass({ variant: "primary", className: "shrink-0" })}>
          <FileText aria-hidden="true" size={15} />
          打开编辑
        </Link>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs text-subtle sm:grid-cols-3">
        <div>
          <dt className="inline">最近编辑：</dt>
          <dd className="inline font-medium text-ink-soft">
            {versionTypeLabels[item.latest.version_type] ?? item.latest.version_type} · {formatTime(item.latest.created_at)}
          </dd>
        </div>
        <div>
          <dt className="inline">最近定稿：</dt>
          <dd className="inline font-medium text-ink-soft">
            {item.latest_final ? formatTime(item.latest_final.created_at) : "尚未定稿"}
          </dd>
        </div>
        <div>
          <dt className="inline">版本数：</dt>
          <dd className="inline font-medium text-ink-soft">{item.version_count}（全部永久保留）</dd>
        </div>
      </dl>
    </article>
  );
}

const PAGE_SIZE = 20;

type LibraryPage = { items: LibraryNoteItem[]; total: number };

function libraryPath(filters: { type: string; status: string; patient: string }, offset: number) {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
  if (filters.type) params.set("note_type", filters.type);
  if (filters.status === "finalized") params.set("finalized", "true");
  if (filters.status === "in_progress") params.set("finalized", "false");
  if (filters.patient) params.set("patient_id", filters.patient);
  return `/api/v1/notes?${params.toString()}`;
}

export function WritingLibrary() {
  const router = useRouter();
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [patientFilter, setPatientFilter] = useState("");
  const [selectedPatient, setSelectedPatient] = useState("");
  // 第一页经内存缓存读取（再次进入立即可见、后台刷新）；“加载更多”的后续
  // 页只属于当前筛选，筛选一变即作废。
  const firstPagePath = libraryPath({ type: typeFilter, status: statusFilter, patient: patientFilter }, 0);
  // keepPrevious：切换筛选时旧列表与筛选栏留在原位（标为刷新中），不整块闪掉。
  const firstPage = useApiQuery<LibraryPage>(firstPagePath, { keepPrevious: true });
  const directory = useApiQuery<{ items: PatientOption[] }>("/api/v1/patients?limit=100");
  const patients = directory.data?.items ?? [];
  const [more, setMore] = useState<{ path: string; items: LibraryNoteItem[]; total: number | null }>({
    path: firstPagePath,
    items: [],
    total: null,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const appended = more.path === firstPagePath ? more : null;

  const notes = useMemo(() => {
    if (!firstPage.data) return null;
    // 追加去重：翻页窗口之间列表发生变化时也不会显示重复卡片。
    const known = new Set(firstPage.data.items.map((item) => item.note_id));
    const extra = (appended?.items ?? []).filter((item) => !known.has(item.note_id));
    return [...firstPage.data.items, ...extra];
  }, [firstPage.data, appended]);
  const total = appended?.total ?? firstPage.data?.total ?? 0;
  const error = (!firstPage.data ? firstPage.error : "") || (!directory.data ? directory.error : "");

  async function loadMore() {
    if (loadingMore || notes === null || firstPage.showingPrevious) return;
    const forPath = firstPagePath;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await apiFetch<LibraryPage>(
        libraryPath({ type: typeFilter, status: statusFilter, patient: patientFilter }, notes.length),
      );
      setMore((current) => {
        const base = current.path === forPath ? current.items : [];
        const known = new Set(base.map((item) => item.note_id));
        return {
          path: forPath,
          items: [...base, ...page.items.filter((item) => !known.has(item.note_id))],
          total: page.total,
        };
      });
    } catch (reason) {
      setMoreError(reason instanceof Error ? reason.message : "读取写作库失败");
    } finally {
      setLoadingMore(false);
    }
  }

  function reloadAll() {
    void firstPage.reload();
    void directory.reload();
  }

  const notes_ = notes ?? [];
  const continueEditing = notes_.filter((item) => !isFinalized(item)).slice(0, 3);
  const hasMore = notes !== null && notes.length < total;

  return (
    <div>
      <PageHeader
        eyebrow="用户原稿 · AI 草稿 · 用户定稿"
        title="师承写作"
        description="跟师笔记与医案整理的全部版本永久保留；AI 只产出草稿，定稿权在你。最近编辑与最近定稿分别显示，定稿后继续修改不会盖掉已定稿版本。"
      />

      {error ? (
        <Notice tone="danger" className="mt-5">
          <p>{error}</p>
          <Button variant="danger" size="sm" className="mt-2" onClick={reloadAll}>重试</Button>
        </Notice>
      ) : null}
      {firstPage.data ? <RefreshNotice error={firstPage.error} onRetry={reloadAll} className="mt-5" /> : null}

      <section aria-labelledby="start-writing-title" className="surface mt-6 rounded-2xl p-5 sm:p-6">
        <h2 id="start-writing-title" className="text-base font-bold text-ink">发起新写作</h2>
        <p className="mt-1 text-sm text-subtle">
          写作从患者资料出发：选择患者后进入其工作区，在具体就诊旁生成跟师笔记，或选定就诊范围整理医案。
        </p>
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (selectedPatient) router.push(`/patients/${selectedPatient}`);
          }}
        >
          <label className="sr-only" htmlFor="start-writing-patient">选择患者</label>
          <select
            id="start-writing-patient"
            value={selectedPatient}
            onChange={(event) => setSelectedPatient(event.target.value)}
            className={`${controlClass} min-w-0 flex-1 sm:max-w-md`}
          >
            <option value="">选择患者…</option>
            {patients.map((patient) => (
              <option key={patient.id} value={patient.id}>
                {patient.internal_patient_code}{patient.display_name ? ` · ${patient.display_name}` : ""}
              </option>
            ))}
          </select>
          <Button type="submit" variant="primary" disabled={!selectedPatient}>
            进入患者工作区 <ArrowRight aria-hidden="true" size={15} />
          </Button>
        </form>
      </section>

      {notes === null && !error ? (
        <div className="mt-6 space-y-3">
          <CardSkeleton lines={2} label="正在读取写作库" />
          <CardSkeleton lines={2} label="正在读取写作库" />
        </div>
      ) : null}

      {notes !== null && continueEditing.length ? (
        <section aria-labelledby="continue-title" className="mt-6">
          <h2 id="continue-title" className="text-base font-bold text-ink">继续编辑</h2>
          <p className="mt-1 text-xs text-subtle">最近有草稿未定稿的作品。</p>
          <div className="mt-3 space-y-3">
            {continueEditing.map((item) => <NoteCard key={item.note_id} item={item} />)}
          </div>
        </section>
      ) : null}

      {notes !== null ? (
        <section aria-labelledby="library-title" className="mt-8">
          <h2 id="library-title" className="text-base font-bold text-ink">全部作品</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <label className="text-xs font-semibold text-subtle">
              类型
              <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="focus-ring ml-2 rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal">
                <option value="">全部</option>
                <option value="teacher_note">跟师笔记</option>
                <option value="case_record">医案整理</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-subtle">
              状态
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="focus-ring ml-2 rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal">
                <option value="">全部</option>
                <option value="in_progress">进行中</option>
                <option value="finalized">已定稿</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-subtle">
              患者
              <select value={patientFilter} onChange={(event) => setPatientFilter(event.target.value)} className="focus-ring ml-2 max-w-[16rem] rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal">
                <option value="">全部</option>
                {patients.map((patient) => (
                  <option key={patient.id} value={patient.id}>
                    {patient.internal_patient_code}{patient.display_name ? ` · ${patient.display_name}` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {notes.length ? (
            <div className={`mt-4 space-y-3 transition-opacity ${firstPage.showingPrevious ? "opacity-60" : ""}`} aria-live="polite" aria-busy={firstPage.showingPrevious}>
              {notes.map((item) => <NoteCard key={item.note_id} item={item} />)}
            </div>
          ) : (
            <div className="mt-4">
              <EmptyState
                title="还没有符合条件的作品"
                detail="在上方选择患者进入工作区，或从患者时间线直接发起跟师笔记与医案整理。"
              />
            </div>
          )}
          {moreError ? (
            <Notice tone="danger" className="mt-4">后续作品读取失败：{moreError}。已显示的作品不受影响，可再点一次“加载更多”。</Notice>
          ) : null}
          {hasMore ? (
            <div className="mt-4 text-center">
              <Button onClick={() => void loadMore()} disabled={loadingMore || firstPage.showingPrevious}>
                {loadingMore ? "正在加载…" : `加载更多（已显示 ${notes.length}/${total} 篇）`}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {notes !== null && notes.length ? (
        <p className="mt-6 text-xs text-faint">共 {total} 篇作品（当前显示 {notes.length} 篇）；所有历史版本可在编辑页查看。</p>
      ) : null}
    </div>
  );
}
