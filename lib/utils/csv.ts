/**
 * The CSV reader behind the campaign import page: what a spreadsheet's
 * "Download as CSV" produces. Quoted cells may hold commas, line breaks and
 * doubled quotes (""); line endings may be \n, \r\n or \r.
 *
 * Returns one record per data line, keyed by the header cells lowercased and
 * trimmed, with every value trimmed. Blank lines are skipped wherever they
 * are, so the header is the first line with text. A missing cell reads as "";
 * cells past the header's width are dropped.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const [header, ...lines] = splitCells(text).filter((cells) => !isBlankLine(cells));
  if (!header) return [];

  const columns = header.map((name) => name.trim().toLowerCase());
  return lines.map((cells) => Object.fromEntries(columns.map((column, i) => [column, (cells[i] ?? "").trim()])));
}

/** A line with nothing on it but spaces (a line of commas still counts as a row). */
const isBlankLine = (cells: string[]) => cells.length === 1 && cells[0].trim() === "";

/** The text as lines of raw cells, honouring quotes. */
function splitCells(text: string): string[][] {
  const lines: string[][] = [];
  let line: string[] = [];
  let cell = "";
  let quoted = false;

  const endCell = () => {
    line.push(cell);
    cell = "";
  };
  const endLine = () => {
    endCell();
    lines.push(line);
    line = [];
  };

  const source = text.replace(/\r\n?/g, "\n");
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') cell += source[++i]; // "" is one literal quote
      else quoted = false;
    } else if (char === '"') {
      quoted = true; // a quote opens anywhere in a cell, as spreadsheets accept
    } else if (char === ",") {
      endCell();
    } else if (char === "\n") {
      endLine();
    } else {
      cell += char;
    }
  }
  // The last line, when the text doesn't end with a line break.
  if (cell !== "" || line.length > 0) endLine();

  return lines;
}
