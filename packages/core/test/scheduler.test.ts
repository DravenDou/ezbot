import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { describeSchedule, isDomainError, nextCronRun, nextScheduleRun, parseCron, validateScheduleExpression } from "../src/index.ts";
import { useCore } from "./helpers.ts";

const core = useCore();
const scope = { collection: "tasks", namespace: "owner" };
const at = (iso: string) => new Date(iso);

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return isDomainError(error) ? error.code : "OTHER";
  }
}

describe("cron expressions", () => {
  it("parses numbers, ranges, lists and steps", () => {
    const cron = parseCron("*/15 8-10 * * 1,3,5");
    expect(cron.minutes).toEqual([0, 15, 30, 45]);
    expect(cron.hours).toEqual([8, 9, 10]);
    expect([...cron.weekdays!]).toEqual([1, 3, 5]);
    expect(cron.days).toBeNull();
    expect([...parseCron("0 9 * * 7").weekdays!]).toEqual([0]);
  });

  it("rejects names, out-of-range values and day of month together with day of week", () => {
    expect(code(() => parseCron("0 9 * * MON"))).toBe("VALIDATION");
    expect(code(() => parseCron("0 24 * * *"))).toBe("VALIDATION");
    expect(code(() => parseCron("0 9 1 * 1"))).toBe("VALIDATION");
    expect(code(() => parseCron("0 9 * *"))).toBe("VALIDATION");
  });

  it("finds the next run in the business timezone", () => {
    // Viernes 18:00 en La Paz (UTC-4) = 22:00 UTC. El 2026-12-10 es jueves.
    expect(nextCronRun("0 18 * * 5", "America/La_Paz", at("2026-12-10T15:00:00Z"))?.toISOString()).toBe("2026-12-11T22:00:00.000Z");
    // Estrictamente después: a las 18:00 en punto toca la semana siguiente.
    expect(nextCronRun("0 18 * * 5", "America/La_Paz", at("2026-12-11T22:00:00Z"))?.toISOString()).toBe("2026-12-18T22:00:00.000Z");
    // El día 1 de cada mes a las 08:00.
    expect(nextCronRun("0 8 1 * *", "America/La_Paz", at("2026-12-10T15:00:00Z"))?.toISOString()).toBe("2027-01-01T12:00:00.000Z");
    // Nueva York cambia de horario: 09:00 es 13:00 UTC en verano y 14:00 UTC en invierno.
    expect(nextCronRun("0 9 * * *", "America/New_York", at("2026-07-01T00:00:00Z"))?.toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(nextCronRun("0 9 * * *", "America/New_York", at("2026-12-01T00:00:00Z"))?.toISOString()).toBe("2026-12-01T14:00:00.000Z");
    expect(nextCronRun("0 9 31 2 *", "UTC", at("2026-12-10T00:00:00Z"))).toBeNull();
  });

  it("reads one-time schedules as local time", () => {
    expect(nextScheduleRun({ type: "single", at: "2026-12-24T18:00", timezone: "America/La_Paz" }, new Date())?.toISOString()).toBe(
      "2026-12-24T22:00:00.000Z",
    );
    expect(code(() => validateScheduleExpression({ type: "single", at: "mañana a las 6" }))).toBe("VALIDATION");
    expect(code(() => validateScheduleExpression({ type: "cron", cron: "0 9 * * *", timezone: "Mars/Olympus" }))).toBe("VALIDATION");
    expect(code(() => validateScheduleExpression({ type: "cron", cron: "0 9 31 2 *" }))).toBe("VALIDATION");
  });
});

describe("schedules in words", () => {
  it("describes the common shapes in Spanish and English", () => {
    const cron = (c: string) => ({ type: "cron" as const, cron: c, timezone: "America/La_Paz" });
    expect(describeSchedule(cron("0 18 * * 5"), "es")).toBe("cada viernes a las 18:00");
    expect(describeSchedule(cron("0 18 * * 5"), "en")).toBe("every Friday at 18:00");
    expect(describeSchedule(cron("0 8 * * *"), "es")).toBe("todos los días a las 08:00");
    expect(describeSchedule(cron("30 7 * * 1-6"), "es")).toBe("de lunes a sábado a las 07:30");
    expect(describeSchedule(cron("0 9 * * 1,3,5"), "es")).toBe("los lunes, miércoles y viernes a las 09:00");
    expect(describeSchedule(cron("0 9 1 * *"), "es")).toBe("el día 1 de cada mes a las 09:00");
    expect(describeSchedule(cron("*/15 * * * *"), "es")).toBe("según el horario «*/15 * * * *»");
    expect(describeSchedule({ type: "single", at: "2026-12-24T18:00" }, "es")).toBe("el 24/12 a las 18:00");
    expect(describeSchedule({ type: "single", at: "2026-12-24T18:00" }, "en")).toBe("on Dec 24 at 18:00");
    expect(describeSchedule({ type: "delay", minutes: 30 }, "es")).toBe("en 30 minutos");
  });
});

describe("scheduled tasks", () => {
  const weekly = { type: "cron" as const, cron: "0 18 * * 5", timezone: "America/La_Paz" };

  it("creates, lists, pauses and deletes a task, and a repeated create returns the same one", async () => {
    const created = await core.scheduler.create(scope, { name: "ventas-semanales--1", expression: weekly, payload: { task: "ventas" } });
    expect(created.state).toBe("active");
    expect(created.scheduleId).toMatch(/^pg_/);
    const again = await core.scheduler.create(scope, { name: "ventas-semanales--1", expression: weekly, payload: { task: "otra" } });
    expect(again.scheduleId).toBe(created.scheduleId);

    expect((await core.scheduler.list(scope)).data.map((s) => s.name)).toEqual(["ventas-semanales--1"]);
    // Otro dueño no la ve.
    expect((await core.scheduler.list({ ...scope, namespace: "other" })).data).toEqual([]);
    expect(await core.scheduler.get({ ...scope, namespace: "other" }, "ventas-semanales--1")).toBeNull();

    expect((await core.scheduler.disable(scope, "ventas-semanales--1")).state).toBe("inactive");
    expect((await core.scheduler.enable(scope, "ventas-semanales--1")).state).toBe("active");
    const moved = await core.scheduler.update(scope, "ventas-semanales--1", { expression: { ...weekly, cron: "30 19 * * 5" } });
    expect(moved.expression).toEqual({ ...weekly, cron: "30 19 * * 5" });
    expect(await core.scheduler.delete(scope, "ventas-semanales--1")).toBe(true);
    expect(await core.scheduler.delete(scope, "ventas-semanales--1")).toBe(false);
  });

  it("pages the list", async () => {
    for (let i = 1; i <= 3; i++) await core.scheduler.create(scope, { name: `t${i}`, expression: weekly, payload: {} });
    const first = await core.scheduler.list(scope, { limit: 2 });
    expect(first.data.map((s) => s.name)).toEqual(["t1", "t2"]);
    const second = await core.scheduler.list(scope, { limit: 2, cursor: first.cursor! });
    expect(second).toEqual({ cursor: null, data: [expect.objectContaining({ name: "t3" })] });
  });

  it("claims a due run once, moves to the next one, and finishes one-time tasks", async () => {
    await core.scheduler.create(scope, { name: "semanal", expression: weekly, payload: { task: "ventas" } });
    await core.scheduler.create(scope, { name: "una-vez", expression: { type: "single", at: "2099-01-01T08:00" }, payload: { task: "x" } });
    expect(await core.scheduler.due()).toEqual([]);

    // Se adelanta la hora para que ya toquen.
    const dueAt = new Date(Date.now() - 60_000);
    await core.db.execute(sql`update scheduler.schedules set next_run_at = ${dueAt.toISOString()}::timestamptz`);
    expect((await core.scheduler.due()).map((d) => d.name).sort()).toEqual(["semanal", "una-vez"]);

    const [first, second] = await Promise.all([core.scheduler.claim(scope, "semanal"), core.scheduler.claim(scope, "semanal")]);
    const claimed = [first, second].filter((c) => c.occurrence);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.payload).toEqual({ task: "ventas" });
    expect(claimed[0]!.occurrence!.scheduledAt).toBe(dueAt.toISOString());
    expect(claimed[0]!.occurrence!.executionId).toMatch(/^pg_.+:\d{4}-/);
    const after = await core.scheduler.get(scope, "semanal");
    expect(after?.state).toBe("active");

    const once = await core.scheduler.claim(scope, "una-vez");
    expect(once.occurrence).not.toBeNull();
    expect(once.state).toBe("completed");
    expect(await core.scheduler.due()).toEqual([]);
    // Fuera de hora: una corrida manual, sin ocurrencia programada.
    expect((await core.scheduler.claim(scope, "semanal")).occurrence).toBeNull();
  });

  it("retries a failed delivery with the same occurrence, at most three times", async () => {
    await core.scheduler.create(scope, { name: "semanal", expression: weekly, payload: {} });
    const dueAt = new Date(Date.now() - 60_000);
    await core.db.execute(sql`update scheduler.schedules set next_run_at = ${dueAt.toISOString()}::timestamptz`);

    const results: boolean[] = [];
    let executionId = "";
    for (let i = 0; i < 3; i++) {
      const claim = await core.scheduler.claim(scope, "semanal");
      expect(claim.occurrence).not.toBeNull();
      executionId ||= claim.occurrence!.executionId;
      expect(claim.occurrence!.executionId).toBe(executionId);
      results.push((await core.scheduler.failed(scope, "semanal", claim.occurrence!, "boom")).retry);
    }
    expect(results).toEqual([true, true, false]);
    // Tras el último intento sigue con su próxima corrida normal.
    expect(await core.scheduler.due()).toEqual([]);
    const [row] = (await core.db.execute(sql`select attempts, last_error from scheduler.schedules`)).rows as Array<{ attempts: number; last_error: string }>;
    expect(row).toEqual({ attempts: 0, last_error: "boom" });
  });

  it("validates timing before saving", async () => {
    await expect(core.scheduler.create(scope, { name: "x", expression: { type: "cron", cron: "0 9 * * MON" }, payload: {} })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(core.scheduler.update(scope, "nope", { payload: {} })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("creates a one-time task in the past as completed", async () => {
    const past = await core.scheduler.create(scope, { name: "pasada", expression: { type: "single", at: "2020-01-01T08:00" }, payload: {} });
    expect(past.state).toBe("completed");
  });
});
