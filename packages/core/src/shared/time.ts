/** Fechas locales del negocio: "YYYY-MM-DD" y horas "HH:MM" en su zona horaria. */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isDate(value: string): boolean {
  return DATE_RE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function isTime(value: string): boolean {
  return TIME_RE.test(value);
}

/** "9:5" o "9" -> "09:05" / "09:00". null si no es una hora válida. */
export function normalizeTime(value: string): string | null {
  const m = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(value.trim());
  if (!m) return null;
  const time = `${m[1]!.padStart(2, "0")}:${(m[2] ?? "0").padStart(2, "0")}`;
  return isTime(time) ? time : null;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = domingo ... 6 = sábado. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Fecha, hora y minuto locales de un instante. */
export function localClock(instant: Date, timezone: string): { date: string; time: string; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return { date, time: `${get("hour")}:${get("minute")}`, weekday: weekdayOf(date) };
}

/** Instante (UTC) de una fecha y hora locales en `timezone`. Resuelve el desfase dos veces por los cambios de horario. */
export function zonedInstant(date: string, time: string, timezone: string): Date {
  const [y, mo, d] = date.split("-").map(Number) as [number, number, number];
  const [h, mi] = time.split(":").map(Number) as [number, number];
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const local = localClock(new Date(guess), timezone);
    const [ly, lmo, ld] = local.date.split("-").map(Number) as [number, number, number];
    const [lh, lmi] = local.time.split(":").map(Number) as [number, number];
    guess += wanted - Date.UTC(ly, lmo - 1, ld, lh, lmi);
  }
  return new Date(guess);
}
