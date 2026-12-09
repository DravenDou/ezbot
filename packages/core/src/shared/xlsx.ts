import { crc32, deflateRawSync } from "node:zlib";

/**
 * Escritor mínimo de archivos .xlsx (Office Open XML), sin dependencias: hojas con encabezado fijo y filtro,
 * anchos de columna, montos y fechas con formato, y una fila de totales con fórmulas SUM (y su valor ya calculado,
 * para los visores que no calculan, como la vista previa del teléfono).
 */

export type XlsxCell = string | number | null;

export type XlsxColumn = {
  header: string;
  type?: "text" | "money" | "number" | "date";
  width?: number;
};

export type XlsxSheet = {
  name: string;
  columns: XlsxColumn[];
  rows: XlsxCell[][];
  /** Fila final en negrita: la etiqueta va en la primera columna y se suman las columnas indicadas. */
  totals?: { label: string; columns: number[] };
};

export type XlsxOptions = {
  /** Símbolo que acompaña a los montos ("Bs", "$"). */
  currency?: string;
  /** Formato de fecha de Excel: "dd/mm/yyyy" o "mm/dd/yyyy". */
  dateFormat?: string;
};

const S = { text: 0, header: 1, money: 2, number: 3, date: 4, totalLabel: 5, totalMoney: 6, totalNumber: 7 } as const;

function escapeXml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Días desde el 30/12/1899, como guarda Excel las fechas. */
function excelDate(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  return (Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

/** Nombre de hoja válido: hasta 31 caracteres, sin []:*?/\ y sin repetir. */
function sheetNames(sheets: XlsxSheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    let name = s.name.replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Sheet${i + 1}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${name.slice(0, 28)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

function cell(ref: string, value: XlsxCell, style: number): string {
  if (value === null || value === undefined || value === "") return style ? `<c r="${ref}" s="${style}"/>` : "";
  if (typeof value === "number") return Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : "";
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function sheetXml(sheet: XlsxSheet): string {
  const cols = sheet.columns;
  const styleOf = (type: XlsxColumn["type"]) => (type === "money" ? S.money : type === "number" ? S.number : type === "date" ? S.date : S.text);
  const widths = cols.map((c, i) => {
    if (c.width) return c.width;
    const longest = Math.max(c.header.length, ...sheet.rows.slice(0, 500).map((r) => String(r[i] ?? "").length));
    return Math.min(50, Math.max(8, longest + 2 + (c.type === "money" ? 4 : 0)));
  });
  const rows: string[] = [];
  rows.push(`<row r="1">${cols.map((c, i) => cell(`${columnName(i)}1`, c.header, S.header)).join("")}</row>`);
  sheet.rows.forEach((row, r) => {
    const n = r + 2;
    const cells = cols.map((c, i) => {
      const raw = row[i] ?? null;
      const value = c.type === "date" && typeof raw === "string" ? (excelDate(raw) ?? raw) : raw;
      return cell(`${columnName(i)}${n}`, value, styleOf(c.type));
    });
    rows.push(`<row r="${n}">${cells.join("")}</row>`);
  });
  const last = sheet.rows.length + 1;
  if (sheet.totals && sheet.rows.length > 0) {
    const n = last + 1;
    const cells = cols.map((c, i) => {
      const ref = `${columnName(i)}${n}`;
      if (i === 0) return cell(ref, sheet.totals!.label, S.totalLabel);
      if (!sheet.totals!.columns.includes(i)) return "";
      const sum = sheet.rows.reduce((a, row) => a + (typeof row[i] === "number" ? (row[i] as number) : 0), 0);
      const style = c.type === "money" ? S.totalMoney : S.totalNumber;
      return `<c r="${ref}" s="${style}"><f>SUM(${columnName(i)}2:${columnName(i)}${last})</f><v>${Math.round(sum * 1000) / 1000}</v></c>`;
    });
    rows.push(`<row r="${n}">${cells.join("")}</row>`);
  }
  const range = `A1:${columnName(cols.length - 1)}${last}`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${rows.join("")}</sheetData>` +
    (sheet.rows.length > 0 ? `<autoFilter ref="${range}"/>` : "") +
    `</worksheet>`
  );
}

function stylesXml(options: XlsxOptions): string {
  const currency = options.currency ? `"${options.currency.replace(/"/g, "")} "` : "";
  const moneyFormat = escapeXml(`${currency}#,##0.00`);
  const dateFormat = escapeXml(options.dateFormat ?? "dd/mm/yyyy");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="2"><numFmt numFmtId="164" formatCode="${moneyFormat}"/><numFmt numFmtId="165" formatCode="${dateFormat}"/></numFmts>` +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFEDEDEA"/><bgColor indexed="64"/></patternFill></fill></fills>` +
    `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border><left/><right/><top/><bottom style="thin"><color rgb="FFB5B5B0"/></bottom><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="8">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
    `<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
    `</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
}

/** Archivo zip con los archivos comprimidos (deflate), como lo espera Excel. */
function zip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // Fecha fija (1/1/1980): el archivo no depende de la hora en que se generó.
  const DOS_DATE = (0 << 9) | (1 << 5) | 1;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = deflateRawSync(file.data);
    const crc = crc32(file.data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** Libro de Excel con una hoja por cada elemento de `sheets`. */
export function buildXlsx(sheets: XlsxSheet[], options: XlsxOptions = {}): Buffer {
  if (sheets.length === 0) throw new Error("A workbook needs at least one sheet.");
  const names = sheetNames(sheets);
  const xml = (text: string) => Buffer.from(text, "utf8");
  const header = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
  const filters = sheets
    .map((s, i) =>
      s.rows.length > 0
        ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${escapeXml(names[i]!.replace(/'/g, "''"))}'!$A$1:$${columnName(s.columns.length - 1)}$${s.rows.length + 1}</definedName>`
        : "",
    )
    .join("");
  const files = [
    {
      name: "[Content_Types].xml",
      data: xml(
        header +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
          sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
          `</Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      data: xml(
        header +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`,
      ),
    },
    {
      name: "xl/workbook.xml",
      data: xml(
        header +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets>${names.map((n, i) => `<sheet name="${escapeXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>` +
          (filters ? `<definedNames>${filters}</definedNames>` : "") +
          `</workbook>`,
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: xml(
        header +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
          `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
          `</Relationships>`,
      ),
    },
    { name: "xl/styles.xml", data: xml(stylesXml(options)) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml(sheetXml(s)) })),
  ];
  return zip(files);
}
