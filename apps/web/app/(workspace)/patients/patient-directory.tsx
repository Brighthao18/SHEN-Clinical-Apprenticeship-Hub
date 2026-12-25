"use client";

import { ArrowRight, Search, UserRound } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { Button, buttonClass } from "@/components/ui/button";
import { controlClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { RefreshNotice } from "@/components/ui/refresh-notice";
import { ListSkeleton } from "@/components/ui/skeleton";
import { prefetchApi, useApiQuery } from "@/lib/use-api-query";

type Patient = {
  id: string;
  internal_patient_code: string;
  display_name: string | null;
  sex: string;
  estimated_birth_year: number | null;
  last_encounter_at: string | null;
  encounter_count: number;
};

const PAGE_SIZE = 50;

export function PatientDirectory() {
  // `query` is the text field; `submittedQuery` + `page` are what the list
  // on screen was asked for, and together they name the cached read.
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [page, setPage] = useState(0);
  const list = useApiQuery<{ items: Patient[]; total: number }>(
    `/api/v1/patients?query=${encodeURIComponent(submittedQuery)}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
  );
  const patients = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const loading = list.loading;
  const failed = Boolean(list.error) && !list.data;

  function show(search: string, nextPage: number) {
    setSubmittedQuery(search.trim());
    setPage(nextPage);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    show(query, 0);
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const showingRange = total
    ? `第 ${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)} 位，共 ${total} 位患者`
    : "当前显示 0 位患者";

  return (
    <div>
      <PageHeader
        eyebrow="纵向临床身份"
        title="患者"
        description="以稳定患者代码和就诊时间线为中心，不把病例退化成文件夹。"
      />

      <form onSubmit={search} className="mt-6 flex max-w-xl gap-2">
        <label htmlFor="patient-query" className="sr-only">按患者代码或姓名精确查找</label>
        <div className="relative flex-1">
          <Search aria-hidden="true" className="absolute left-3 top-3 text-faint" size={18} />
          <input
            id="patient-query"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="患者代码，或完整姓名精确查找"
            className={`${controlClass} pl-10`}
          />
        </div>
        <Button type="submit" variant="primary">查找</Button>
      </form>

      {submittedQuery ? (
        <Button variant="ghost" size="sm" className="mt-3 text-accent" onClick={() => { setQuery(""); show("", 0); }}>
          清除搜索，查看全部患者
        </Button>
      ) : null}
      <div className="mt-6" aria-busy={loading || list.refreshing}>
        <p role="status" className="mb-3 text-sm text-subtle">
          {loading ? "正在查找患者…" : failed ? "查询未完成，请重试。" : `${showingRange}${submittedQuery ? "（搜索结果）" : ""}`}
        </p>
        {loading ? <ListSkeleton rows={6} label="正在查找患者" /> : null}
        {failed ? (
          <div role="alert">
            <EmptyState title="患者列表暂时无法读取" detail={list.error} />
            <Button className="mt-3" onClick={() => void list.reload()}>重试查询</Button>
          </div>
        ) : null}
        {list.data && !patients.length ? (
          <EmptyState
            title={submittedQuery ? "没有匹配患者" : "尚无患者记录"}
            detail={submittedQuery ? "请核对完整姓名或患者代码，也可以清除搜索查看全部患者。" : "成功导入病历后，患者及就诊时间线会出现在这里。"}
          />
        ) : null}
        {list.data && !patients.length && !submittedQuery ? (
          <Link href="/imports" className={buttonClass({ variant: "primary", className: "mt-3" })}>导入第一份病历</Link>
        ) : null}
        {list.data && patients.length ? (
          <>
            <RefreshNotice error={list.error} onRetry={() => void list.reload()} className="mb-3" />
            <div className="surface divide-y divide-line-soft overflow-hidden rounded-2xl">
              {patients.map((patient) => (
                <Link
                  key={patient.id}
                  href={`/patients/${patient.id}`}
                  onPointerEnter={() => prefetchApi(`/api/v1/patients/${patient.id}?view=summary`)}
                  onFocus={() => prefetchApi(`/api/v1/patients/${patient.id}?view=summary`)}
                  className="focus-ring flex items-center gap-4 px-4 py-4 hover:bg-sunken sm:px-5"
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-jade-soft text-accent"><UserRound aria-hidden="true" size={19} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-ink">{patient.internal_patient_code}</p>
                      {patient.display_name ? <span className="text-sm text-subtle">{patient.display_name}</span> : null}
                    </div>
                    <p className="mt-1 text-xs text-subtle">
                      {patient.sex === "male" ? "男" : patient.sex === "female" ? "女" : "性别未记录"} · {patient.encounter_count} 次就诊
                      {patient.last_encounter_at ? ` · 最近 ${new Date(patient.last_encounter_at).toLocaleDateString("zh-CN")}` : ""}
                    </p>
                  </div>
                  <ArrowRight aria-hidden="true" className="shrink-0 text-faint" size={17} />
                </Link>
              ))}
            </div>
            {totalPages > 1 ? (
              <nav aria-label="患者分页" className="mt-4 flex items-center justify-between gap-3">
                <Button disabled={page === 0} onClick={() => show(submittedQuery, page - 1)}>上一页</Button>
                <p className="text-sm text-subtle">第 {page + 1} / {totalPages} 页</p>
                <Button disabled={page + 1 >= totalPages} onClick={() => show(submittedQuery, page + 1)}>下一页</Button>
              </nav>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
