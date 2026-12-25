"use client";

import { AlertTriangle, Check, ExternalLink, LoaderCircle, Plus } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { IngestionReasonDetails } from "@/components/ingestion-reason-details";
import { StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { RefreshNotice } from "@/components/ui/refresh-notice";
import { ListSkeleton } from "@/components/ui/skeleton";
import { apiContentUrl, apiFetch } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import { getIngestionReasonExplanation } from "@/lib/ingestion-reasons";

type Review = {
  id: string;
  document_id: string;
  encounter_id: string | null;
  prescription_item_id: string | null;
  issue_code: string;
  field_path: string;
  severity: string;
  reason_category: string | null;
  criticality: string | null;
  blocking: boolean;
  observed_value: Record<string, unknown>;
  status: string;
  resolution_note: string | null;
  row_version: number;
  created_at: string;
  hospital: string | null;
  encounter_date: string | null;
};

type DrugOption = {
  id: string;
  canonical_name: string;
  processing_method: string | null;
};

function SpecSupplementForm({ review }: { review: Review }) {
  const observedDrug =
    typeof review.observed_value.drug === "string" ? review.observed_value.drug : "";
  const observedUnit =
    typeof review.observed_value.original_package_unit === "string"
      ? review.observed_value.original_package_unit
      : "";
  const [query, setQuery] = useState(observedDrug);
  const [options, setOptions] = useState<DrugOption[]>([]);
  const [selected, setSelected] = useState<DrugOption | null>(null);
  const [hospital, setHospital] = useState(review.hospital ?? "");
  const [dose, setDose] = useState("");
  const [unit, setUnit] = useState(observedUnit === "袋" ? "袋" : "包");
  const [processing, setProcessing] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(review.encounter_date ?? "");
  const [sourceNote, setSourceNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [searchError, setSearchError] = useState("");

  useEffect(() => {
    const handle = setTimeout(() => {
      apiFetch<DrugOption[]>(
        `/api/v1/drug-dictionary?status=VERIFIED&q=${encodeURIComponent(query.trim())}`,
      )
        .then((items) => {
          setOptions(items);
          setSearchError("");
        })
        .catch((reason: Error) => {
          // 搜索失败不能伪装成"无结果"——那会被当成字典里没有该药。
          setOptions([]);
          setSearchError(reason.message);
        });
    }, 250);
    return () => clearTimeout(handle);
  }, [query]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      await apiFetch("/api/v1/drug-dictionary/specifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          drug_dictionary_id: selected.id,
          hospital,
          package_dose_g: dose,
          original_package_unit: unit,
          processing_method: processing.trim() || null,
          effective_from: effectiveFrom || null,
          source_note: sourceNote.trim() || null,
        }),
      });
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存规格失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-jade-line-soft bg-jade-tint p-4">
      <p className="text-sm font-semibold text-accent">补充医院药物规格</p>
      <p className="mt-1 text-xs leading-5 text-subtle">
        规格属于人工核对的一手参考数据（AI 不会代填）：请按药房标签/处方单填写每包克数。保存后立即作为
        “人工核对”的规格入库，后续导入与重新处理即可据此计算剂量；本条记录仍需在下方人工标记已核对。
      </p>

      {saved ? (
        <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          规格已入库。确认无误后请在下方填写核对说明并「标记为已核对」。
        </p>
      ) : (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <div>
            <label htmlFor={`drug-${review.id}`} className="text-xs font-semibold text-muted">
              药物（从已核验字典中选择）
            </label>
            <input
              id={`drug-${review.id}`}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSelected(null);
              }}
              placeholder="输入药名搜索…"
              className="focus-ring mt-1 w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm"
            />
            {selected ? (
              <p className="mt-1 text-xs text-emerald-700">
                已选择：{selected.canonical_name}
                {selected.processing_method ? `（${selected.processing_method}）` : ""}
              </p>
            ) : null}
            {searchError ? (
              <p role="alert" className="mt-1 text-xs text-red-700">字典搜索失败：{searchError}</p>
            ) : null}
            {!selected && options.length ? (
              <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-line-soft bg-raised p-1">
                {options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setSelected(option);
                      setQuery(option.canonical_name);
                    }}
                    className="focus-ring block w-full rounded-lg px-3 py-1.5 text-left text-sm text-ink-soft hover:bg-jade-tint"
                  >
                    {option.canonical_name}
                    {option.processing_method ? `（${option.processing_method}）` : ""}
                  </button>
                ))}
              </div>
            ) : null}
            {!selected && !options.length && query.trim() ? (
              <p className="mt-1 text-xs text-faint">没有匹配的已核验字典条目。</p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-muted">
              医院
              <input
                value={hospital}
                onChange={(event) => setHospital(event.target.value)}
                required
                className="focus-ring mt-1 w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="text-xs font-semibold text-muted">
              每包克数（g）
              <input
                type="number"
                value={dose}
                onChange={(event) => setDose(event.target.value)}
                required
                min="0.001"
                step="0.1"
                placeholder="例如 10"
                className="focus-ring mt-1 w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="text-xs font-semibold text-muted">
              包装单位
              <select
                value={unit}
                onChange={(event) => setUnit(event.target.value)}
                className="focus-ring mt-1 w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal"
              >
                <option value="包">包</option>
                <option value="袋">袋</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-muted">
              炮制（可选）
              <input
                value={processing}
                onChange={(event) => setProcessing(event.target.value)}
                placeholder="例如 醋制；留空表示不区分"
                className="focus-ring mt-1 w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="text-xs font-semibold text-muted">
              生效起始日（可选，默认就诊日）
              <input
                type="date"
                value={effectiveFrom}
                onChange={(event) => setEffectiveFrom(event.target.value)}
                className="focus-ring mt-1 w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal"
              />
            </label>
            <label className="text-xs font-semibold text-muted">
              来源备注（可选）
              <input
                value={sourceNote}
                onChange={(event) => setSourceNote(event.target.value)}
                placeholder="例如 药房标签 / 处方单打印件"
                className="focus-ring mt-1 w-full rounded-xl border border-line bg-raised px-3 py-2 text-sm font-normal"
              />
            </label>
          </div>

          {error ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">{error}</p> : null}

          <button
            type="submit"
            disabled={saving || !selected}
            className="focus-ring inline-flex items-center gap-2 rounded-xl bg-jade px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {saving ? <LoaderCircle className="animate-spin" size={14} /> : <Plus aria-hidden="true" size={14} />}
            保存规格到药物字典
          </button>
        </form>
      )}
    </div>
  );
}

const REVIEW_PAGE_SIZE = 20;

/** Plain names for the fields a review record can carry; unknown ones show as stored. */
const observedFieldLabels: Record<string, string> = {
  drug: "药名",
  original_text: "处方原文",
  package_count: "包装数量",
  package_count_candidate: "识别到的包装数量",
  original_package_unit: "包装单位",
  ai_suggested_canonical_name: "AI 建议的标准药名（仅供参考）",
};

export function ReviewQueue() {
  const [page, setPage] = useState(0);
  const queue = useApiQuery<{ items: Review[]; total: number }>(
    `/api/v1/reviews?status=open&limit=${REVIEW_PAGE_SIZE}&offset=${page * REVIEW_PAGE_SIZE}`,
  );
  const reviews = queue.data?.items ?? [];
  const total = queue.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / REVIEW_PAGE_SIZE));
  const loading = queue.loading;
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState("");
  // The last record of the last page was just handled: step back instead of
  // showing an empty page while records remain.
  if (queue.data && !reviews.length && total > 0 && page > 0) setPage(totalPages - 1);

  async function resolve(event: FormEvent<HTMLFormElement>, review: Review) {
    event.preventDefault();
    setBusy(review.id);
    setActionError("");
    const form = new FormData(event.currentTarget);
    try {
      await apiFetch(`/api/v1/reviews/${review.id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note: form.get("note"),
          expected_row_version: review.row_version,
        }),
      });
      await queue.reload();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "保存审核结果失败");
    } finally {
      setBusy("");
    }
  }

  const error = actionError || (!queue.data ? queue.error : "");

  return (
    <div>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-accent">早期导入留下的待核对记录</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ink sm:text-3xl">兼容审查记录</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-subtle">
            这里只列出早期导入留下、仍需人工核对的字段记录。当前导入流程中“未解决”的病例不在这里，也不会通过这里手工修改后入库；待确认的药名在“药名词典”中单独处理。缺少医院规格的记录，可以直接在卡片内补充该药的规格。
          </p>
        </div>
        <span className="rounded-xl bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-800">{queue.data ? `${total} 项兼容记录` : "正在读取…"}</span>
      </div>

      <div className="mt-7">
        {loading ? <ListSkeleton rows={3} label="正在读取兼容审查记录" /> : null}
        {error ? (
          <Notice tone="danger" className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            {!queue.data ? <Button variant="danger" size="sm" onClick={() => void queue.reload()}>重新读取</Button> : null}
          </Notice>
        ) : null}
        {queue.data ? <RefreshNotice error={queue.error} onRetry={() => void queue.reload()} className="mb-4" /> : null}
        {queue.data && !reviews.length ? <EmptyState title="当前没有兼容审查记录" detail="“未解决”的病例会在导入结果中显示并保持未入库，不会进入这里等待人工补写。" /> : null}
        <div className="space-y-4">
          {reviews.map((review) => (
            <article key={review.id} className="surface rounded-2xl p-5 sm:p-6">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                <div className="flex items-start gap-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-700"><AlertTriangle aria-hidden="true" size={18} /></span>
                  <div>
                    <h2 className="font-semibold text-ink">
                      {getIngestionReasonExplanation(
                        review.issue_code,
                        review.blocking ? "UNRESOLVED" : "ACCEPTED",
                      ).title}
                    </h2>
                    <p className="mt-1 text-xs text-faint">记录位置：<span className="font-mono">{review.field_path}</span></p>
                  </div>
                </div>
                <StatusPill status={review.status} />
              </div>

              <IngestionReasonDetails
                code={review.issue_code}
                status={review.blocking ? "UNRESOLVED" : "ACCEPTED"}
              />

              <div className="mt-4 rounded-xl border border-line-soft bg-sunken p-4">
                <p className="text-xs font-semibold text-subtle">观察到的值</p>
                <dl className="mt-2 grid gap-2 sm:grid-cols-3">
                  {Object.entries(review.observed_value).map(([key, value]) => (
                    <div key={key}><dt className="text-2xs text-faint">{observedFieldLabels[key] ?? key}</dt><dd className="mt-0.5 break-words text-sm text-ink-soft">{String(value ?? "未记录")}</dd></div>
                  ))}
                </dl>
              </div>

              {review.issue_code === "HOSPITAL_SPECIFICATION_UNKNOWN" ? (
                <SpecSupplementForm review={review} />
              ) : null}

              <form onSubmit={(event) => resolve(event, review)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label htmlFor={`note-${review.id}`} className="text-xs font-semibold text-muted">兼容核对说明</label>
                  <input id={`note-${review.id}`} name="note" required placeholder="例如：已核对，当前医院规格尚无可信来源，剂量继续保持空值" className="focus-ring mt-1.5 w-full rounded-xl border border-line bg-raised px-3 py-2.5 text-sm" />
                </div>
                <button type="submit" disabled={busy === review.id} className="focus-ring inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-jade px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                  {busy === review.id ? <LoaderCircle className="animate-spin" size={16} /> : <Check aria-hidden="true" size={16} />}标记为已核对
                </button>
              </form>
              <a href={apiContentUrl(`/api/v1/documents/${review.document_id}/content`)} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">查看原始资料<ExternalLink size={12} /></a>
            </article>
          ))}
        </div>
        {queue.data && totalPages > 1 ? (
          <nav aria-label="兼容审查记录分页" className="mt-5 flex items-center justify-between gap-3">
            <Button disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</Button>
            <p className="text-sm text-subtle">第 {page + 1} / {totalPages} 页 · 共 {total} 项</p>
            <Button disabled={page + 1 >= totalPages} onClick={() => setPage(page + 1)}>下一页</Button>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
