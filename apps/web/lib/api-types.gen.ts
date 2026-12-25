// GENERATED FILE - do not edit by hand.
// Source: the API's OpenAPI description (apps/api). Regenerate with:
//   python scripts/generate_api_types.py
// The backend test suite fails when this file is out of date.

export type AITaskType = "encounter_interpretation" | "patient_longitudinal_analysis" | "prescription_diff_analysis" | "formula_identification" | "similar_case_analysis" | "teacher_pattern_analysis" | "study_note_generation" | "free_research" | "teacher_note_generation" | "case_record_generation";

export type AnalysisCreate = {
  task_type?: AITaskType;
};

export type ApprenticeshipNoteType = "teacher_note" | "case_record";

export type BatchVerifyPayload = {
  ids: string[];
};

export type Body_create_import_api_v1_imports_post = {
  files: string[];
  document_type?: string;
  label?: string | null;
  mock_ocr_text?: string | null;
};

export type Body_create_token_api_v1_auth_token_post = {
  grant_type?: string | null;
  username: string;
  password: string;
  scope?: string;
  client_id?: string | null;
  client_secret?: string | null;
};

export type CaseRecordGenerateRequest = {
  start_encounter_id?: string | null;
  end_encounter_id?: string | null;
};

export type DashboardCountsRead = {
  imported: number;
  accepted: number;
  unresolved: number;
  compatibility_reviews: number;
  new_patients: number;
  returning_patients: number;
};

export type DashboardRead = {
  timezone: string;
  week_start: string;
  ocr_provider: string;
  counts: DashboardCountsRead;
  recent_patients: DashboardRecentPatientRead[];
  recent_encounters: DashboardRecentEncounterRead[];
  recent_analyses: DashboardRecentAnalysisRead[];
  recent_notes: DashboardRecentNoteRead[];
};

export type DashboardRecentAnalysisRead = {
  id: string;
  task_type: AITaskType;
  created_at: string;
};

export type DashboardRecentEncounterRead = {
  id: string;
  patient_id: string;
  encounter_at: string;
  chief_complaint: string | null;
};

export type DashboardRecentNoteRead = {
  id: string;
  note_kind: NoteKind;
  created_at: string;
};

export type DashboardRecentPatientRead = {
  id: string;
  code: string;
  sex: Sex;
  last_encounter_at: string | null;
};

export type EvidencePreviewRequest = {
  based_on_version_id: string;
  evidence_encounter_ids: string[];
};

export type HTTPValidationError = {
  detail: ValidationError[];
};

export type ImportBatchRead = {
  id: string;
  label: string | null;
  status: ProcessingStatus;
  total_items: number;
  accepted_items: number;
  review_items: number;
  failed_items: number;
  unresolved_items: number;
  created_at: string;
  items: ImportItemRead[];
};

export type ImportBatchSummaryRead = {
  id: string;
  label: string | null;
  status: ProcessingStatus;
  total_items: number;
  accepted_items: number;
  review_items: number;
  failed_items: number;
  unresolved_items: number;
  created_at: string;
};

export type ImportItemRead = {
  id: string;
  ordinal: number;
  original_filename: string;
  document_id: string | null;
  status: ProcessingStatus;
  error_code: string | null;
  patient_id: string | null;
  encounter_id: string | null;
};

export type LongitudinalAnalysisCreate = {
  start_encounter_id?: string | null;
  end_encounter_id?: string | null;
};

export type MergePayload = {
  target_id: string;
};

export type NoteKind = "tongue" | "pulse" | "teacher_oral" | "student_observation" | "student_interpretation";

export type NoteRevisionCreate = {
  content: string;
  final?: boolean;
  based_on_version_id?: string | null;
  request_id?: string | null;
  evidence_encounter_ids?: string[] | null;
  preview_token?: string | null;
};

export type PatchPayload = {
  canonical_name?: string | null;
  processing_method?: string | null;
  aliases?: string[] | null;
  hospital_display_names?: string[] | null;
};

export type PatientPageRead = {
  items: PatientSummaryRead[];
  limit: number;
  offset: number;
  total: number;
};

export type PatientSummaryRead = {
  id: string;
  internal_patient_code: string;
  display_name: string | null;
  sex: Sex;
  estimated_birth_year: number | null;
  first_encounter_at: string | null;
  last_encounter_at: string | null;
  encounter_count: number;
};

export type PrescriptionDiffEncounterRead = {
  id: string;
  encounter_at: string;
  document_id: string;
};

export type PrescriptionDiffEvidenceRead = {
  previous_encounter_id: string | null;
  current_encounter_id: string | null;
  previous_document_id: string | null;
  current_document_id: string | null;
  previous_prescription_item_id: string | null;
  current_prescription_item_id: string | null;
};

export type PrescriptionDiffItemRead = {
  primary_change: string;
  change_types: string[];
  identity_basis: string;
  canonical_identity: string | null;
  previous_raw_name: string | null;
  current_raw_name: string | null;
  previous_processing: string | null;
  current_processing: string | null;
  processing_changed: boolean;
  previous_dose_g: string | null;
  current_dose_g: string | null;
  signed_change_g: string | null;
  absolute_change_g: string | null;
  dose_change: string;
  previous_dose_scope: string | null;
  current_dose_scope: string | null;
  previous_normalization_status: string | null;
  current_normalization_status: string | null;
  evidence: PrescriptionDiffEvidenceRead;
};

export type PrescriptionDiffRead = {
  algorithm_version: string;
  dose_basis: string;
  previous_encounter: PrescriptionDiffEncounterRead;
  current_encounter: PrescriptionDiffEncounterRead;
  summary: PrescriptionDiffSummaryRead;
  items: PrescriptionDiffItemRead[];
};

export type PrescriptionDiffSummaryRead = {
  total: number;
  added: number;
  removed: number;
  dose_increased: number;
  dose_decreased: number;
  processing_changed: number;
  unchanged: number;
  normalization_pending: number;
  unknown_dose: number;
};

export type ProcessingStatus = "UPLOADED" | "QUEUED" | "OCR_RUNNING" | "OCR_COMPLETED" | "TEMPLATE_DETECTED" | "PARSING" | "STRUCTURING" | "PATIENT_MATCHING" | "NORMALIZING" | "VALIDATING" | "REVIEW_REQUIRED" | "ACCEPTED" | "UNRESOLVED" | "FAILED";

export type ProviderEnabledUpdate = {
  slot?: string;
  enabled: boolean;
};

export type ProviderSettingRead = {
  slot: string;
  adapter: string | null;
  base_url: string | null;
  model: string | null;
  enabled: boolean;
  confirmed_identifiable_upload: boolean;
  configured: boolean;
  api_key_masked: string | null;
};

export type ProviderSettingUpdate = {
  adapter: string;
  base_url: string;
  model: string;
  api_key?: string;
  confirmed_identifiable_upload: boolean;
  slot?: string;
};

export type ReviewItemRead = {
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
  proposed_value: Record<string, unknown> | null;
  status: ReviewStatus;
  resolution_note: string | null;
  created_at: string;
  row_version: number;
  hospital: string | null;
  encounter_date: string | null;
};

export type ReviewPageRead = {
  items: ReviewItemRead[];
  total: number;
  limit: number;
  offset: number;
};

export type ReviewResolveRequest = {
  note: string;
  value?: Record<string, unknown> | null;
  expected_row_version: number;
};

export type ReviewStatus = "open" | "resolved" | "dismissed";

export type Sex = "male" | "female" | "other" | "unknown";

export type SpecificationPayload = {
  drug_dictionary_id: string;
  hospital: string;
  package_dose_g: number | string;
  original_package_unit: string;
  processing_method?: string | null;
  effective_from?: string | null;
  effective_to?: string | null;
  source_note?: string | null;
};

export type StudentNoteCreate = {
  note_kind: NoteKind;
  content: string;
  request_id?: string | null;
};

export type StudentNoteRead = {
  id: string;
  patient_id: string;
  encounter_id: string | null;
  note_kind: NoteKind;
  content: string;
  version: number;
  created_at: string;
};

export type TokenResponse = {
  access_token: string;
  token_type: string;
  expires_in: number;
};

export type UnresolvedIngestionRead = {
  id: string;
  document_id: string;
  template: string;
  failure_stage: ProcessingStatus;
  failure_reason_code: string;
  reason_category: string;
  critical_fields_affected: string[];
  parser_name: string | null;
  parser_version: string | null;
  normalizer_version: string | null;
  validation_policy_version: string;
  ocr_provider: string | null;
  ocr_version: string | null;
  retry_count: number;
  last_attempt_at: string;
  resolved_at: string | null;
  resolution: string | null;
};

export type UserOriginalNoteCreate = {
  note_type: ApprenticeshipNoteType;
  content: string;
  title?: string | null;
  encounter_ids: string[];
};

export type ValidationError = {
  loc: (string | number)[];
  msg: string;
  type: string;
  input: unknown;
  ctx: Record<string, unknown>;
};

export type VerifyPayload = {
  canonical_name: string;
  processing_method?: string | null;
};

/** JSON success body of every endpoint that declares its response shape. */
export type ApiResponses = {
  "GET /api/v1/auth/me": Record<string, string | boolean>;
  "POST /api/v1/auth/token": TokenResponse;
  "GET /api/v1/dashboard": DashboardRead;
  "POST /api/v1/documents/{document_id}/retry": Record<string, string>;
  "GET /api/v1/encounters/{encounter_id}/prescription-diff": PrescriptionDiffRead;
  "POST /api/v1/encounters/{encounter_id}/student-notes": StudentNoteRead;
  "GET /api/v1/encounters/{encounter_id}/student-notes/{note_id}": StudentNoteRead;
  "GET /api/v1/imports": ImportBatchSummaryRead[];
  "POST /api/v1/imports": ImportBatchRead;
  "GET /api/v1/imports/{batch_id}": ImportBatchRead;
  "GET /api/v1/ingestion/unresolved": UnresolvedIngestionRead[];
  "GET /api/v1/patients": PatientPageRead;
  "GET /api/v1/reviews": ReviewPageRead;
  "POST /api/v1/reviews/{review_id}/resolve": ReviewItemRead;
  "PUT /api/v1/settings/ai-provider": ProviderSettingRead;
  "PATCH /api/v1/settings/ai-provider": ProviderSettingRead;
  "GET /health/live": Record<string, string>;
};

/** Endpoints that still return an undeclared JSON object; type these by hand. */
export type UndeclaredApiResponses =
  | "GET /api/v1/analyses/{analysis_id}"
  | "GET /api/v1/backup-status"
  | "GET /api/v1/drug-dictionary"
  | "POST /api/v1/drug-dictionary/batch-verify"
  | "POST /api/v1/drug-dictionary/specifications"
  | "PATCH /api/v1/drug-dictionary/{entry_id}"
  | "POST /api/v1/drug-dictionary/{entry_id}/disable"
  | "POST /api/v1/drug-dictionary/{entry_id}/merge"
  | "POST /api/v1/drug-dictionary/{entry_id}/restore"
  | "POST /api/v1/drug-dictionary/{entry_id}/verify"
  | "POST /api/v1/encounters/{encounter_id}/analyses"
  | "GET /api/v1/encounters/{encounter_id}/owner"
  | "POST /api/v1/encounters/{encounter_id}/teacher-note-drafts"
  | "GET /api/v1/notes"
  | "GET /api/v1/notes/versions/{version_id}"
  | "GET /api/v1/notes/{note_id}"
  | "POST /api/v1/notes/{note_id}/evidence-preview"
  | "POST /api/v1/notes/{note_id}/regenerate"
  | "POST /api/v1/notes/{note_id}/revisions"
  | "GET /api/v1/patients/{patient_id}"
  | "POST /api/v1/patients/{patient_id}/case-record-drafts"
  | "GET /api/v1/patients/{patient_id}/encounters/{encounter_id}"
  | "GET /api/v1/patients/{patient_id}/longitudinal-analyses"
  | "POST /api/v1/patients/{patient_id}/longitudinal-analyses"
  | "GET /api/v1/patients/{patient_id}/notes"
  | "POST /api/v1/patients/{patient_id}/notes"
  | "GET /api/v1/settings/ai-provider"
  | "DELETE /api/v1/settings/ai-provider"
  | "GET /health";
