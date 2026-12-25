import { noteTypeLabels, versionTypeLabels, type NoteHistory, type NoteVersionData } from "./note-types";

export function versionLabel(version: NoteVersionData) {
  return `v${version.version} · ${versionTypeLabels[version.version_type] ?? version.version_type} · ${new Date(
    version.created_at,
  ).toLocaleString("zh-CN")}`;
}

export function buildExportMarkdown(
  version: NoteVersionData,
  patient: NoteHistory["patient"],
): string {
  const typeLabel = noteTypeLabels[version.note_type] ?? version.note_type;
  const lines = [
    `# ${version.title || typeLabel}`,
    "",
    `- 作品类型：${typeLabel}`,
    `- 患者：${patient?.internal_patient_code ?? version.patient_id}${patient?.display_name ? `（${patient.display_name}）` : ""}`,
    `- 版本：v${version.version} · ${versionTypeLabels[version.version_type] ?? version.version_type} · ${new Date(version.created_at).toLocaleString("zh-CN")}`,
  ];
  if (version.provider) {
    lines.push(`- 生成信息：${version.provider} / ${version.model} · 提示词 v${version.prompt_version}（AI 草稿，供修改定稿）`);
  }
  lines.push(`- 来源就诊数：${version.evidence_encounters.length}（见文末内容依据）`);
  lines.push("", "---", "", version.content);
  return lines.join("\n");
}

/** AI 证据结构化引用里出现的全部就诊 ID（无结构化输出则为空）。 */
export function structuredRefIdsOf(version: NoteVersionData): string[] {
  return (
    version.structured_output?.evidence_refs?.flatMap((ref) => ref.evidence_encounter_ids) ?? []
  );
}

export function exportVersion(version: NoteVersionData, patient: NoteHistory["patient"]) {
  const markdown = buildExportMarkdown(version, patient);
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const typeLabel = noteTypeLabels[version.note_type] ?? "笔记";
  const patientCode = patient?.internal_patient_code ?? version.patient_id.slice(0, 8);
  const day = new Date(version.created_at).toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `${typeLabel}_${patientCode}_v${version.version}_${day}.md`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
