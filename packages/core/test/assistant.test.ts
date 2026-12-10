import { describe, expect, it } from "vitest";
import { addDays, localClock, occurrenceAfter, occurrenceOnOrAfter, zonedInstant } from "../src/index.ts";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();
const TZ = "America/La_Paz";
const now = () => localClock(new Date(), TZ);

describe("time helpers", () => {
  it("converts a local time to the right instant", () => {
    // La Paz es UTC-4 todo el año.
    expect(zonedInstant("2026-12-09", "10:00", TZ).toISOString()).toBe("2026-12-09T14:00:00.000Z");
    // Nueva York cambia de horario: invierno UTC-5, verano UTC-4.
    expect(zonedInstant("2026-01-15", "09:30", "America/New_York").toISOString()).toBe("2026-01-15T14:30:00.000Z");
    expect(zonedInstant("2026-07-15", "09:30", "America/New_York").toISOString()).toBe("2026-07-15T13:30:00.000Z");
  });

  it("finds the next occurrence of a repetition", () => {
    // 2026-12-09 es miércoles (3).
    expect(occurrenceOnOrAfter("2026-12-09", { freq: "weekly", weekdays: [1] })).toBe("2026-12-14");
    expect(occurrenceOnOrAfter("2026-12-09", { freq: "weekly", weekdays: [3] })).toBe("2026-12-09");
    expect(occurrenceAfter("2026-12-09", { freq: "weekly", weekdays: [3] })).toBe("2026-12-16");
    expect(occurrenceAfter("2026-12-09", { freq: "daily" })).toBe("2026-12-10");
    expect(occurrenceOnOrAfter("2026-12-09", { freq: "monthly", day: 5 })).toBe("2027-01-05");
    expect(occurrenceOnOrAfter("2027-02-01", { freq: "monthly", day: 31 })).toBe("2027-02-28");
  });
});

describe("notes and tasks", () => {
  it("adds tasks and lists today's agenda", async () => {
    await setupHardwareStore(core);
    const today = now().date;
    const call = await core.assistant.addNote({ text: "Llamar a Ferrosur", dueOn: today, dueTime: "23:59" });
    expect(call).toMatchObject({ number: 1, kind: "task", scope: "business", dueOn: today, dueTime: "23:59", remind: true });
    await core.assistant.addNote({ text: "Comprar leche", scope: "personal" });
    await core.assistant.addNote({ text: "Pagar la luz", dueOn: addDays(today, 2) });
    await core.assistant.addNote({ text: "Revisar factura vieja", dueOn: addDays(today, -1) });
    await core.assistant.addNote({ text: "La clave del wifi es ferre123", kind: "note" });

    const agenda = await core.assistant.agenda();
    expect(agenda.today.map((n) => n.text)).toEqual(["Llamar a Ferrosur"]);
    expect(agenda.overdue.map((n) => n.text)).toEqual(["Revisar factura vieja"]);
    expect(agenda.undated.map((n) => n.text)).toEqual(["Comprar leche"]);
    expect((await core.assistant.agenda({ scope: "business" })).undated).toHaveLength(0);

    const upcoming = await core.assistant.listNotes({ view: "upcoming" });
    expect(upcoming.items.map((n) => n.text)).toEqual(["Pagar la luz"]);
    const loose = await core.assistant.listNotes({ view: "notes" });
    expect(loose.items.map((n) => n.text)).toEqual(["La clave del wifi es ferre123"]);
  });

  it("schedules a reminder relative to now", async () => {
    await setupHardwareStore(core);
    const at = localClock(new Date(Date.now() + 120 * 60_000), TZ);
    const task = await core.assistant.addNote({ text: "Sacar el pan", inMinutes: 120 });
    expect(task).toMatchObject({ dueOn: at.date, dueTime: at.time, remind: true });
    const moved = await core.assistant.updateNote({ number: task.number }, { inMinutes: 30 });
    expect(moved.dueTime).toBe(localClock(new Date(Date.now() + 30 * 60_000), TZ).time);
  });

  it("completes a task by a few words and reopens it", async () => {
    await setupHardwareStore(core);
    await core.assistant.addNote({ text: "Llamar a Ferrosur por el cemento" });
    await core.assistant.addNote({ text: "Pagar la luz" });
    const done = await core.assistant.updateNote({ query: "ferrosur" }, { done: true });
    expect(done.status).toBe("done");
    expect((await core.assistant.listNotes({ view: "open" })).items.map((n) => n.text)).toEqual(["Pagar la luz"]);
    expect((await core.assistant.listNotes({ view: "done" })).items).toHaveLength(1);
    const reopened = await core.assistant.updateNote({ query: "ferrosur" }, { done: false });
    expect(reopened.status).toBe("open");
    await expect(core.assistant.updateNote({ query: "zzz inexistente" }, { done: true })).rejects.toThrow(/No note matches/);
  });

  it("moves a repeating task to its next date when it is done", async () => {
    await setupHardwareStore(core);
    const today = now().date;
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const task = await core.assistant.addNote({ text: "Revisar el stock", recurrence: { freq: "weekly", weekdays: [weekday] } });
    expect(task.dueOn).toBe(today);
    const done = await core.assistant.updateNote({ number: task.number }, { done: true });
    expect(done.status).toBe("open");
    expect(done.nextOn).toBe(addDays(today, 7));
  });

  it("sends each due reminder once and can snooze it", async () => {
    await setupHardwareStore(core);
    const { date } = now();
    const task = await core.assistant.addNote({ text: "Abrir la caja", dueOn: addDays(date, -1), dueTime: "08:00" });
    await core.assistant.addNote({ text: "Mañana", dueOn: addDays(date, 1), dueTime: "08:00" });
    const first = await core.assistant.claimDueReminders();
    expect(first.map((n) => n.text)).toEqual(["Abrir la caja"]);
    expect(await core.assistant.claimDueReminders()).toEqual([]);

    await core.assistant.snoozeNote(task.number, -1);
    expect((await core.assistant.claimDueReminders()).map((n) => n.number)).toEqual([task.number]);
    await core.assistant.updateNote({ number: task.number }, { done: true });
    await core.assistant.snoozeNote(task.number, -1).catch(() => null);
    expect(await core.assistant.claimDueReminders()).toEqual([]);
  });

  it("rolls a missed repeating task forward to today", async () => {
    await setupHardwareStore(core);
    const { date } = now();
    const task = await core.assistant.addNote({ text: "Contar la caja", recurrence: { freq: "daily" }, dueOn: addDays(date, -3) });
    expect(task.dueOn).toBe(addDays(date, -3));
    await core.assistant.claimDueReminders();
    const [rolled] = (await core.assistant.listNotes({ view: "open" })).items;
    expect(rolled).toMatchObject({ text: "Contar la caja", dueOn: date, overdue: false });
  });
});

describe("memory", () => {
  it("remembers, deduplicates, updates and forgets", async () => {
    await setupHardwareStore(core);
    const a = await core.assistant.remember({ text: "Los sábados cierro a las 14:00" });
    const again = await core.assistant.remember({ text: "los sábados cierro a las 14:00 " });
    expect(again.number).toBe(a.number);
    await core.assistant.remember({ text: "A Juan le fío hasta Bs 200", scope: "business" });
    await core.assistant.remember({ text: "Mi hija cumple el 3 de marzo", scope: "personal" });
    expect(await core.assistant.listMemories()).toHaveLength(3);
    const updated = await core.assistant.remember({ text: "A Juan le fío hasta Bs 300", replaces: 2 });
    expect(updated).toMatchObject({ number: 2, text: "A Juan le fío hasta Bs 300" });
    await core.assistant.forget({ query: "juan" });
    expect((await core.assistant.listMemories()).map((m) => m.number)).toEqual([1, 3]);
  });
});

describe("documents", () => {
  it("keeps the Telegram file, files it and finds it later", async () => {
    await setupHardwareStore(core);
    const file = { chatId: "42", fileId: "AgAC-file-1", fileUniqueId: "uniq-1", media: "photo" as const, caption: "factura" };
    const doc = await core.assistant.receiveFile(file);
    expect(doc).toMatchObject({ number: 1, filed: false });
    expect((await core.assistant.receiveFile({ ...file, fileId: "AgAC-file-1b" })).number).toBe(1);

    const filed = await core.assistant.fileDocument(
      { chatId: "42" },
      { title: "Garantía taladro Bosch", kind: "warranty", tags: ["Taladro", "bosch"], expiresOn: addDays(now().date, 20), amount: 850 },
    );
    expect(filed).toMatchObject({ filed: true, kind: "warranty", tags: ["taladro", "bosch"], amount: 850 });
    await core.assistant.receiveFile({ ...file, fileId: "f2", fileUniqueId: "uniq-2", caption: null });

    const found = await core.assistant.findDocuments({ query: "garantia del taladro" });
    expect(found[0]?.title).toBe("Garantía taladro Bosch");
    expect((await core.assistant.findDocuments({ kind: "warranty" })).map((d) => d.number)).toEqual([1]);
    expect((await core.assistant.expiringDocuments(30)).map((d) => d.number)).toEqual([1]);
    await core.assistant.deleteDocument(1);
    expect(await core.assistant.findDocuments({ query: "taladro" })).toEqual([]);
  });
});

describe("owner money", () => {
  it("keeps owner withdrawals out of profit and tracks savings goals", async () => {
    await setupHardwareStore(core);
    const today = now().date;
    await core.finance.recordTransaction({ kind: "income", category: "Servicios", amount: 1000 });
    await core.finance.recordTransaction({ kind: "expense", category: "Alquiler", amount: 300 });
    const goal = await core.finance.createSavingsGoal({ name: "Moto", target: 500, deadline: addDays(today, 60) });
    expect(goal).toMatchObject({ saved: 0, remaining: 500, status: "active" });
    expect(goal.perMonthToReachIt).toBeGreaterThan(0);

    const { draw, goal: afterDraw } = await core.finance.recordOwnerDraw({ amount: 200, goal: "moto" });
    expect(draw).toMatchObject({ number: 1, amount: 200, goal: { name: "Moto" } });
    expect(afterDraw).toMatchObject({ saved: 200, percent: 40 });
    await core.finance.recordOwnerDraw({ amount: 100, description: "Almuerzo" });

    const summary = await core.finance.summary();
    expect(summary).toMatchObject({ income: 1000, expense: 300, balance: 700, ownerDraws: 300 });

    const money = await core.finance.ownerMoney();
    expect(money).toMatchObject({ profitSoFar: 700, withdrawn: 300, leftInBusiness: 400, withdrawnShareOfProfit: 43 });
    expect(money.goals[0]).toMatchObject({ name: "Moto", saved: 200 });

    const reached = await core.finance.moveSavings({ goal: 1, amount: 300 });
    expect(reached).toMatchObject({ saved: 500, status: "reached", percent: 100 });
    await expect(core.finance.moveSavings({ goal: "moto", amount: -900 })).rejects.toThrow(/Only/);

    await core.finance.voidOwnerDraw({ number: 1 }, "error");
    expect((await core.finance.summary()).ownerDraws).toBe(100);
    expect((await core.finance.listSavingsGoals())[0]).toMatchObject({ saved: 300, status: "active" });
  });

  it("subtracts the fixed expenses still due from what is safe to withdraw", async () => {
    await setupHardwareStore(core);
    const today = now().date;
    await core.finance.recordTransaction({ kind: "income", category: "Servicios", amount: 2000 });
    const lastDay = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
    const fixed = Number(today.slice(8)) < lastDay;
    if (fixed) await core.finance.addRecurring({ category: "Alquiler", amount: 500, description: "Alquiler", dayOfMonth: lastDay });
    const money = await core.finance.ownerMoney();
    expect(money.fixedExpensesStillDue).toBe(fixed ? 500 : 0);
    expect(money.safeToWithdraw).toBe(fixed ? 1500 : 2000);
  });
});
