// Shapes and labels shared by the patient workspace screens.

export type PrescriptionItem = {
  id: string;
  original_text: string;
  is_basic_drug: boolean;
  raw_drug_name: string;
  canonical_drug_name: string | null;
  processing_method: string | null;
  explicit_package_dose_g: string | null;
  package_count: string | null;
  original_package_unit: string | null;
  calculated_dose_g: string | null;
  display_dose: string;
  dose_source: string;
  dose_scope: string;
  review_status: string;
  source: string;
};

/** Light row for the date index; full content is fetched per encounter. */
export type EncounterSummary = {
  id: string;
  encounter_at: string;
  hospital: string;
  department: string | null;
  physician: string | null;
  chief_complaint_raw: string | null;
  source: string;
  prescription_item_count: number;
  student_note_count: number;
  ai_analysis_count: number;
};

export type PatientSummary = {
  id: string;
  internal_patient_code: string;
  display_name: string | null;
  sex: string;
  estimated_birth_year: number | null;
  encounter_count: number;
  encounters: EncounterSummary[];
  view: "summary";
};

export type Encounter = {
  id: string;
  encounter_at: string;
  hospital: string;
  department: string | null;
  physician: string | null;
  age_at_encounter: number | null;
  chief_complaint_raw: string | null;
  present_illness_raw: string | null;
  past_history_raw: string | null;
  allergy_raw: string | null;
  source: string;
  document_id: string;
  document_url: string;
  symptoms: Array<{ id: string; raw: string; normalized: string | null; status: string; trend: string | null; source: string }>;
  diagnoses: Array<{ id: string; raw: string; normalized: string | null; diagnosis_type: string; is_primary: boolean; source: string }>;
  prescriptions: Array<{ id: string; total_decoctions: number | null; raw_instruction_text: string | null; source: string; items: PrescriptionItem[] }>;
  student_notes: Array<{ id: string; note_kind: string; content: string; source: string; version: number }>;
  ai_analyses: Array<{ id: string; task_type: string; provider: string; model: string; output: string; source: string }>;
};

export const trendLabels: Record<string, string> = {
  improved: "改善 ↑",
  worsened: "加重 ↓",
  resolved: "已缓解",
  new: "新出现",
  persistent: "持续",
};

export const noteTypeLabels: Record<string, string> = {
  teacher_note: "跟师笔记",
  case_record: "医案整理",
};

export function formatDay(value: string) {
  return new Date(value).toLocaleDateString("zh-CN");
}
