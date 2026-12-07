// Reads a C6 test set (eval/README.md). URLs are refanged in memory only and never written back,
// printed or put in an error message (doc 09): errors name the row number, never the URL.

export const COLUMNS = ["id", "url_defanged", "label", "source", "collected_on", "brand", "slice"];

export type Label = "phish" | "benign";
export type Slice = "general" | "canada" | "hard_benign";

export interface TestRow {
  id: string;
  /** The live URL, refanged in memory. Never print or save it. */
  url: string;
  label: Label;
  slice: Slice;
  brand: string;
}

const LABELS = new Set<string>(["phish", "benign"]);
const SLICES = new Set<string>(["general", "canada", "hard_benign"]);

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** hxxps://login[.]example[.]com/x -> https://login.example.com/x, or null if not defanged. */
export function refang(defanged: string): string | null {
  const m = /^hxxp(s?):\/\//i.exec(defanged);
  if (!m) return null;
  return `http${m[1]!.toLowerCase()}://${defanged.slice(m[0].length).replaceAll("[.]", ".")}`;
}

/** Parses a whole test set file. Throws on the first bad row, naming its row number only. */
export function parseTestSet(text: string): TestRow[] {
  const [header, ...body] = parseCsv(text.replace(/^\uFEFF/, ""));
  if (!header || header.join(",") !== COLUMNS.join(",")) {
    throw new Error(`Test set header must be exactly: ${COLUMNS.join(",")}`);
  }
  return body.map((cells, i) => {
    const line = i + 2; // 1-based, after the header
    if (cells.length !== COLUMNS.length) {
      throw new Error(`Row ${line}: expected ${COLUMNS.length} columns, got ${cells.length}`);
    }
    const [id, urlDefanged, label, , , brand, slice] = cells as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const url = refang(urlDefanged);
    if (!url) throw new Error(`Row ${line}: url_defanged must start with hxxp:// or hxxps://`);
    if (!LABELS.has(label)) throw new Error(`Row ${line}: label must be phish or benign`);
    if (!SLICES.has(slice))
      throw new Error(`Row ${line}: slice must be general, canada or hard_benign`);
    return { id, url, label: label as Label, slice: slice as Slice, brand };
  });
}
