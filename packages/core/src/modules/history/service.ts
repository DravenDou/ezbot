import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../../shared/db.ts";
import { DomainError } from "../../shared/errors.ts";
import { toNullableNumber } from "../../shared/numbers.ts";
import { normalize } from "../../shared/text.ts";
import type { SetupModule } from "../setup/index.ts";
import { messages } from "./schema.ts";

type Deps = { db: Db; setup: SetupModule };

export const HISTORY_SOURCES = ["chat", "sale", "purchase", "expense", "income", "note", "document", "draw"] as const;
export type HistorySource = (typeof HISTORY_SOURCES)[number];

export type HistoryHit = {
  source: HistorySource;
  /** Fecha local del negocio (YYYY-MM-DD). */
  date: string;
  /** Hora local (HH:MM) de los mensajes del chat. */
  time: string | null;
  /** Quién escribió el mensaje del chat. */
  who: "owner" | "bot" | null;
  /** Número de la venta, compra, movimiento, pendiente o documento. */
  ref: number | null;
  text: string;
  amount: number | null;
  /** Para un mensaje del dueño, lo que contestó el bot; para uno del bot, lo que le habían preguntado. */
  context: string | null;
};

export type HistorySearch = {
  query: string;
  /** Palabras que se buscaron (sin acentos, en minúsculas). */
  terms: string[];
  /** true si no hubo coincidencias exactas y se buscó tolerando errores de tipeo. */
  fuzzy: boolean;
  hits: HistoryHit[];
};

/** Idioma de búsqueda de Postgres según el idioma del negocio (raíces: "compré" encuentra "compra"). */
const SEARCH_CONFIG: Record<string, string> = { es: "spanish", en: "english" };

/** Minúsculas y sin acentos: lo mismo que `normalize` en JS. Literal fijo para que use el índice de trigramas. */
const fold = (e: SQL) => sql`translate(lower(${e}), 'áéíóúüñàèìòùç', 'aeiouunaeiouc')`;

const SNIPPET = 220;

/** Palabras de la búsqueda: sin acentos, sin signos, de 2 letras o más, como mucho 8. */
export function searchTerms(query: string): string[] {
  const words = normalize(query)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
  return [...new Set(words)].slice(0, 8);
}

/** Un trozo del texto alrededor de la primera palabra encontrada, para no mandar mensajes enteros al modelo. */
export function snippet(text: string, words: string[], max = SNIPPET): string {
  const clean = text
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  // Un carácter "plegado" por cada carácter del original, para que las posiciones coincidan.
  const folded = chars.map((c) => (c.length > 1 ? " " : ((c.normalize("NFD")[0] ?? c).toLowerCase()[0] ?? c))).join("");
  let at = -1;
  for (const word of words) {
    const i = folded.indexOf(word.slice(0, Math.max(3, Math.min(word.length, 5))));
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const start = at < 0 ? 0 : Math.max(0, Math.min(at - 60, chars.length - max));
  const end = start + max;
  return `${start > 0 ? "…" : ""}${chars.slice(start, end).join("").trim()}${end < chars.length ? "…" : ""}`;
}

export function createHistoryModule({ db, setup }: Deps) {
  async function searchConfig(): Promise<{ config: SQL; timezone: string }> {
    const business = await setup.getBusiness();
    const name = (business && SEARCH_CONFIG[business.locale]) ?? "simple";
    return { config: sql.raw(`'${name}'::regconfig`), timezone: business?.timezone ?? "UTC" };
  }

  /** Guarda un mensaje del chat. Devuelve false si estaba vacío o ya se había guardado. */
  async function recordMessage(input: { chatId: string; ref: string; role: "owner" | "bot"; text: string; at?: Date }): Promise<boolean> {
    const text = input.text.trim().slice(0, 8000);
    if (!text) return false;
    const { config } = await searchConfig();
    const rows = await db
      .insert(messages)
      .values({
        chatId: input.chatId,
        ref: input.ref,
        role: input.role,
        text,
        search: sql`to_tsvector(${config}, ${fold(sql`${text}`)})`,
        ...(input.at ? { createdAt: input.at } : {}),
      })
      .onConflictDoNothing()
      .returning({ id: messages.id });
    return rows.length > 0;
  }

  /**
   * Busca en el chat y en los registros del negocio (ventas, compras, gastos e ingresos, pendientes,
   * documentos y retiros) y devuelve solo las mejores coincidencias, recortadas. Todo pasa en Postgres:
   * al modelo le llegan unas pocas filas cortas, no la conversación entera.
   */
  async function search(input: {
    query: string;
    from?: string;
    to?: string;
    sources?: HistorySource[];
    limit?: number;
    /** El mensaje que se está respondiendo (el último del dueño en este chat, de hace minutos) no cuenta como historial. */
    exclude?: { chatId: string };
  }): Promise<HistorySearch> {
    const words = searchTerms(input.query);
    if (words.length === 0) throw new DomainError("VALIDATION", "Give at least one keyword to search for.");
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 8), 1), 20);
    const { config, timezone } = await searchConfig();

    let rows = await runSearch({ words, config, timezone, limit, fuzzy: false, input });
    let fuzzy = false;
    if (rows.length === 0) {
      // Sin coincidencias exactas: se prueba tolerando errores de tipeo (trigramas).
      rows = await runSearch({ words, config, timezone, limit, fuzzy: true, input });
      fuzzy = true;
    }
    const context = await neighbours(rows.filter((r) => r.source === "chat").map((r) => ({ id: Number(r.mid), who: r.who as "owner" | "bot" })));

    const hits = rows.map(
      (r): HistoryHit => ({
        source: r.source as HistorySource,
        date: r.day,
        time: r.source === "chat" ? r.clock : null,
        who: r.source === "chat" ? (r.who as "owner" | "bot") : null,
        ref: r.ref,
        text: snippet(r.body, words),
        amount: toNullableNumber(r.amount),
        context: r.source === "chat" ? snippetOrNull(context.get(Number(r.mid)), words) : null,
      }),
    );
    return { query: input.query, terms: words, fuzzy, hits };
  }

  type SearchRow = {
    source: string;
    mid: string | null;
    ref: number | null;
    day: string;
    clock: string | null;
    who: string | null;
    body: string;
    amount: string | null;
    score: number;
  };

  async function runSearch(args: {
    words: string[];
    config: SQL;
    timezone: string;
    limit: number;
    fuzzy: boolean;
    input: { from?: string; to?: string; sources?: HistorySource[]; exclude?: { chatId: string } };
  }): Promise<SearchRow[]> {
    const { words, config, timezone, limit, fuzzy, input } = args;
    // Palabras exactas (después de llevarlas a su raíz: "compré" = "compra"). Sin prefijos: "mart:*"
    // encontraría "martillo" al buscar "martes". Los errores de tipeo los cubre la segunda pasada.
    const anyQuery = words.join(" | ");
    const plain = words.join(" ");
    const wanted = new Set<HistorySource>(input.sources?.length ? input.sources : HISTORY_SOURCES);

    const localDay = (at: SQL) => sql`(${at} at time zone ${timezone})::date`;
    const inRange = (day: SQL) =>
      sql.join(
        [sql`true`, input.from ? sql`${day} >= ${input.from}::date` : undefined, input.to ? sql`${day} <= ${input.to}::date` : undefined].filter(
          (part): part is SQL => part !== undefined,
        ),
        sql` and `,
      );
    const matches = (vector: SQL, folded: SQL) =>
      fuzzy ? sql`(${vector} @@ q.any_q or ${plain} <% ${folded})` : sql`${vector} @@ q.any_q`;
    // Primero cuántas de las palabras tiene (lo que tiene todas va arriba), después qué tan bien
    // coinciden, y la fecha solo desempata.
    const score = (vector: SQL, folded: SQL, day: SQL) =>
      sql`2.0 * (select count(*) from unnest(q.terms) t where ${vector} @@ t) / greatest(cardinality(q.terms), 1)
        + ts_rank(${vector}, q.any_q, 1)
        ${fuzzy ? sql`+ 2.0 * word_similarity(${plain}, ${folded})` : sql``}
        + 0.05 / (1 + abs(current_date - ${day}) / 30.0)`;

    const branches: SQL[] = [];

    if (wanted.has("chat")) {
      const day = localDay(sql`m.created_at`);
      const folded = fold(sql`m.text`);
      const exclude = input.exclude
        ? sql`and m.id <> coalesce((
            select x.id from history.messages x
            where x.chat_id = ${input.exclude.chatId} and x.role = 'owner' and x.created_at > now() - interval '10 minutes'
            order by x.id desc limit 1), 0)`
        : sql``;
      branches.push(sql`
        select 'chat' as source, m.id::text as mid, null::int as ref, ${day}::text as day,
          to_char(m.created_at at time zone ${timezone}, 'HH24:MI') as clock, m.role as who, m.text as body,
          null::numeric as amount, ${score(sql`m.search`, folded, day)} as score
        from history.messages m, q
        where ${matches(sql`m.search`, folded)} and ${inRange(day)} ${exclude}`);
    }

    // Registros del negocio: el texto se arma al vuelo (son pocas filas comparadas con el chat).
    const records: SQL[] = [];
    const label = (name: SQL, variant: SQL) => sql`case when ${variant} in ('Única', 'Default', '') then ${name} else ${name} || ' ' || ${variant} end`;
    /** La misma coincidencia, para usarla dentro de una subconsulta (sin `q` en el FROM). */
    const matchesInside = (text: SQL) => {
      const vector = sql`to_tsvector(${config}, ${fold(text)})`;
      return fuzzy
        ? sql`(${vector} @@ (select any_q from q) or ${plain} <% ${fold(text)})`
        : sql`${vector} @@ (select any_q from q)`;
    };
    if (wanted.has("sale")) {
      // Las ventas son miles: primero los productos que coinciden (pocos nombres distintos), después
      // solo sus ventas, y como mucho las 200 más recientes (de cientos iguales, las últimas bastan).
      const saleDay = localDay(sql`s.created_at`);
      records.push(sql`
        select 'sale' as source, s.number as ref, ${saleDay} as day, s.total as amount,
          concat_ws(' · ', string_agg(trim_scale(l.quantity)::text || '× ' || ${label(sql`l.product_name`, sql`l.variant_label`)}, ', ' order by l.position), s.note) as body
        from (
          select s.* from sales.sales s
          where s.status = 'completed' and ${inRange(saleDay)}
            and (
              s.id in (
                select l.sale_id from sales.sale_lines l
                join (
                  select n.product_name, n.variant_label
                  -- "offset 0": que Postgres agrupe los nombres antes de buscar en ellos (si no, busca línea por línea).
                  from (select distinct product_name, variant_label from sales.sale_lines offset 0) n
                  where ${matchesInside(sql`n.product_name || ' ' || n.variant_label`)}
                ) hit on hit.product_name = l.product_name and hit.variant_label = l.variant_label
              )
              or (s.note is not null and ${matchesInside(sql`s.note`)})
            )
          order by s.created_at desc
          limit 200
        ) s
        join sales.sale_lines l on l.sale_id = s.id
        group by s.id, s.number, s.created_at, s.total, s.note`);
    }
    if (wanted.has("purchase")) {
      records.push(sql`
        select 'purchase', p.number, p.occurred_on, p.total,
          concat_ws(' · ', p.supplier, string_agg(trim_scale(l.quantity)::text || '× ' || ${label(sql`l.product_name`, sql`l.variant_label`)}, ', ' order by l.position), p.invoice_number)
        from inventory.purchases p left join inventory.purchase_lines l on l.purchase_id = p.id
        where p.status = 'active'
        group by p.id`);
    }
    if (wanted.has("expense") || wanted.has("income")) {
      const kinds = [wanted.has("expense") ? "expense" : null, wanted.has("income") ? "income" : null].filter(Boolean) as string[];
      // Las ventas y compras ya aparecen por su lado: aquí solo lo que se anotó a mano o se repite cada mes.
      records.push(sql`
        select t.kind, t.number, t.occurred_on, t.amount, concat_ws(' · ', c.name, t.description, t.payment_method)
        from finance.transactions t left join setup.categories c on c.id = t.category_id
        where t.status = 'active' and t.source in ('manual', 'recurring')
          and t.kind in (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})`);
    }
    if (wanted.has("note")) {
      records.push(sql`
        select 'note', n.number, coalesce(n.due_on, ${localDay(sql`n.created_at`)}), null::numeric, n.text
        from assistant.notes n`);
    }
    if (wanted.has("document")) {
      records.push(sql`
        select 'document', d.number, coalesce(d.document_date, ${localDay(sql`d.created_at`)}), d.amount,
          concat_ws(' · ', d.title, d.kind, d.description, d.caption, d.file_name,
            nullif(array_to_string(array(select jsonb_array_elements_text(d.tags)), ', '), ''))
        from assistant.documents d
        where d.deleted_at is null`);
    }
    if (wanted.has("draw")) {
      records.push(sql`
        select 'draw', w.number, w.occurred_on, w.amount, concat_ws(' · ', w.description, g.name, w.payment_method)
        from finance.owner_draws w left join finance.savings_goals g on g.id = w.goal_id
        where w.status = 'active'`);
    }
    if (records.length > 0) {
      const day = sql`r.day`;
      const folded = fold(sql`r.body`);
      branches.push(sql`
        select r.source as source, null::text as mid, r.ref as ref, r.day::text as day, null::text as clock, null::text as who,
          r.body as body, r.amount as amount, ${score(sql`v.vector`, folded, day)} as score
        from (${sql.join(records, sql` union all `)}) as r(source, ref, day, amount, body)
          cross join lateral (select to_tsvector(${config}, ${folded}) as vector) v, q
        where r.body is not null and ${inRange(day)} and ${matches(sql`v.vector`, folded)}`);
    }
    if (branches.length === 0) return [];

    const query = sql`
      with q as (
        select to_tsquery(${config}, ${anyQuery}) as any_q,
          -- Una consulta por palabra, sin las vacías ("de", "el"): para contar cuántas tiene cada resultado.
          array(select t from unnest(${`{${words.join(",")}}`}::text[]) w, to_tsquery(${config}, w) t where numnode(t) > 0) as terms
      )
      select * from (${sql.join(branches, sql` union all `)}) as hits
      order by score desc, day desc
      limit ${limit}`;
    if (!fuzzy) return (await db.execute<SearchRow>(query)).rows;
    // Umbral de parecido para "<%": 0.5 deja pasar un error de tipeo por palabra sin traer ruido.
    return db.transaction(async (tx) => {
      await tx.execute(sql`set local pg_trgm.word_similarity_threshold = 0.5`);
      return (await tx.execute<SearchRow>(query)).rows;
    });
  }

  /** El mensaje de al lado en la misma sesión: la respuesta del bot o la pregunta del dueño. */
  async function neighbours(hits: { id: number; who: "owner" | "bot" }[]): Promise<Map<number, string>> {
    const found = new Map<number, string>();
    if (hits.length === 0) return found;
    const after = hits.filter((h) => h.who === "owner").map((h) => h.id);
    const before = hits.filter((h) => h.who === "bot").map((h) => h.id);
    const rows = await db.execute<{ id: string; text: string }>(sql`
      select m.id::text, n.text
      from history.messages m
      cross join lateral (
        select x.text from history.messages x
        where x.chat_id = m.chat_id and x.role <> m.role
          and (case when m.role = 'owner' then x.id > m.id else x.id < m.id end)
        order by case when m.role = 'owner' then x.id end asc, case when m.role = 'bot' then x.id end desc
        limit 1
      ) n
      where m.id = any(${`{${[...after, ...before].join(",")}}`}::bigint[])`);
    for (const row of rows.rows) found.set(Number(row.id), row.text);
    return found;
  }

  function snippetOrNull(text: string | undefined, words: string[]): string | null {
    return text ? snippet(text, words, 160) : null;
  }

  /** Borra del historial los mensajes que tienen TODAS las palabras ("olvida lo que hablamos de X"). */
  async function forgetMessages(query: string): Promise<{ deleted: number }> {
    const words = searchTerms(query);
    if (words.length === 0) throw new DomainError("VALIDATION", "Give at least one keyword.");
    const { config } = await searchConfig();
    const rows = await db.execute(sql`
      delete from history.messages
      where search @@ to_tsquery(${config}, ${words.join(" & ")})
      returning id`);
    return { deleted: rows.rowCount ?? rows.rows.length };
  }

  /** Borra los mensajes más viejos que `days` días (se llama una vez al día). */
  async function purgeMessages(days: number): Promise<{ deleted: number }> {
    const rows = await db.execute(sql`delete from history.messages where created_at < now() - make_interval(days => ${Math.trunc(days)}) returning id`);
    return { deleted: rows.rowCount ?? rows.rows.length };
  }

  async function messageCount(): Promise<number> {
    const rows = await db.execute<{ n: string }>(sql`select count(*)::text as n from history.messages`);
    return Number(rows.rows[0]?.n ?? 0);
  }

  return { recordMessage, search, forgetMessages, purgeMessages, messageCount };
}

export type HistoryModule = ReturnType<typeof createHistoryModule>;
