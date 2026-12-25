"use client";

import { ChevronRight, ExternalLink, FileText, Stamp } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { RequestGeneration } from "@/lib/request-generation";

import { listPatientNotes, versionTypeLabels, type NoteListItem } from "./note-editor";
import { noteTypeLabels } from "./patient-types";

/** This patient's teacher notes and case records, newest first, one page at a time. */
export function PatientWorksList({ patientId }: { patientId: string }) {
  const [works, setWorks] = useState<NoteListItem[] | null>(null);
  const [worksTotal, setWorksTotal] = useState(0);
  const [worksOffset, setWorksOffset] = useState(0);
  const [worksRetryOffset, setWorksRetryOffset] = useState(0);
  const [worksLoading, setWorksLoading] = useState(false);
  const [worksError, setWorksError] = useState("");
  // 作品列表按最近更新排序分页加载（数据库侧 total/limit/offset）：新建或
  // 刚更新的作品出现在第一页顶部，超过一页的作品通过翻页全部可达，不自动
  // 拉取全量。请求代序保护：迟到/乱序的旧页响应绝不覆盖当前页；加载期间
  // 翻页按钮禁用（快速双击只前进一页），失败保持当前页并可重试。
  const WORKS_PAGE_SIZE = 20;
  const worksRequests = useRef(new RequestGeneration());
  const loadWorks = useCallback(
    async (offset = 0) => {
      const generation = worksRequests.current.next();
      setWorksLoading(true);
      try {
        const payload = await listPatientNotes(patientId, {
          sort: "latest",
          limit: WORKS_PAGE_SIZE,
          offset,
        });
        if (!worksRequests.current.accepts(generation)) return;
        setWorks(payload.items);
        setWorksTotal(payload.total);
        setWorksOffset(offset);
        setWorksError("");
      } catch (reason) {
        if (!worksRequests.current.accepts(generation)) return;
        // 失败必须可见（保持当前页），重试按钮可再次加载同一页。
        setWorksRetryOffset(offset);
        setWorksError(reason instanceof Error ? reason.message : "作品列表读取失败");
      } finally {
        if (worksRequests.current.accepts(generation)) setWorksLoading(false);
      }
    },
    [patientId],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void loadWorks(), 0);
    return () => window.clearTimeout(timer);
  }, [loadWorks]);

  return (
    <section aria-labelledby="works-title" className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="works-title" className="text-xl font-bold text-ink">该患者的师承作品</h2>
        <Link href="/notes" className="focus-ring inline-flex items-center gap-1 text-sm text-accent">打开写作库<ExternalLink aria-hidden="true" size={13} /></Link>
      </div>
      {worksError && works === null ? (
        <div role="alert" className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
          <p>作品列表读取失败：{worksError}</p>
          <button type="button" onClick={() => void loadWorks(worksRetryOffset)} className="focus-ring mt-2 rounded-xl border border-red-300 bg-raised px-3 py-1.5 text-xs">重试加载</button>
        </div>
      ) : works === null ? (
        <div className="mt-3 h-16 animate-pulse rounded-2xl bg-raised/60" />
      ) : works.length ? (
        <ul className="surface mt-3 divide-y divide-line-soft rounded-2xl">
          {works.map((work) => (
            <li key={work.note_id}>
              <Link href={`/notes/${work.note_id}`} className="focus-ring flex items-center gap-3 px-4 py-3.5 hover:bg-sunken sm:px-5">
                <FileText aria-hidden="true" className="shrink-0 text-accent" size={17} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">
                    {work.latest.title || noteTypeLabels[work.note_type] || work.note_type}
                    <span className="ml-2 rounded bg-jade-tint px-1.5 py-0.5 text-2xs font-medium text-accent-strong">{noteTypeLabels[work.note_type] ?? work.note_type}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-subtle">
                    {work.version_count} 个版本 · 最近：{versionTypeLabels[work.latest.version_type] ?? work.latest.version_type} · {new Date(work.latest.created_at).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                    {work.latest_final ? " · 已有定稿" : " · 尚未定稿"}
                  </p>
                  {work.evidence_window && work.evidence_window.later_encounter_count > 0 ? (
                    <p className="mt-1 text-xs text-amber-700">
                      此后有 {work.evidence_window.later_encounter_count} 次新就诊未包含在该作品中。
                    </p>
                  ) : null}
                </div>
                <ChevronRight aria-hidden="true" className="shrink-0 text-faint" size={16} />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 rounded-2xl border border-dashed border-line px-5 py-6 text-center text-sm text-subtle">
          还没有该患者的跟师笔记或医案；在上方就诊卡片点「跟师笔记」，或在医案整理中选择就诊范围。
        </p>
      )}
      {worksError && works !== null ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          <span>作品列表翻页失败（已保持在当前页）：{worksError}</span>
          <button
            type="button"
            disabled={worksLoading}
            onClick={() => void loadWorks(worksRetryOffset)}
            className="focus-ring rounded-lg border border-red-300 bg-raised px-2.5 py-1 text-red-700 disabled:opacity-40"
          >
            重试本页
          </button>
        </div>
      ) : null}
      {works !== null && works.length && worksTotal > works.length ? (
        <nav
          aria-label="作品列表分页"
          aria-busy={worksLoading}
          className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-subtle"
        >
          <span>共 {worksTotal} 件作品 · 按最近更新排序</span>
          <span className="flex items-center gap-2">
            <button
              type="button"
              disabled={worksLoading || worksOffset === 0}
              onClick={() => void loadWorks(worksOffset - WORKS_PAGE_SIZE)}
              className="focus-ring rounded-lg border border-line bg-raised px-2.5 py-1 disabled:opacity-40"
            >
              上一页
            </button>
            <span>
              第 {worksOffset / WORKS_PAGE_SIZE + 1} / {Math.ceil(worksTotal / WORKS_PAGE_SIZE)} 页
            </span>
            <button
              type="button"
              disabled={worksLoading || worksOffset + works.length >= worksTotal}
              onClick={() => void loadWorks(worksOffset + WORKS_PAGE_SIZE)}
              className="focus-ring rounded-lg border border-line bg-raised px-2.5 py-1 disabled:opacity-40"
            >
              {worksLoading ? "加载中…" : "下一页"}
            </button>
          </span>
        </nav>
      ) : null}
      <p className="mt-2 flex items-center gap-1 text-xs text-faint">
        <Stamp aria-hidden="true" size={12} />
        作品在写作库统一管理，历史版本永久保留。
      </p>
    </section>
  );
}
