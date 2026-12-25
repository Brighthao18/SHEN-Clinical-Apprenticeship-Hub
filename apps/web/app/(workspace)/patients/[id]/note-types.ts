import { apiFetch } from "@/lib/api";
import { type EvidencePreviewData, type NoteEvidenceSnapshotSummary } from "@/lib/note-evidence-preview";

// Shapes, labels and list reads shared by every screen that shows 师承 works.

export type { EvidencePreviewData, NoteEvidenceSnapshotSummary };

export type NoteVersionData = {
  id: string;
  note_id: string;
  patient_id: string;
  note_type: string;
  version: number;
  version_type: string;
  title: string | null;
  content: string;
  structured_output: {
    evidence_refs?: Array<{
      evidence_ref_id: string;
      claim: string;
      evidence_encounter_ids: string[];
      evidence_type: string;
    }>;
  } | null;
  evidence_encounters: string[];
  source_context_hash: string;
  /** 该版本实际采用的依据摘要；NULL = 历史版本未保存快照（不按当前资料补建）。 */
  evidence_snapshot: NoteEvidenceSnapshotSummary | null;
  provider: string | null;
  model: string | null;
  prompt_version: number | null;
  based_on_version_id: string | null;
  created_at: string;
  source: string;
};

/** 列表接口只返回摘要：正文与 AI 结构化输出在编辑页按需读取。 */
export type NoteVersionSummary = Omit<NoteVersionData, "content" | "structured_output">;

export type NoteListItem = {
  note_id: string;
  patient_id: string;
  note_type: string;
  version_count: number;
  first_created_at: string;
  latest: NoteVersionSummary;
  /** Newest user_final version; null until the note was ever finalized. */
  latest_final: NoteVersionSummary | null;
  evidence_window?: {
    latest_evidence_encounter_at: string | null;
    later_encounter_count: number;
  };
};

export type NoteHistory = {
  note_id: string;
  patient_id: string;
  patient: {
    id: string;
    internal_patient_code: string;
    display_name: string | null;
  } | null;
  note_type: string;
  evidence_window?: {
    latest_evidence_encounter_at: string | null;
    later_encounter_count: number;
  };
  /** 已采用的资料与当前数据的一致性：提示重新核对可用，绝不判作品过期。 */
  evidence_status?: {
    status: "ok" | "ambiguous" | "unresolvable";
    matches_current_data?: boolean;
  } | null;
  versions: NoteVersionData[];
};

/** POST /notes/{id}/evidence-preview 的只读响应类型在 lib/note-evidence-preview。 */

export type PatientNotesQuery = {
  limit?: number;
  offset?: number;
  /** latest：最新版本创建时间降序（新建/刚更新的作品排最前）。 */
  sort?: "first_created" | "latest";
  note_type?: "teacher_note" | "case_record";
  /** 按最新版本的依据就诊过滤（跟师笔记面板按当前就诊取作品）。 */
  encounter_id?: string;
};

export type PatientNotesPage = {
  items: NoteListItem[];
  total: number;
  limit: number;
  offset: number;
};

export function listPatientNotes(
  patientId: string,
  query: PatientNotesQuery = {},
): Promise<PatientNotesPage> {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  if (query.sort) params.set("sort", query.sort);
  if (query.note_type) params.set("note_type", query.note_type);
  if (query.encounter_id) params.set("encounter_id", query.encounter_id);
  const search = params.toString();
  return apiFetch<PatientNotesPage>(`/api/v1/patients/${patientId}/notes${search ? `?${search}` : ""}`);
}

export const versionTypeLabels: Record<string, string> = {
  user_original: "用户原稿",
  ai_draft: "AI 草稿",
  user_draft: "用户草稿",
  user_final: "用户定稿",
};

export const noteTypeLabels: Record<string, string> = {
  teacher_note: "跟师笔记",
  case_record: "医案整理",
};

export const evidenceTypeLabels: Record<string, string> = {
  physician_record: "医生记录",
  student_note: "学生补录",
  ai_extracted: "AI抽取",
  deterministic_prescription_diff: "确定性处方Diff",
  record_absence: "未见记录",
  mixed: "多来源",
};
