/**
 * Markdown del modelo → mensaje enriquecido de Telegram (sendRichMessage), y su versión en texto plano.
 * El modelo escribe pensando en un chat; Telegram lo lee como Markdown. Aquí se arreglan las diferencias.
 */

const BULLET = /^(\s*)[•·▪●◦]\s*/;
const TABLE = /^\s*\|/;
const QUOTE = /^\s*>\s*\S/;

/** Qué bloque abre cada línea. Las líneas de texto son cada una un párrafo. */
function kind(line: string): "list" | "quote" | "heading" | "table" | "fence" | "html" | "text" {
  if (/^\s*([-*+]\s|\d+[.)]\s)/.test(line)) return "list";
  if (/^\s*>/.test(line)) return "quote";
  if (/^\s*#{1,6}\s/.test(line)) return "heading";
  if (TABLE.test(line)) return "table";
  if (/^\s*```/.test(line)) return "fence";
  if (/^\s*<\/?[a-z]/i.test(line)) return "html";
  return "text";
}
/** Una celda con cifra: "Bs 116,00", "$12.50", "S/ 20", "2 bolsas", "-12%", "**Bs 181,00**". */
const NUMBER = /^[-+−]?(\p{Sc}|[A-Za-z]{1,3}[$/.]?)?\s?[-+−]?\d/u;

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());
}

function isDelimiter(row: string): boolean {
  const list = cells(row);
  return list.length > 0 && list.every((c) => /^:?-+:?$/.test(c));
}

/** null = celda vacía (no cuenta); true = cifra; false = texto. */
function numeric(cell: string): boolean | null {
  const c = cell.replace(/[*_~=]/g, "").trim();
  if (c === "" || c === "—" || c === "-") return null;
  return NUMBER.test(c);
}

/**
 * En las tablas sin alineación explícita, las columnas de cifras van a la derecha (así se comparan montos
 * de un vistazo) y las de texto a la izquierda. Si el modelo ya alineó alguna, se respeta.
 */
function alignTables(lines: string[]): string[] {
  const out = [...lines];
  let fence = false;
  for (let i = 0; i < out.length; i++) {
    if (/^\s*```/.test(out[i]!)) fence = !fence;
    if (fence || i === 0 || !TABLE.test(out[i - 1]!) || !isDelimiter(out[i]!)) continue;
    // La alineación sale del contenido aunque el modelo haya puesto otra (cifras a la derecha, texto a la
    // izquierda); solo se respeta una columna centrada a propósito.
    const given = cells(out[i]!);
    const width = given.length;
    const body: string[][] = [];
    for (let j = i + 1; j < out.length && TABLE.test(out[j]!); j++) body.push(cells(out[j]!));
    const align = Array.from({ length: width }, (_, col) => {
      // Una columna de cifras puede tener algún "sin precio": manda la mayoría.
      const values = body.map((row) => numeric(row[col] ?? "")).filter((v) => v !== null);
      const numbers = values.filter(Boolean).length;
      if (/^:-+:$/.test(given[col]?.trim() ?? "")) return ":-:";
      return numbers > 0 && numbers / values.length >= 0.6 ? "--:" : ":--";
    });
    out[i] = `|${align.join("|")}|`;
  }
  return out;
}

/**
 * Markdown listo para un mensaje enriquecido:
 * - en Markdown un salto simple une las líneas en un párrafo; cada línea del modelo debe verse en la suya;
 * - "•" pasa a ser una lista de verdad;
 * - cada bloque (lista, cita, tabla, título) va separado del anterior: así una línea de texto después de
 *   una tabla no se vuelve otra fila, ni un consejo después de una lista se pega al último punto;
 * - dos consejos seguidos en cita ("> 💡 …") no se juntan en una sola línea;
 * - el contenido de un desplegable (<details>) va en su propio bloque, como pide Telegram;
 * - `$` es fórmula en Telegram, así que se escapa.
 */
export function richMarkdown(text: string): string {
  // "<details>" y su "<summary>" van en la misma línea, como en el ejemplo de Telegram.
  const source = text.replace(/\r/g, "").trim().replace(/^(\s*<details[^>]*>)\s*\n\s*(?=<summary)/gim, "$1");
  const lines = alignTables(source.split("\n"));
  const out: string[] = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    if (/^\s*```/.test(line)) fence = !fence;
    else if (!fence) line = line.replace(BULLET, "$1- ").replace(/(?<!\\)\$/g, "\\$");
    out.push(line);
    const next = lines[i + 1];
    if (fence || next === undefined || !line.trim() || !next.trim()) continue;
    const following = next.replace(BULLET, "$1- ");
    if (QUOTE.test(line) && QUOTE.test(following)) {
      out.push(">");
      continue;
    }
    const here = kind(line);
    const there = kind(following);
    const separate = there === "text" || here !== there || /<\/summary>\s*$/i.test(line) || /^\s*<\/details>/i.test(following);
    if (separate) out.push("");
  }
  return out.join("\n");
}

/** Versión en texto plano para el respaldo (sin asteriscos, almohadillas ni etiquetas). */
export function plainText(text: string): string {
  return text
    .replace(/<summary>([\s\S]*?)<\/summary>/gi, "$1:")
    .replace(/<\/?(details|summary|footer)[^>]*>/gi, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[-*+]\s\[([ xX])\]\s/gm, (_, indent: string, mark: string) => `${indent}${mark.trim() ? "☑" : "☐"} `)
    .replace(/^>\s?/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/==(.+?)==/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\|?[ \t]*:?-{2,}.*(\n|$)/gm, "")
    .replace(/^\|(.+)\|[ \t]*$/gm, (_, row: string) =>
      row
        .split("|")
        .map((c) => c.trim())
        .filter(Boolean)
        .join(" · "),
    )
    .replace(/\\\$/g, "$")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
