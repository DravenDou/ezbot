import { DomainError } from "./errors.ts";
import { addDays, localClock, weekdayOf, zonedInstant } from "./time.ts";

/**
 * Cron de 5 campos (minuto hora día mes día-de-semana) con números, `*`, `,`, `-` y `/`, las mismas reglas que
 * acepta eve para sus tareas programadas: sin nombres (MON, JAN) y sin fijar a la vez día del mes y día de semana.
 */
export interface Cron {
  minutes: number[];
  hours: number[];
  days: Set<number> | null;
  months: Set<number>;
  weekdays: Set<number> | null;
}

const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
] as const;

function invalid(message: string): never {
  throw new DomainError("VALIDATION", message);
}

function parseField(text: string, field: (typeof FIELDS)[number]): number[] | null {
  if (text === "*") return null;
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) invalid(`Cron ${field.name} "${part}" is not valid: use numbers, *, ranges like 1-5, lists like 1,15 and steps like */2. No names (MON, JAN).`);
    const from = m[1] === "*" ? field.min : Number(m[2]);
    const to = m[1] === "*" ? field.max : m[3] !== undefined ? Number(m[3]) : m[4] !== undefined ? field.max : from;
    const step = m[4] !== undefined ? Number(m[4]) : 1;
    if (from < field.min || to > field.max || from > to) invalid(`Cron ${field.name} must be between ${field.min} and ${field.max}.`);
    if (step < 1) invalid(`Cron ${field.name} step must be 1 or more.`);
    for (let v = from; v <= to; v += step) values.add(v);
  }
  return [...values].sort((a, b) => a - b);
}

export function parseCron(expression: string): Cron {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) invalid('A cron expression has exactly five fields: "minute hour day-of-month month day-of-week".');
  const [minutes, hours, days, months, weekdays] = parts.map((p, i) => parseField(p, FIELDS[i]!));
  if (days && weekdays) invalid("A cron expression can't set both a day of the month and a day of the week: use * for one of them.");
  return {
    minutes: minutes ?? range(0, 59),
    hours: hours ?? range(0, 23),
    days: days ? new Set(days) : null,
    months: new Set(months ?? range(1, 12)),
    // 7 también es domingo.
    weekdays: weekdays ? new Set(weekdays.map((d) => d % 7)) : null,
  };
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** Próxima vez estrictamente después de `after` en la hora local de `timezone`. null si no ocurre en 5 años (31 de febrero). */
export function nextCronRun(expression: string, timezone: string, after: Date): Date | null {
  const cron = parseCron(expression);
  let date = localClock(after, timezone).date;
  for (let i = 0; i < 366 * 5; i++, date = addDays(date, 1)) {
    const [, month, day] = date.split("-").map(Number) as [number, number, number];
    if (!cron.months.has(month)) continue;
    if (cron.days && !cron.days.has(day)) continue;
    if (cron.weekdays && !cron.weekdays.has(weekdayOf(date))) continue;
    for (const hour of cron.hours) {
      for (const minute of cron.minutes) {
        const at = zonedInstant(date, `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, timezone);
        if (at.getTime() > after.getTime()) return at;
      }
    }
  }
  return null;
}

export type ScheduleExpression =
  | { type: "cron"; cron: string; timezone?: string; jitter?: number }
  | { type: "single"; at: string; timezone?: string };

const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::00)?$/;

/** Revisa que la expresión se pueda correr (cron válido, zona horaria conocida, fecha y hora válidas). */
export function validateScheduleExpression(expression: ScheduleExpression): void {
  const timezone = expression.timezone ?? "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    invalid(`Unknown timezone "${timezone}". Use an IANA name such as America/La_Paz.`);
  }
  if (expression.type === "cron") {
    if (nextCronRun(expression.cron, timezone, new Date()) === null) invalid("That cron expression never runs (check the day and month).");
    return;
  }
  const m = LOCAL_DATE_TIME.exec(expression.at);
  if (!m || Number.isNaN(Date.parse(`${m[1]}T${m[2]}:00Z`))) invalid('A one-time schedule needs a local date and time like "2026-12-24T18:00".');
}

/** Primera vez que corre después de `after`; una tarea de una sola vez devuelve su hora aunque ya haya pasado. */
export function nextScheduleRun(expression: ScheduleExpression, after: Date): Date | null {
  const timezone = expression.timezone ?? "UTC";
  if (expression.type === "cron") return nextCronRun(expression.cron, timezone, after);
  const m = LOCAL_DATE_TIME.exec(expression.at);
  return m ? zonedInstant(m[1]!, m[2]!, timezone) : null;
}

const WEEKDAYS = {
  es: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function joinList(items: string[], locale: "es" | "en"): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${locale === "es" ? "y" : "and"} ${items.at(-1)}`;
}

/**
 * Cuándo corre una tarea, en palabras: "cada viernes a las 18:00", "todos los días a las 08:00",
 * "el 24/12 a las 18:00", "en 30 minutos". Lo que no tiene una forma corta se muestra como el cron.
 */
export function describeSchedule(
  expression: ScheduleExpression | { type: "delay"; minutes: number },
  locale: "es" | "en",
): string {
  const es = locale === "es";
  if (expression.type === "delay") return es ? `en ${expression.minutes} minutos` : `in ${expression.minutes} minutes`;
  if (expression.type === "single") {
    const m = LOCAL_DATE_TIME.exec(expression.at);
    if (!m) return expression.at;
    const [, month, day] = m[1]!.split("-") as [string, string, string];
    return es ? `el ${day}/${month} a las ${m[2]}` : `on ${MONTHS_EN[Number(month) - 1]} ${Number(day)} at ${m[2]}`;
  }
  const raw = expression.cron.trim().split(/\s+/);
  const fallback = es ? `según el horario «${expression.cron}»` : `on the schedule "${expression.cron}"`;
  if (raw.length !== 5 || !/^\d+$/.test(raw[0]!) || !/^\d+$/.test(raw[1]!) || raw[3] !== "*") return fallback;
  let cron: Cron;
  try {
    cron = parseCron(expression.cron);
  } catch {
    return fallback;
  }
  const time = `${raw[1]!.padStart(2, "0")}:${raw[0]!.padStart(2, "0")}`;
  const at = es ? `a las ${time}` : `at ${time}`;
  if (!cron.days && !cron.weekdays) return es ? `todos los días ${at}` : `every day ${at}`;
  if (cron.days) {
    if (cron.days.size !== 1) return fallback;
    const day = [...cron.days][0];
    return es ? `el día ${day} de cada mes ${at}` : `on day ${day} of every month ${at}`;
  }
  const days = [...cron.weekdays!].sort((a, b) => a - b);
  const names = WEEKDAYS[locale];
  const key = days.join(",");
  if (key === "1,2,3,4,5") return es ? `de lunes a viernes ${at}` : `Monday to Friday ${at}`;
  if (key === "1,2,3,4,5,6") return es ? `de lunes a sábado ${at}` : `Monday to Saturday ${at}`;
  if (days.length === 7) return es ? `todos los días ${at}` : `every day ${at}`;
  if (days.length === 1) return es ? `cada ${names[days[0]!]} ${at}` : `every ${names[days[0]!]} ${at}`;
  return es ? `los ${joinList(days.map((d) => names[d]!), "es")} ${at}` : `on ${joinList(days.map((d) => names[d]!), "en")} ${at}`;
}
