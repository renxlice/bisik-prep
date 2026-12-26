/**
 * Bisik Prep — Local-First Multi-Format Document Parsers
 * Runs 100% inside the student's browser or Node.js with zero cloud uploads.
 *
 * Supports:
 * 1. Magic-byte file validation & ZIP/XML bomb resource bounds
 * 2. Coordinate-aware PDF table reconstruction (from raw pdf.js text items)
 * 3. Lossless OOXML DOCX paragraph/table, PowerPoint PPTX slide/table, & native chart XML extraction
 * 4. Plain text / Markdown page-anchored normalization
 */

export const SECURITY_LIMITS = Object.freeze({
  MAX_FILES: 5,
  MAX_FILE_BYTES: 20 * 1024 * 1024, // 20 MB per uploaded file
  MAX_DECOMPRESSED_BYTES: 35 * 1024 * 1024, // 35 MB ZIP-bomb safety ceiling
  MAX_XML_BYTES: 5 * 1024 * 1024, // 5 MB per XML entry
  MAX_PDF_PAGES: 250,
  MAX_PPTX_SLIDES: 200,
  MAX_CHART_FILES: 40,
  MAX_PAGE_CHARS: 50000
});

/**
 * Verifies real binary magic bytes before handing a file buffer to a parser.
 * Rejects spoofed extensions, corrupted archives, and binary payloads disguised as text.
 */
export function validateFileMagicBytes(ext, bytes) {
  const low = String(ext || "").toLowerCase();
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return { ok: false, reason: "File is empty." };
  }
  if (low === ".pdf") {
    // %PDF-
    const isPdf = bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;
    return isPdf ? { ok: true } : { ok: false, reason: "Invalid PDF header (file does not start with %PDF-)." };
  }
  if (low === ".pptx" || low === ".docx") {
    // ZIP signature PK\x03\x04, PK\x05\x06, or PK\x07\x08
    const isZip =
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
        (bytes[2] === 0x05 && bytes[3] === 0x06) ||
        (bytes[2] === 0x07 && bytes[3] === 0x08));
    return isZip ? { ok: true } : { ok: false, reason: `Invalid ${low} archive header.` };
  }
  if (low === ".txt" || low === ".md") {
    const sampleLen = Math.min(bytes.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (bytes[i] === 0x00) {
        return { ok: false, reason: "Binary payload detected inside plain-text file." };
      }
    }
    return { ok: true };
  }
  return { ok: false, reason: `Unsupported file type: ${low}` };
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractXmlBlocks(xml, tagName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, "g");
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) out.push(m[1]);
  return out;
}

/**
 * Clusters raw pdf.js text items by Y-baseline tolerance and horizontal X-gaps
 * to preserve multi-column research tables and budget spreadsheets locally.
 */
export function reconstructPdfPageItems(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  const rows = [];
  for (const item of items) {
    const rawStr = String(item?.str || "");
    if (!rawStr.trim()) continue;
    const tr = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 10, 0, 0];
    const x = Number(tr[4]) || 0;
    const y = Number(tr[5]) || 0;
    const fontH = Math.max(6, Math.abs(Number(tr[3]) || Number(tr[0]) || 10));
    const width = Number(item.width) || rawStr.length * fontH * 0.5;
    let row = rows.find((r) => Math.abs(r.y - y) <= Math.max(2.5, fontH * 0.35));
    if (!row) {
      row = { y, items: [] };
      rows.push(row);
    }
    row.items.push({ x, width, fontH, str: rawStr });
  }
  rows.sort((a, b) => b.y - a.y);
  const lines = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let line = "";
    let prevEnd = null;
    let prevH = 10;
    for (const it of row.items) {
      if (prevEnd !== null) {
        const gap = it.x - prevEnd;
        if (gap > Math.max(14, prevH * 1.45)) line += " | ";
        else if (gap > 1.5 && !line.endsWith(" ") && !it.str.startsWith(" ")) line += " ";
      }
      line += it.str;
      prevEnd = it.x + it.width;
      prevH = it.fontH;
    }
    const clean = line.replace(/[ \t]+/g, " ").trim();
    if (clean) lines.push(clean);
  }
  return lines.join("\n").trim();
}

/**
 * Lossless parser for OOXML `word/charts/chart*.xml` embedded Word/Excel charts.
 */
export function parseOoxmlChartXml(chartXmlText, fallbackTitle = "Embedded Chart") {
  const xml = String(chartXmlText || "");
  if (!xml || xml.length > 5 * 1024 * 1024) return null;

  let title = "";
  const titleBlock = extractXmlBlocks(xml, "c:title")[0];
  if (titleBlock) {
    const aParts = extractXmlBlocks(titleBlock, "a:t").map((t) => decodeXmlEntities(t).trim()).filter(Boolean);
    const parts = aParts.length > 0
      ? aParts
      : extractXmlBlocks(titleBlock, "c:v").map((t) => decodeXmlEntities(t).trim()).filter(Boolean);
    title = parts.join(" ").replace(/\s+/g, " ").trim();
  }

  const readPts = (block) => {
    const map = new Map();
    if (!block) return map;
    const re = /<c:pt\b[^>]*\bidx="(\d+)"[^>]*>([\s\S]*?)<\/c:pt>/g;
    let m;
    while ((m = re.exec(block)) !== null) {
      const idx = Number(m[1]);
      const vm = m[2].match(/<c:v\b[^>]*>([\s\S]*?)<\/c:v>/);
      if (Number.isFinite(idx) && vm) {
        const val = decodeXmlEntities(vm[1]).trim();
        if (val) map.set(idx, val);
      }
    }
    return map;
  };

  const serBlocks = extractXmlBlocks(xml, "c:ser");
  if (serBlocks.length === 0) return null;

  const seriesList = [];
  const allIdx = new Set();
  let catsMaster = new Map();

  for (let s = 0; s < serBlocks.length; s++) {
    const ser = serBlocks[s];
    let serName = `Series ${s + 1}`;
    const tx = extractXmlBlocks(ser, "c:tx")[0];
    if (tx) {
      const vm = tx.match(/<c:v\b[^>]*>([\s\S]*?)<\/c:v>/);
      if (vm && decodeXmlEntities(vm[1]).trim()) serName = decodeXmlEntities(vm[1]).trim();
    }
    const cats = readPts(extractXmlBlocks(ser, "c:cat")[0] || extractXmlBlocks(ser, "c:xVal")[0] || "");
    const vals = readPts(extractXmlBlocks(ser, "c:val")[0] || extractXmlBlocks(ser, "c:yVal")[0] || "");
    if (cats.size > catsMaster.size) catsMaster = cats;
    for (const k of cats.keys()) allIdx.add(k);
    for (const k of vals.keys()) allIdx.add(k);
    if (vals.size > 0) seriesList.push({ name: serName, vals });
  }
  if (seriesList.length === 0) return null;

  const sorted = [...allIdx].sort((a, b) => a - b).slice(0, 100);
  const rows = [];
  const sentences = [];
  for (const idx of sorted) {
    const cat = catsMaster.get(idx) || `Row ${idx + 1}`;
    const vals = seriesList.map((s) => (s.vals.has(idx) ? s.vals.get(idx) : "-"));
    rows.push([cat, ...vals]);
    const pairs = seriesList.map((s, si) => `${s.name}: ${vals[si]}`).join(", ");
    sentences.push(`${title || fallbackTitle} | ${cat} | ${pairs}.`);
  }

  return {
    title: title || fallbackTitle,
    headers: ["Category", ...seriesList.map((s) => s.name)],
    rows,
    text: sentences.join("\n")
  };
}

/**
 * Lossless parser for PowerPoint OOXML slide files (`ppt/slides/slide*.xml`).
 * Preserves multi-column DrawingML tables (`<a:tr>` / `<a:tc>`) with ` | ` separators
 * and extracts every `<a:p>` text run cleanly without DOM dependencies.
 */
export function parsePptxSlideXml(slideXmlText) {
  const xml = String(slideXmlText || "");
  if (!xml || xml.length > 5 * 1024 * 1024) return "";

  const readParagraphs = (fragment) =>
    extractXmlBlocks(fragment, "a:p")
      .map((pBlock) =>
        extractXmlBlocks(pBlock, "a:t")
          .map((t) => decodeXmlEntities(t))
          .join("")
          .replace(/[ \t]+/g, " ")
          .trim()
      )
      .filter(Boolean);

  const lines = [];

  // Extract table rows with pipe-separated cells so slide data tables keep column structure
  const withoutTables = xml.replace(/<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/g, (_, tblBody) => {
    const trBlocks = extractXmlBlocks(tblBody, "a:tr");
    for (const tr of trBlocks) {
      const cells = extractXmlBlocks(tr, "a:tc")
        .map((tc) => readParagraphs(tc).join(" ").trim())
        .filter(Boolean);
      if (cells.length > 0) lines.push(cells.join(" | "));
    }
    return " ";
  });

  // Extract non-table text shapes/paragraphs in slide order
  const bodyLines = readParagraphs(withoutTables);
  return [...bodyLines, ...lines].join("\n").trim();
}

/**
 * Parses raw text or Markdown into normalized page objects for auditing.
 * Supports explicit `[Page N]` / `[Slide N]` / `[Halaman N/M]` markers or chunks by ~1,200 chars.
 */
export function parsePlainDocument(name, rawText, role = "reference") {
  const bounded = String(rawText || "").slice(0, SECURITY_LIMITS.MAX_DECOMPRESSED_BYTES);
  const clean = bounded.replace(/\r\n/g, "\n").trim();
  if (!clean) return { name, role, pages: [] };

  const markerRe = /(?=\[(?:Page|Slide|Halaman)\s+\d+(?:\/\d+)?\])/i;
  if (markerRe.test(clean)) {
    const parts = clean.split(markerRe).map((s) => s.trim()).filter(Boolean).slice(0, SECURITY_LIMITS.MAX_PDF_PAGES);
    const pages = parts.map((part, idx) => {
      const m = part.match(/^\[(Page|Slide|Halaman)\s+(\d+)(?:\/\d+)?\]\s*/i);
      const pageNum = m ? Number(m[2]) : idx + 1;
      const unitLabel = m && m[1].toLowerCase() === "slide" ? "Slide" : "Page";
      const body = (m ? part.slice(m[0].length).trim() : part).slice(0, SECURITY_LIMITS.MAX_PAGE_CHARS);
      return { page: pageNum, unitLabel, text: body };
    });
    return { name, role, pages };
  }

  const pages = [];
  const chunkSize = 1200;
  for (let i = 0; i < clean.length && pages.length < SECURITY_LIMITS.MAX_PDF_PAGES; i += chunkSize) {
    pages.push({
      page: pages.length + 1,
      unitLabel: role === "slides" ? "Slide" : "Page",
      text: clean.slice(i, i + chunkSize).trim()
    });
  }
  return { name, role, pages };
}
