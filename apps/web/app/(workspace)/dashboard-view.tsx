"use client";

import {
  ArrowRight,
  BookOpenText,
  FileCheck2,
  FileUp,
  LoaderCircle,
  ScrollText,
  ShieldAlert,
  Stamp,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Button, buttonClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { PageHeader } from "@/components/ui/page-header";
import { RefreshNotice } from "@/components/ui/refresh-notice";
import { ListSkeleton, Skeleton } from "@/components/ui/skeleton";
import { apiFetch } from "@/lib/api";
import { prefetchApi, useApiQuery } from "@/lib/use-api-query";
import { collectLocalContinueWork, type LocalContinueItem } from "@/lib/continue-work";
import { inProgressNotesQuery, recentEncounterHref } from "@/lib/dashboard-work";

type Dashboard = {
  timezone: string;
  week_start: string;
  ocr_provider: string;
  counts: {
    imported: number;
    accepted: number;
    unresolved: number;
    compatibility_reviews: number;
    new_patients: number;
    returning_patients: number;
  };
  recent_patients: Array<{ id: string; code: string; sex: string; last_encounter_at: string }>;
  recent_encounters: Array<{
    id: string;
    patient_id: string;
    encounter_at: string;
    chief_complaint: string | null;
  }>;
};

const countCards = [
  { key: "imported", label: "本周新导入", icon: FileUp, href: "/imports" },
  { key: "accepted", label: "已导入临床库", icon: FileCheck2, href: "/imports" },
  { key: "unresolved", label: "本周未解决", icon: ShieldAlert, href: "/imports" },
  { key: "new_patients", label: "新患者", icon: UserRoundPlus, href: "/patients" },
  { key: "returning_patients", label: "复诊患者", icon: UsersRound, href: "/patients" },
] as const;

const sexLabels: Record<string, string> = { male: "男", female: "女" };

const patientSummaryPath = (patientId: string) => `/api/v1/patients/${patientId}?view=summary`;

type WritingNote = {
  note_id: string;
  note_type: string;
  patient: { id: string; internal_patient_code: string; display_name: string | null } | null;
  version_count: number;
  latest: {
    title: string | null;
    created_at: string;
    version_type: string;
  };
  latest_final: { created_at: string } | null;
};

const writingTypeLabels: Record<string, string> = {
  teacher_note: "跟师笔记",
  case_record: "医案整理",
};

const writingVersionLabels: Record<string, string> = {
  user_original: "用户原稿",
  ai_draft: "AI 草稿",
  user_draft: "用户草稿",
  user_final: "用户定稿",
};

function ContinueWriting() {
  // 进行中筛选在数据库侧完成（finalized=false），本地不再二次过滤；
  // 较早的进行中作品不会被最近的定稿挤出前几条。
  const notesQuery = useApiQuery<{ items: WritingNote[] }>(inProgressNotesQuery);
  const notes = notesQuery.data?.items ?? null;
  const [localItems, setLocalItems] = useState<LocalContinueItem[]>([]);
  // 旧补录记录只带 encounterId：工作台经受保护的 owner 查询解析归属。
  // 解析失败必须如实可见并提供重试，绝不猜测归属、绝不丢弃记录。
  const [ownership, setOwnership] = useState<Record<string, string>>({});
  const [failedOwnership, setFailedOwnership] = useState<Record<string, boolean>>({});

  useEffect(() => {
    // 本机聚合只读 localStorage，必须在客户端 effect 里执行。
    const timer = window.setTimeout(() => {
      setLocalItems(collectLocalContinueWork().slice(0, 6));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    for (const item of localItems) {
      if (!item.needsResolution || !item.encounterId) continue;
      const encounterId = item.encounterId;
      if (ownership[encounterId] || failedOwnership[encounterId]) continue;
      apiFetch<{ patient_id: string }>(`/api/v1/encounters/${encounterId}/owner`)
        .then((payload) => {
          setOwnership((current) => ({ ...current, [encounterId]: payload.patient_id }));
        })
        .catch(() => {
          setFailedOwnership((current) => ({ ...current, [encounterId]: true }));
        });
    }
  }, [localItems, ownership, failedOwnership]);

  function retryOwnership(encounterId: string) {
    setFailedOwnership((current) => {
      const next = { ...current };
      delete next[encounterId];
      return next;
    });
  }

  const titleByNoteId = useMemo(() => {
    const map = new Map<string, string>();
    for (const note of notes ?? []) {
      map.set(note.note_id, note.latest.title || writingTypeLabels[note.note_type] || note.note_type);
    }
    return map;
  }, [notes]);

  // 服务器作品列表的加载/失败只影响“进行中的作品”小节；本机草稿与待核对
  // 记录在其上方独立呈现，永远不被远程请求阻塞。
  return (
    <section aria-labelledby="continue-writing-title" className="surface mt-7 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="continue-writing-title" className="text-base font-bold text-ink">继续工作</h2>
          <p className="mt-1 text-xs text-subtle">本机未保存的编辑与补录草稿、待核对的保存，以及最新版本尚未定稿的作品；点击直达对应对象，处理动作在编辑页里完成。</p>
        </div>
        <Link href="/notes" className="focus-ring inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
          打开写作库 <ArrowRight aria-hidden="true" size={14} />
        </Link>
      </div>
      {localItems.length ? (
        <ul className="mt-3 divide-y divide-line-soft rounded-xl border border-amber-200 bg-amber-50/60">
          {localItems.map((item) => {
            const label =
              item.family === "student_note"
                ? "学生补录"
                : titleByNoteId.get(item.noteId ?? "") ?? "作品";
            const badge = (
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold ${item.kind === "verifying" ? "bg-amber-200 text-amber-900" : "bg-raised text-amber-800 ring-1 ring-inset ring-amber-300"}`}>
                {item.kind === "verifying" ? "待核对" : "编辑中"}
              </span>
            );
            const savedAtCell = (
              <span className="shrink-0 text-xs text-faint">
                {new Date(item.savedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
              </span>
            );
            // 旧补录记录需要先解析归属；解析成功前不可点击，失败时如实提示。
            const resolvedPatientId = item.encounterId ? ownership[item.encounterId] : undefined;
            const resolutionFailed = Boolean(item.encounterId && failedOwnership[item.encounterId]);
            if (item.needsResolution && !resolvedPatientId && !resolutionFailed) {
              return (
                <li key={item.key} className="flex items-center gap-3 px-3 py-2.5" aria-busy="true">
                  {badge}
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">
                    {label}
                    <span className="ml-2 text-xs text-subtle">正在确认所属患者…</span>
                  </span>
                </li>
              );
            }
            if (item.needsResolution && resolutionFailed) {
              return (
                <li key={item.key} className="px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    {badge}
                    <span className="min-w-0 flex-1 text-sm text-ink">
                      {label}
                      <span className="ml-2 text-xs leading-5 text-muted">
                        无法确认这条记录属于哪位患者（就诊可能已不存在，或服务暂不可用）。记录仍保留在本机，不会丢失；也可在患者工作区手动打开对应就诊处理。
                      </span>
                    </span>
                    {savedAtCell}
                    <button
                      type="button"
                      onClick={() => item.encounterId && retryOwnership(item.encounterId)}
                      className="focus-ring shrink-0 rounded-lg border border-amber-300 bg-raised px-2.5 py-1 text-xs text-amber-800"
                    >
                      重试确认
                    </button>
                  </div>
                </li>
              );
            }
            const href =
              item.family === "student_note" && item.needsResolution && resolvedPatientId && item.encounterId
                ? `/patients/${resolvedPatientId}?encounter=${encodeURIComponent(item.encounterId)}` +
                  (item.resumeSessionId ? `&resume=${encodeURIComponent(item.resumeSessionId)}` : "")
                : item.href;
            return (
              <li key={item.key}>
                <Link href={href ?? "#"} className="focus-ring flex items-center gap-3 px-3 py-2.5 hover:bg-amber-50">
                  {badge}
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">
                    {label}
                    <span className="ml-2 text-xs text-subtle">{item.detail}</span>
                  </span>
                  {savedAtCell}
                  <ArrowRight aria-hidden="true" className="shrink-0 text-faint" size={14} />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
      {notesQuery.error && notes === null ? (
        // 读取失败必须可见：静默隐藏会让用户把失败当成"没有草稿"。
        <Notice tone="danger" className="mt-3">
          <p>进行中作品读取失败：{notesQuery.error}</p>
          <p className="mt-1 text-xs text-red-600/80">上方本机草稿与待核对记录不受影响。</p>
          <Button variant="danger" size="sm" className="mt-2" onClick={() => void notesQuery.reload()}>重试加载</Button>
        </Notice>
      ) : notes === null ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-subtle" aria-busy="true">
          <LoaderCircle aria-hidden="true" className="animate-spin text-accent" size={14} />
          正在读取进行中的作品…
        </p>
      ) : notes.length ? (
        <>
          <RefreshNotice error={notesQuery.error} onRetry={() => void notesQuery.reload()} className="mt-3" />
          <p className="mt-3 text-xs font-semibold text-subtle">进行中的作品</p>
          <ul className="mt-3 divide-y divide-line-soft">
          {notes.map((note) => (
            <li key={note.note_id}>
              <Link href={`/notes/${note.note_id}`} className="focus-ring flex items-center gap-3 py-3 hover:bg-sunken">
                {note.note_type === "teacher_note"
                  ? <BookOpenText aria-hidden="true" className="shrink-0 text-accent" size={17} />
                  : <ScrollText aria-hidden="true" className="shrink-0 text-accent" size={17} />}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">
                    {note.latest.title || writingTypeLabels[note.note_type] || note.note_type}
                    <span className="ml-2 rounded bg-jade-tint px-1.5 py-0.5 text-2xs font-medium text-accent-strong">
                      {writingTypeLabels[note.note_type] ?? note.note_type}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-subtle">
                    {note.patient ? `${note.patient.internal_patient_code} · ` : ""}
                    {writingVersionLabels[note.latest.version_type] ?? note.latest.version_type} · {new Date(note.latest.created_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                    {note.latest_final ? " · 已有定稿" : ""}
                  </p>
                </div>
                <ArrowRight aria-hidden="true" className="shrink-0 text-faint" size={15} />
              </Link>
            </li>
          ))}
          </ul>
        </>
      ) : !localItems.length ? (
        <p className="mt-3 rounded-xl border border-dashed border-line px-5 py-5 text-center text-sm text-subtle">
          <Stamp aria-hidden="true" className="mx-auto mb-1 text-faint" size={18} />
          没有进行中的工作；从患者工作区发起跟师笔记或医案整理后，会在这里继续。
        </p>
      ) : null}
    </section>
  );
}

export function DashboardView() {
  // 统计与最近病例和“继续工作”相互独立：dashboard 接口失败只降级本区域并
  // 给出重试，不让整页提前返回、把本机恢复入口一起藏掉。
  const dashboard = useApiQuery<Dashboard>("/api/v1/dashboard");
  const data = dashboard.data;

  return (
    <div>
      <PageHeader
        eyebrow={data ? `从 ${data.week_start} 开始的本周` : undefined}
        title="我的师承工作台"
        description="查看本周导入终态，再回到患者时间线与师承写作。"
        actions={
          <Link href="/imports" className={buttonClass({ variant: "primary" })}>
            导入本周病历 <ArrowRight aria-hidden="true" size={16} />
          </Link>
        }
      />

      <ContinueWriting />

      {dashboard.error && !data ? (
        <div role="alert" className="surface mt-7 rounded-2xl p-5">
          <p className="text-sm font-semibold text-red-700">本周概况与最近病例读取失败</p>
          <p className="mt-1 break-all text-sm text-red-700">{dashboard.error}</p>
          <p className="mt-1 text-xs text-subtle">上方“继续工作”与本机记录不受影响。</p>
          <Button variant="danger" size="sm" className="mt-2" onClick={() => void dashboard.reload()}>重试加载</Button>
        </div>
      ) : !data ? (
        <div role="status" aria-busy="true" aria-label="正在加载工作台">
          <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {countCards.map(({ key }) => (
              <Skeleton key={key} className="h-[5.5rem] rounded-2xl" />
            ))}
          </div>
          <div className="mt-7 grid gap-6 xl:grid-cols-[1.05fr_.95fr]">
            <ListSkeleton rows={3} label="正在加载最近病例" />
            <ListSkeleton rows={3} label="正在加载最近患者" />
          </div>
        </div>
      ) : (
        <>
          <RefreshNotice error={dashboard.error} onRetry={() => void dashboard.reload()} className="mt-7" />
          <section className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5" aria-label="本周概况">
            {countCards.map(({ key, label, icon: Icon, href }) => {
              const needsAttention = key === "unresolved" && data.counts.unresolved > 0;
              return (
                <Link
                  key={key}
                  href={href}
                  className="surface focus-ring group flex items-start justify-between gap-3 rounded-2xl p-4 transition-colors hover:border-jade-line"
                >
                  <span className="min-w-0">
                    <span className="block text-2xl font-semibold tabular-nums leading-8 text-ink">{data.counts[key]}</span>
                    <span className="mt-1 block text-xs text-subtle">{label}</span>
                    {needsAttention ? (
                      // 状态不只靠颜色：图标 + 文字，一起说明这些导入在等解析器升级后重放。
                      <span className="mt-2 inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-2xs font-semibold text-red-700">
                        <ShieldAlert aria-hidden="true" size={12} />
                        待重放
                      </span>
                    ) : null}
                  </span>
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-jade-tint text-accent">
                    <Icon aria-hidden="true" size={17} />
                  </span>
                </Link>
              );
            })}
          </section>

          <div className="mt-7 grid gap-6 xl:grid-cols-[1.05fr_.95fr]">
            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold text-ink">最近病例</h2>
                <Link href="/patients" className="focus-ring rounded text-sm font-medium text-accent hover:underline">查看全部</Link>
              </div>
              {data.recent_encounters.length ? (
                <div className="surface divide-y divide-line-soft overflow-hidden rounded-2xl">
                  {data.recent_encounters.map((encounter) => (
                    <Link
                      href={recentEncounterHref(encounter.patient_id, encounter.id)}
                      key={encounter.id}
                      onPointerEnter={() => prefetchApi(patientSummaryPath(encounter.patient_id))}
                      onFocus={() => prefetchApi(patientSummaryPath(encounter.patient_id))}
                      className="focus-ring flex items-center justify-between gap-4 px-5 py-4 hover:bg-sunken"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">
                          {encounter.chief_complaint || "主诉未记录"}
                        </p>
                        <p className="mt-1 text-xs text-subtle">{new Date(encounter.encounter_at).toLocaleDateString("zh-CN")}</p>
                      </div>
                      <ArrowRight aria-hidden="true" className="shrink-0 text-faint" size={16} />
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState title="还没有病例" detail="导入第一份门诊病历后，最近病例会出现在这里。" />
              )}
            </section>

            <section>
              <h2 className="mb-3 text-base font-bold text-ink">最近患者</h2>
              {data.recent_patients.length ? (
                <div className="surface mb-6 divide-y divide-line-soft overflow-hidden rounded-2xl">
                  {data.recent_patients.map((patient) => (
                    <Link
                      href={`/patients/${patient.id}`}
                      key={patient.id}
                      onPointerEnter={() => prefetchApi(patientSummaryPath(patient.id))}
                      onFocus={() => prefetchApi(patientSummaryPath(patient.id))}
                      className="focus-ring flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-sunken"
                    >
                      <p className="truncate text-sm font-semibold text-ink">
                        {patient.code}
                        {sexLabels[patient.sex] ? <span className="ml-2 text-xs font-normal text-subtle">{sexLabels[patient.sex]}</span> : null}
                      </p>
                      <p className="shrink-0 text-xs text-subtle">
                        {patient.last_encounter_at ? `最近 ${new Date(patient.last_encounter_at).toLocaleDateString("zh-CN")}` : "暂无就诊"}
                      </p>
                    </Link>
                  ))}
                </div>
              ) : null}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
