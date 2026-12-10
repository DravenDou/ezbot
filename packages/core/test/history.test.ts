import { describe, expect, it } from "vitest";
import { addDays, localClock, searchTerms, snippet } from "../src/index.ts";
import { setupHardwareStore, useCore } from "./helpers.ts";

const core = useCore();
const today = () => localClock(new Date(), "America/La_Paz").date;

let n = 0;
/** Guarda un intercambio dueño → bot en el chat `chatId`. */
async function chat(owner: string, bot: string, options: { chatId?: string; at?: Date } = {}) {
  const chatId = options.chatId ?? "42";
  n++;
  await core.history.recordMessage({ chatId, ref: `m:${n}`, role: "owner", text: owner, at: options.at });
  await core.history.recordMessage({ chatId, ref: `r:turn_${n}:part_0`, role: "bot", text: bot, at: options.at });
}

describe("search terms and snippets", () => {
  it("folds accents and drops punctuation and one-letter words", () => {
    expect(searchTerms("¿Cuánto me cobró FERROSUR por el cemento?")).toEqual(["cuanto", "me", "cobro", "ferrosur", "por", "el", "cemento"]);
    expect(searchTerms("a ¿ !")).toEqual([]);
  });

  it("cuts long texts around the first match", () => {
    const long = `${"relleno ".repeat(60)}Ferrosur subió el cemento a Bs 52 ${"más relleno ".repeat(40)}`;
    const cut = snippet(long, ["cemento"]);
    expect(cut.startsWith("…")).toBe(true);
    expect(cut).toContain("cemento a Bs 52");
    expect(Array.from(cut).length).toBeLessThanOrEqual(222);
    expect(snippet("corto **y** claro", ["x"])).toBe("corto y claro");
  });
});

describe("chat history", () => {
  it("stores each message once and finds it with other word forms and no accents", async () => {
    await setupHardwareStore(core);
    expect(await core.history.recordMessage({ chatId: "42", ref: "m:1", role: "owner", text: "Compré 10 bolsas de cemento a Ferrosur" })).toBe(true);
    expect(await core.history.recordMessage({ chatId: "42", ref: "m:1", role: "owner", text: "Compré 10 bolsas de cemento a Ferrosur" })).toBe(false);
    expect(await core.history.recordMessage({ chatId: "42", ref: "m:2", role: "owner", text: "   " })).toBe(false);
    await core.history.recordMessage({ chatId: "42", ref: "r:turn_1:part_0", role: "bot", text: "Anotado: 10 bolsas a Bs 45,00 cada una." });

    // "compra" y "bolsa" encuentran "Compré" y "bolsas"; "ferrosur" sin mayúscula.
    const result = await core.history.search({ query: "compra bolsa ferrosur", sources: ["chat"] });
    expect(result.fuzzy).toBe(false);
    expect(result.hits[0]).toMatchObject({ source: "chat", who: "owner", text: "Compré 10 bolsas de cemento a Ferrosur" });
    // El mensaje del dueño viene con lo que respondió el bot.
    expect(result.hits[0]?.context).toBe("Anotado: 10 bolsas a Bs 45,00 cada una.");
    expect(result.hits[0]?.date).toBe(today());
    expect(result.hits[0]?.time).toMatch(/^\d{2}:\d{2}$/);
  });

  it("ranks messages with every word above messages with only one", async () => {
    await setupHardwareStore(core);
    await chat("Ferrosur no tiene stock esta semana", "Ok, te aviso cuando vuelva.");
    await chat("¿A cuánto me dejó Ferrosur el cemento?", "Ferrosur te cobró Bs 45,00 la bolsa de cemento.");
    await chat("El cemento se está vendiendo mucho", "Sí, es tu producto más vendido.");
    const { hits } = await core.history.search({ query: "cemento ferrosur", sources: ["chat"] });
    expect(hits.length).toBeGreaterThanOrEqual(4);
    expect(new Set(hits.slice(0, 2).map((h) => h.text))).toEqual(new Set(["¿A cuánto me dejó Ferrosur el cemento?", "Ferrosur te cobró Bs 45,00 la bolsa de cemento."]));
    // El del bot trae la pregunta que respondía.
    expect(hits.find((h) => h.who === "bot" && h.text.startsWith("Ferrosur te cobró"))?.context).toBe("¿A cuánto me dejó Ferrosur el cemento?");
  });

  it("tolerates a typo when nothing matches exactly", async () => {
    await setupHardwareStore(core);
    await chat("El proveedor Ferrosur me fía hasta fin de mes", "Anotado.");
    const result = await core.history.search({ query: "ferosur", sources: ["chat"] });
    expect(result.fuzzy).toBe(true);
    expect(result.hits[0]?.text).toContain("Ferrosur");
    expect((await core.history.search({ query: "zzzqqq" })).hits).toEqual([]);
  });

  it("filters by date and leaves out what the current conversation already has", async () => {
    await setupHardwareStore(core);
    const old = new Date(Date.now() - 40 * 86_400_000);
    await chat("Pagué la patente municipal", "Anotado el pago de la patente.", { at: old });
    // La pregunta que se está respondiendo ahora: el último mensaje del dueño en este chat.
    await core.history.recordMessage({ chatId: "42", ref: "m:now", role: "owner", text: "¿Cuándo pagué la patente?" });

    const all = await core.history.search({ query: "patente", sources: ["chat"] });
    expect(all.hits).toHaveLength(3);
    // Otro chat no cuenta como "el mensaje que se está respondiendo".
    expect((await core.history.search({ query: "patente", sources: ["chat"], exclude: { chatId: "77" } })).hits).toHaveLength(3);
    const recent = await core.history.search({ query: "patente", sources: ["chat"], from: addDays(today(), -7) });
    expect(recent.hits.map((h) => h.text)).toEqual(["¿Cuándo pagué la patente?"]);
    const older = await core.history.search({ query: "patente", sources: ["chat"], to: addDays(today(), -30) });
    expect(older.hits.map((h) => h.text)).toEqual(expect.arrayContaining(["Pagué la patente municipal"]));
    expect(older.hits).toHaveLength(2);

    const withoutCurrent = await core.history.search({
      query: "patente",
      sources: ["chat"],
      exclude: { chatId: "42" },
    });
    expect(withoutCurrent.hits.every((h) => h.date !== today())).toBe(true);
    expect(withoutCurrent.hits).toHaveLength(2);
  });

  it("forgets messages by keywords and purges old ones", async () => {
    await setupHardwareStore(core);
    await chat("La clave del banco es 1234", "No guardes claves aquí.");
    await chat("Compré clavos", "Anotado.", { at: new Date(Date.now() - 400 * 86_400_000) });
    expect(await core.history.messageCount()).toBe(4);
    expect(await core.history.forgetMessages("clave banco")).toEqual({ deleted: 1 });
    expect(await core.history.purgeMessages(365)).toEqual({ deleted: 2 });
    expect(await core.history.messageCount()).toBe(1);
  });

  it("rejects a search without keywords", async () => {
    await setupHardwareStore(core);
    await expect(core.history.search({ query: "¿?" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("business records", () => {
  it("finds sales, purchases, expenses, notes, documents and owner draws in one search", async () => {
    await setupHardwareStore(core);
    const cement = await core.inventory.createProduct({ name: "Cemento 50 kg", category: "Construcción", unit: "bolsa", price: 58, stock: 0 });
    const variantId = cement.variants[0]!.id;
    await core.inventory.recordPurchase({ supplier: "Ferrosur", invoiceNumber: "F-778", lines: [{ variantId, quantity: 20, unitCost: 45 }] });
    await core.sales.createSale({ lines: [{ variantId, quantity: 2 }], note: "Cliente Don Mario" });
    await core.finance.recordTransaction({ kind: "expense", category: "Transporte y fletes", amount: 80, description: "Flete del cemento" });
    await core.assistant.addNote({ text: "Reclamar a Ferrosur por 2 bolsas rotas de cemento" });
    await core.assistant.receiveFile({ chatId: "42", fileId: "f1", fileUniqueId: "u1", media: "photo" });
    await core.assistant.fileDocument({ chatId: "42" }, { title: "Factura Ferrosur F-778", kind: "invoice", tags: ["cemento"], amount: 900 });
    await core.finance.recordOwnerDraw({ amount: 50, description: "Cemento para mi casa" });

    const { hits } = await core.history.search({ query: "cemento", limit: 20 });
    const sources = hits.map((h) => h.source).sort();
    expect(sources).toEqual(["document", "draw", "expense", "note", "purchase", "sale"]);
    expect(hits.find((h) => h.source === "purchase")).toMatchObject({ ref: 1, amount: 900, text: "Ferrosur · 20× Cemento 50 kg · F-778", who: null, time: null });
    expect(hits.find((h) => h.source === "sale")).toMatchObject({ ref: 1, amount: 116, text: "2× Cemento 50 kg · Cliente Don Mario" });
    expect(hits.find((h) => h.source === "expense")?.text).toBe("Transporte y fletes · Flete del cemento");

    // Con más palabras, lo que tiene todas va primero.
    const ferrosur = await core.history.search({ query: "ferrosur cemento" });
    expect(ferrosur.hits.slice(0, 3).map((h) => h.source).sort()).toEqual(["document", "note", "purchase"]);

    const onlyPurchases = await core.history.search({ query: "cemento", sources: ["purchase"] });
    expect(onlyPurchases.hits.map((h) => h.source)).toEqual(["purchase"]);
    // Las compras y ventas no se repiten como movimientos de finanzas.
    expect((await core.history.search({ query: "cemento", sources: ["expense", "income"] })).hits).toHaveLength(1);
  });

  it("works before the business is configured", async () => {
    expect(await core.history.recordMessage({ chatId: "9", ref: "m:1", role: "owner", text: "Hola, tengo una ferretería" })).toBe(true);
    expect((await core.history.search({ query: "ferreteria", sources: ["chat"] })).hits).toHaveLength(1);
  });
});
