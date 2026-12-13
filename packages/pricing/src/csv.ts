/**
 * Plain CSV (RFC 4180): commas, double-quoted cells with "" for a quote, CRLF or LF line ends.
 * Enough for the rate templates the broker fills in a spreadsheet; no other dialects.
 */

export interface CsvRecord {
  /** 1-based line number in the file, for error messages. */
  line: number;
  /** Cells by lower-case header name. */
  cells: Record<string, string>;
}

export interface CsvFile {
  headers: string[];
  records: CsvRecord[];
}

/** Splits text into rows of cells, keeping each row's starting line number. */
function splitRows(text: string): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endCell = () => {
    cells.push(cell);
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (cells.some((c) => c.trim() !== "")) rows.push({ line: rowLine, cells });
    cells = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else {
        if (char === "\n") line++;
        cell += char;
      }
    } else if (char === '"') quoted = true;
    else if (char === ",") endCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      endRow();
      line++;
      rowLine = line;
    } else cell += char;
  }
  endRow();
  return rows;
}

export function parseCsv(text: string): CsvFile {
  const [head, ...body] = splitRows(text.replace(/^\uFEFF/, ""));
  const headers = (head?.cells ?? []).map((h) => h.trim().toLowerCase());
  const records = body.map(({ line, cells }) => ({
    line,
    cells: Object.fromEntries(headers.map((header, i) => [header, (cells[i] ?? "").trim()])),
  }));
  return { headers, records };
}

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

export function toCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((row) => row.map(quote).join(",")).join("\n") + "\n";
}
