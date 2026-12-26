/**
 * Built-in Student & Community Life Sample Corpora
 * Allows Cosmo Hacks judges and students to test live contradiction auditing,
 * native DOCX chart parsing, oral rehearsal, and Anki export in one click.
 */

import { parseOoxmlChartXml, parsePlainDocument } from "../parsers/document-parsers.mjs";

export const THESIS_CHART_XML = `<?xml version="1.0" encoding="UTF-8"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>Chapter 4 Model Validation Metrics (word/charts/chart1.xml)</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:barChart>
        <c:ser>
          <c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Validation Accuracy</c:v></c:pt></c:strCache></c:strRef></c:tx>
          <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>5-Fold Cross-Validation</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>91.8%</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
        <c:ser>
          <c:tx><c:strRef><c:strCache><c:pt idx="0"><c:v>Macro F1-Score</c:v></c:pt></c:strCache></c:strRef></c:tx>
          <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>5-Fold Cross-Validation</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>0.918</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
      </c:barChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`;

export function loadThesisDefenseSample() {
  const chart = parseOoxmlChartXml(THESIS_CHART_XML, "Chapter 4 Validation Chart");

  const thesisRaw = `[Page 12]
Chapter 1 Problem Statement: Non-native English undergraduate students experience acute oral recall anxiety during synchronous thesis defenses when cross-referencing long manuscripts under time pressure.

[Page 42]
Chapter 3 Methodology: We evaluate our classifier using stratified 5-fold cross-validation across 1,420 held-out student samples with strict fold isolation to prevent data leakage (Table 3.1).

[Page 68]
Chapter 4 Results Table 4.3: Verified 5-fold validation accuracy reaches 91.8%, with macro F1-score 0.918 at decision threshold 0.65. Local BM25F indexing latency measured 2.83ms median across 147 pages.

[Page 94]
Chapter 5 Discussion: Reconciling draft slides against final experimental tables eliminates unintentional misstatements during panel Q&A.`;

  const slidesRaw = `[Slide 1]
Undergraduate Thesis Defense: Local-First Academic Retrieval & Oral Composure.

[Slide 8]
Dataset & Protocol: Evaluated on 1,250 student samples using stratified cross-validation.

[Slide 14]
Results Overview: Validation accuracy reached 94.2% with macro F1-score 0.918 and retrieval latency of 14.5ms across local files.`;

  const chartDoc = {
    name: "Chapter4-Charts.docx",
    role: "reference",
    pages: [
      {
        page: 1,
        unitLabel: "Chart XML",
        text: chart.text
      }
    ]
  };

  return {
    id: "thesis",
    title: "Undergraduate Thesis Defense Pack",
    subtitle: "Thesis PDF + Defense Slide Deck + Word XML Chart (3 planted cross-file contradictions)",
    documents: [
      parsePlainDocument("Final-Thesis-2026.pdf", thesisRaw, "reference"),
      parsePlainDocument("Defense-Slides.pdf", slidesRaw, "slides"),
      chartDoc
    ]
  };
}

export function loadCommunityRoboticsSample() {
  const notebookRaw = `[Page 4]
Engineering Notebook Summary: Our student robotics club serves local middle schools through weekend STEM workshops. Verified outreach log (Appendix B) records 185 students mentored across 42 volunteer hours.

[Page 19]
Mechanical Design & Weight Audit: Final competition chassis inspection measured robot weight at 11.4kg with an average scoring cycle time of 4.6sec under full match load (Table 2.2).

[Page 31]
Community Grant Budget Ledger: Verified hardware and workshop materials budget totals $2,450 based on vendor invoices (Sheet 1), covering microcontroller kits and community lab supplies.`;

  const pitchSlidesRaw = `[Slide 2]
Community STEM Impact: Our team mentored 240 students across neighborhood robotics workshops this season.

[Slide 7]
Engineering Performance: Lightweight 9.8kg competition robot achieving 4.6sec scoring cycles during regional qualifiers.

[Slide 11]
Student Club Grant Request: Total season materials and outreach budget is $3,100 to expand free weekend workshops.`;

  return {
    id: "robotics",
    title: "Student Robotics & Community Grant Pack",
    subtitle: "Engineering Notebook + Judge Pitch Slides (outreach, weight & grant budget conflicts)",
    documents: [
      parsePlainDocument("Engineering-Notebook-2026.pdf", notebookRaw, "reference"),
      parsePlainDocument("Impact-Award-Slides.pdf", pitchSlidesRaw, "slides")
    ]
  };
}
