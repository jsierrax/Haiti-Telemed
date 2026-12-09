import { describe, expect, it } from "vitest";
import {
  buildResearcherExport,
  type ExportAnswerRow,
  filterExportRows,
  summarizeExportRows,
} from "./researcherExport";

const STUDY_A = "aa".repeat(32);
const STUDY_B = "bb".repeat(32);
const PARTICIPANT_1 = "e1".repeat(32);
const PARTICIPANT_2 = "3a".repeat(32);
const REQ_1 = "11".repeat(32);
const REQ_2 = "22".repeat(32);
const REQ_3 = "33".repeat(32);
const REQ_4 = "44".repeat(32);

const ROW_1: ExportAnswerRow = {
  studyId: STUDY_A,
  studyName: "Glucose",
  glucoseThreshold: 140,
  requestKey: REQ_1,
  status: "yes",
  eligible: true,
  participant: PARTICIPANT_1,
  openedAt: "2026-12-09T03:41:00.000Z",
};
const ROW_2: ExportAnswerRow = {
  studyId: STUDY_A,
  studyName: "Glucose",
  glucoseThreshold: 140,
  requestKey: REQ_2,
  status: "no",
  eligible: false,
  participant: PARTICIPANT_2,
  openedAt: "2026-12-09T05:24:00.000Z",
};
const ROW_3: ExportAnswerRow = {
  studyId: STUDY_A,
  studyName: "Glucose",
  glucoseThreshold: 140,
  requestKey: REQ_3,
  status: "waiting",
  eligible: null,
  participant: null,
  openedAt: "2026-12-09T05:30:00.000Z",
};
const ROW_4: ExportAnswerRow = {
  studyId: STUDY_B,
  studyName: 'FIU, "Diabetes" | 2026',
  glucoseThreshold: 150,
  requestKey: REQ_4,
  status: "yes",
  eligible: true,
  participant: PARTICIPANT_1,
  openedAt: "2026-12-09T06:00:00.000Z",
};
const SAMPLE_ROWS: ExportAnswerRow[] = [ROW_1, ROW_2, ROW_3, ROW_4];

const META = {
  network: "preprod",
  contract: "58".repeat(32),
  exportedAt: "2026-12-09T06:15:00.000Z",
  scope: "all" as const,
};

describe("researcher answers export", () => {
  it("filters rows by scope and optional study ID", () => {
    expect(filterExportRows(SAMPLE_ROWS, "all")).toHaveLength(4);
    expect(filterExportRows(SAMPLE_ROWS, "answered")).toHaveLength(3);
    expect(filterExportRows(SAMPLE_ROWS, "answered", STUDY_A)).toHaveLength(2);
    expect(filterExportRows(SAMPLE_ROWS, "all", STUDY_B)).toHaveLength(1);
  });

  it("summarizes each study with deduplicated participant counts and eligibility rate", () => {
    const repeated: ExportAnswerRow[] = [
      ...SAMPLE_ROWS,
      {
        ...ROW_1,
        requestKey: "55".repeat(32),
        openedAt: "2026-12-09T06:05:00.000Z",
      },
    ];
    const summaries = summarizeExportRows(repeated);
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toEqual({
      studyId: STUDY_A,
      studyName: "Glucose",
      glucoseThreshold: 140,
      totalRequests: 4,
      yes: 2,
      no: 1,
      waiting: 1,
      unopened: 0,
      distinctParticipants: 2,
      distinctEligible: 1,
      distinctIneligible: 1,
      eligibilityRate: 0.5,
    });
  });

  it("exports RFC 4180 CSV with formula-injection protection", () => {
    const formulaRow: ExportAnswerRow = {
      ...ROW_1,
      studyName: "=CMD|' /C calc'!A0",
    };
    const out = buildResearcherExport([ROW_4, formulaRow], "csv", {
      ...META,
      studySlug: "Glucose",
    });
    expect(out.fileName).toBe("telesphoros-answers-glucose-2026-12-09.csv");
    expect(out.mimeType).toBe("text/csv;charset=utf-8");
    const lines = out.content.trimEnd().split("\n");
    expect(lines[0]).toBe(
      "study_id,study_name,glucose_threshold_mg_dl,request_key,status,eligible,participant_pseudonym,opened_at",
    );
    expect(lines[1]).toContain('"FIU, ""Diabetes"" | 2026"');
    // Formula prefix is neutralized with a leading apostrophe.
    expect(lines[2]).toContain(",'=CMD|' /C calc'!A0,");
  });

  it("exports TSV with tab delimiters and flattened whitespace", () => {
    const out = buildResearcherExport(SAMPLE_ROWS.slice(0, 2), "tsv", META);
    expect(out.fileName).toBe("telesphoros-answers-all-2026-12-09.tsv");
    expect(out.mimeType).toBe("text/tab-separated-values;charset=utf-8");
    const lines = out.content.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]?.split("\t")).toHaveLength(8);
    expect(lines[1]?.split("\t")[4]).toBe("yes");
    expect(lines[2]?.split("\t")[4]).toBe("no");
  });

  it("exports structured JSON with study summaries and metadata", () => {
    const out = buildResearcherExport(SAMPLE_ROWS, "json", META);
    expect(out.fileName).toBe("telesphoros-answers-all-2026-12-09.json");
    expect(out.mimeType).toBe("application/json;charset=utf-8");
    const parsed = JSON.parse(out.content) as {
      type: string;
      format: number;
      network: string;
      studies: unknown[];
      answers: ExportAnswerRow[];
    };
    expect(parsed.type).toBe("telesphoros-answers-export");
    expect(parsed.format).toBe(1);
    expect(parsed.network).toBe("preprod");
    expect(parsed.studies).toHaveLength(2);
    expect(parsed.answers).toHaveLength(4);
    expect(out.content).not.toContain("requestSecret");
  });

  it("exports JSONL with one self-contained JSON object per line", () => {
    const answered = filterExportRows(SAMPLE_ROWS, "answered");
    const out = buildResearcherExport(answered, "jsonl", { ...META, scope: "answered" });
    expect(out.fileName).toBe("telesphoros-answers-all-2026-12-09.jsonl");
    expect(out.mimeType).toBe("application/x-ndjson;charset=utf-8");
    const lines = out.content.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      const obj = JSON.parse(line) as { network: string; status: string };
      expect(obj.network).toBe("preprod");
      expect(["yes", "no"]).toContain(obj.status);
    }
  });

  it("exports a Markdown summary report escaping pipe characters", () => {
    const out = buildResearcherExport(SAMPLE_ROWS, "md", META);
    expect(out.fileName).toBe("telesphoros-answers-all-2026-12-09.md");
    expect(out.mimeType).toBe("text/markdown;charset=utf-8");
    expect(out.content).toContain("# Telesphoros Research Answers Export");
    expect(out.content).toContain("## Study summaries");
    expect(out.content).toContain('FIU, "Diabetes" \\| 2026');
    expect(out.content).toContain("| Glucose | >= 140 | 1 | 1 | 1 | 2 | 50.0% |");
  });
});
