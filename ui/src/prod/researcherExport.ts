/*
  Exports the researcher's de-identified eligibility answers from the public ledger in formats
  used by clinical researchers and data pipelines (CSV, TSV, JSON, JSONL, Markdown).

  Privacy rule: only public ledger fields and request timestamps are exported. Request secrets
  (`requestSecret`) and the researcher's identity secret are never part of the export input or
  output.
*/
import type { AnswerStatus } from "./answers";

export const EXPORT_FORMATS = ["csv", "tsv", "json", "jsonl", "md"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type ExportScope = "all" | "answered";

export type ExportAnswerRow = {
  readonly studyId: string;
  readonly studyName: string;
  readonly glucoseThreshold: number | null;
  readonly requestKey: string;
  readonly status: AnswerStatus;
  readonly eligible: boolean | null;
  readonly participant: string | null;
  readonly openedAt: string;
};

export type ExportStudySummary = {
  readonly studyId: string;
  readonly studyName: string;
  readonly glucoseThreshold: number | null;
  readonly totalRequests: number;
  readonly yes: number;
  readonly no: number;
  readonly waiting: number;
  readonly unopened: number;
  readonly distinctParticipants: number;
  readonly distinctEligible: number;
  readonly distinctIneligible: number;
  readonly eligibilityRate: number | null;
};

export type ExportMeta = {
  readonly network: string;
  readonly contract: string;
  readonly exportedAt?: string;
  readonly scope: ExportScope;
  readonly studySlug?: string;
};

export type ExportArtifact = {
  readonly format: ExportFormat;
  readonly content: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly rowCount: number;
};

const MIME_TYPES: Record<ExportFormat, string> = {
  csv: "text/csv;charset=utf-8",
  tsv: "text/tab-separated-values;charset=utf-8",
  json: "application/json;charset=utf-8",
  jsonl: "application/x-ndjson;charset=utf-8",
  md: "text/markdown;charset=utf-8",
};

const COLUMNS = [
  "study_id",
  "study_name",
  "glucose_threshold_mg_dl",
  "request_key",
  "status",
  "eligible",
  "participant_pseudonym",
  "opened_at",
] as const;

const PRIVACY_NOTE =
  "Public ledger eligibility answers only. No patient identities, clinical measurements, clinic sites, or secrets are included.";

/** Neutralizes spreadsheet formula injection (CSV/TSV cells starting with =, +, -, @, tab, CR). */
function safeSpreadsheetText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function csvCell(value: string): string {
  const safe = safeSpreadsheetText(value);
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function tsvCell(value: string): string {
  return safeSpreadsheetText(value).replace(/[\t\r\n]+/g, " ");
}

function mdCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
}

function slugOf(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug || "study";
}

function rowCells(row: ExportAnswerRow): readonly string[] {
  return [
    row.studyId,
    row.studyName,
    row.glucoseThreshold === null ? "" : String(row.glucoseThreshold),
    row.requestKey,
    row.status,
    row.eligible === null ? "" : String(row.eligible),
    row.participant ?? "",
    row.openedAt,
  ];
}

/** Filters rows by scope ("all" keeps waiting/unopened; "answered" keeps only yes/no). */
export function filterExportRows(
  rows: readonly ExportAnswerRow[],
  scope: ExportScope,
  studyId?: string | null,
): ExportAnswerRow[] {
  return rows.filter((row) => {
    if (studyId && row.studyId !== studyId) return false;
    if (scope === "answered") return row.status === "yes" || row.status === "no";
    return true;
  });
}

/** Computes per-study aggregate counts and deduplicated participant eligibility rates. */
export function summarizeExportRows(rows: readonly ExportAnswerRow[]): ExportStudySummary[] {
  const byStudy = new Map<
    string,
    {
      studyId: string;
      studyName: string;
      glucoseThreshold: number | null;
      totalRequests: number;
      yes: number;
      no: number;
      waiting: number;
      unopened: number;
      participants: Set<string>;
      eligibleParticipants: Set<string>;
      ineligibleParticipants: Set<string>;
    }
  >();

  for (const row of rows) {
    let entry = byStudy.get(row.studyId);
    if (!entry) {
      entry = {
        studyId: row.studyId,
        studyName: row.studyName,
        glucoseThreshold: row.glucoseThreshold,
        totalRequests: 0,
        yes: 0,
        no: 0,
        waiting: 0,
        unopened: 0,
        participants: new Set<string>(),
        eligibleParticipants: new Set<string>(),
        ineligibleParticipants: new Set<string>(),
      };
      byStudy.set(row.studyId, entry);
    }
    entry.totalRequests++;
    if (row.status === "yes") entry.yes++;
    else if (row.status === "no") entry.no++;
    else if (row.status === "waiting") entry.waiting++;
    else if (row.status === "unopened") entry.unopened++;

    if (row.participant) {
      entry.participants.add(row.participant);
      if (row.status === "yes") entry.eligibleParticipants.add(row.participant);
      else if (row.status === "no") entry.ineligibleParticipants.add(row.participant);
    }
  }

  return [...byStudy.values()].map((e) => {
    const distinctParticipants = e.participants.size;
    const distinctEligible = e.eligibleParticipants.size;
    const distinctIneligible = e.ineligibleParticipants.size;
    return {
      studyId: e.studyId,
      studyName: e.studyName,
      glucoseThreshold: e.glucoseThreshold,
      totalRequests: e.totalRequests,
      yes: e.yes,
      no: e.no,
      waiting: e.waiting,
      unopened: e.unopened,
      distinctParticipants,
      distinctEligible,
      distinctIneligible,
      eligibilityRate:
        distinctParticipants > 0
          ? Number((distinctEligible / distinctParticipants).toFixed(4))
          : null,
    };
  });
}

function toCsv(rows: readonly ExportAnswerRow[]): string {
  const lines = [COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(rowCells(row).map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function toTsv(rows: readonly ExportAnswerRow[]): string {
  const lines = [COLUMNS.join("\t")];
  for (const row of rows) {
    lines.push(rowCells(row).map(tsvCell).join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

function toJson(rows: readonly ExportAnswerRow[], meta: ExportMeta, exportedAt: string): string {
  const payload = {
    type: "telesphoros-answers-export",
    format: 1,
    exportedAt,
    network: meta.network,
    contract: meta.contract,
    scope: meta.scope,
    note: PRIVACY_NOTE,
    studies: summarizeExportRows(rows),
    answers: rows,
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

function toJsonl(rows: readonly ExportAnswerRow[], meta: ExportMeta): string {
  if (rows.length === 0) return "";
  return `${rows
    .map((row) =>
      JSON.stringify({
        network: meta.network,
        contract: meta.contract,
        ...row,
      }),
    )
    .join("\n")}\n`;
}

function toMarkdown(
  rows: readonly ExportAnswerRow[],
  meta: ExportMeta,
  exportedAt: string,
): string {
  const summaries = summarizeExportRows(rows);
  const lines: string[] = [
    "# Telesphoros Research Answers Export",
    "",
    `- **Network:** \`${meta.network}\``,
    `- **Contract:** \`${meta.contract}\``,
    `- **Exported at (UTC):** ${exportedAt}`,
    `- **Scope:** ${meta.scope === "answered" ? "Answered only" : "All requests"}`,
    `- **Privacy:** ${PRIVACY_NOTE}`,
    "",
    "## Study summaries",
    "",
    "| Study | Threshold (mg/dL) | Yes | No | Waiting | Distinct participants | Eligibility rate |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const s of summaries) {
    const threshold = s.glucoseThreshold === null ? "—" : `>= ${s.glucoseThreshold}`;
    const rate = s.eligibilityRate === null ? "—" : `${(s.eligibilityRate * 100).toFixed(1)}%`;
    lines.push(
      `| ${mdCell(s.studyName)} | ${threshold} | ${s.yes} | ${s.no} | ${s.waiting} | ${s.distinctParticipants} | ${rate} |`,
    );
  }
  lines.push(
    "",
    "## Answers",
    "",
    "| Study | Status | Eligible | Participant pseudonym | Request key | Opened (UTC) |",
    "| --- | --- | --- | --- | --- | --- |",
  );
  for (const row of rows) {
    const eligible = row.eligible === null ? "—" : row.eligible ? "true" : "false";
    const participant = row.participant ? `\`${row.participant}\`` : "—";
    lines.push(
      `| ${mdCell(row.studyName)} | ${row.status} | ${eligible} | ${participant} | \`${row.requestKey}\` | ${row.openedAt} |`,
    );
  }
  lines.push("");
  return lines.join("\n");
}

/** Builds the serialized export content, safe filename, and MIME type for `format`. */
export function buildResearcherExport(
  rows: readonly ExportAnswerRow[],
  format: ExportFormat,
  meta: ExportMeta,
): ExportArtifact {
  const exportedAt = meta.exportedAt ?? new Date().toISOString();
  const datePart = exportedAt.slice(0, 10);
  const studyPart = meta.studySlug ? slugOf(meta.studySlug) : "all";
  const fileName = `telesphoros-answers-${studyPart}-${datePart}.${format}`;

  let content: string;
  switch (format) {
    case "csv":
      content = toCsv(rows);
      break;
    case "tsv":
      content = toTsv(rows);
      break;
    case "json":
      content = toJson(rows, meta, exportedAt);
      break;
    case "jsonl":
      content = toJsonl(rows, meta);
      break;
    case "md":
      content = toMarkdown(rows, meta, exportedAt);
      break;
  }

  return {
    format,
    content,
    fileName,
    mimeType: MIME_TYPES[format],
    rowCount: rows.length,
  };
}
