import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { DomainError } from "../src/index.ts";
import { useCore } from "./helpers.ts";

const core = useCore();

const hardwareEs = { type: "hardware_store", locale: "es", currency: "USD", timezone: "America/La_Paz" } as const;

/** Devuelve el DomainError de una operación que debe fallar; cualquier otro error se relanza. */
async function captureError(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error("Expected the operation to fail with a DomainError");
}

describe("applyTemplate", () => {
  it("hardware_store: modules, finance profile, units, payment methods and category counts (en labels)", async () => {
    const config = await core.setup.applyTemplate({
      type: "hardware_store",
      locale: "en",
      currency: "usd",
      timezone: "America/La_Paz",
      name: "Hardware",
    });

    expect(config).toMatchObject({ name: "Hardware", type: "hardware_store", locale: "en", currency: "USD", financeProfile: "business" });
    expect(config.modules).toEqual(["inventory", "sales", "finance"]);
    expect(config.units).toEqual(["unit", "box", "pack", "bag", "meter", "roll", "kilogram", "liter", "gallon", "pair", "set"]);
    expect(config.paymentMethods).toEqual(["Cash", "Card", "Bank transfer", "QR"]);

    expect(await core.setup.listCategories("inventory")).toHaveLength(10);
    expect(await core.setup.listCategories("income")).toHaveLength(3);
    expect(await core.setup.listCategories("expense")).toHaveLength(10);
    expect(await core.setup.findCategory("inventory", "hand_tools")).toMatchObject({
      name: "Hand tools",
      defaultMinStock: 3,
      origin: "template",
    });

    const productFields = await core.setup.listFields("product");
    expect(productFields.map((f) => [f.key, f.label])).toEqual([
      ["brand", "Brand"],
      ["material", "Material"],
      ["location", "Location"],
      ["supplier_code", "Supplier code"],
    ]);
    expect(productFields.find((f) => f.key === "material")!.options).toContain("steel");
    expect((await core.setup.listFields("variant")).map((f) => [f.key, f.label])).toEqual([["size", "Size / presentation"]]);
    expect((await core.setup.listFields("transaction")).map((f) => [f.key, f.label])).toEqual(
      expect.arrayContaining([
        ["receipt_number", "Receipt number"],
        ["counterparty", "Supplier / customer"],
      ]),
    );
  });

  it("clothing_store: variant axes, size options per category and es labels", async () => {
    const config = await core.setup.applyTemplate({
      type: "clothing_store",
      locale: "es",
      currency: "USD",
      timezone: "America/Mexico_City",
    });

    expect(config.modules).toEqual(["inventory", "sales", "finance"]);
    expect(config.financeProfile).toBe("business");
    expect(config.units).toEqual(["unidad", "par", "paquete"]);

    expect(await core.setup.listCategories("inventory")).toHaveLength(9);
    expect(await core.setup.listCategories("income")).toHaveLength(3);
    expect(await core.setup.listCategories("expense")).toHaveLength(10);

    const productFields = await core.setup.listFields("product");
    expect(productFields.map((f) => [f.key, f.label])).toEqual([
      ["brand", "Marca"],
      ["gender", "Género"],
      ["material", "Material / tela"],
      ["season", "Temporada"],
    ]);

    const variantFields = await core.setup.listFields("variant");
    const size = variantFields.find((f) => f.key === "size")!;
    const color = variantFields.find((f) => f.key === "color")!;
    expect(size).toMatchObject({ label: "Talla", type: "select" });
    expect(color).toMatchObject({ label: "Color", type: "text" });
    expect(color.suggestions).toContain("negro");

    const tshirts = await core.setup.findCategory("inventory", "tshirts");
    expect(tshirts?.variantOptions).toEqual({ size: ["XS", "S", "M", "L", "XL", "XXL"] });
    const pants = await core.setup.findCategory("inventory", "pants");
    expect(pants?.variantOptions).toEqual({ size: ["28", "30", "32", "34", "36", "38", "40"] });
    const shoes = await core.setup.findCategory("inventory", "shoes");
    expect(shoes?.variantOptions?.size).toHaveLength(11);
    expect(shoes?.variantOptions?.size?.[0]).toBe("34");
  });

  it("personal_finance: finance only with personal profile and no inventory", async () => {
    const config = await core.setup.applyTemplate({ type: "personal_finance", locale: "en", currency: "USD", timezone: "America/Mexico_City" });

    expect(config.modules).toEqual(["finance"]);
    expect(config.financeProfile).toBe("personal");
    expect(config.units).toEqual([]);
    expect(config.paymentMethods).toEqual(["Cash", "Debit card", "Credit card", "Bank transfer", "QR"]);

    expect(await core.setup.listCategories("inventory")).toHaveLength(0);
    expect(await core.setup.listCategories("income")).toHaveLength(5);
    expect(await core.setup.listCategories("expense")).toHaveLength(13);
    expect((await core.setup.listCategories("expense")).map((c) => c.name)).toContain("Groceries");
    expect(await core.setup.listFields("transaction")).toHaveLength(0);
  });

  it("business_finance: finance only with business profile and transaction fields", async () => {
    const config = await core.setup.applyTemplate({ type: "business_finance", locale: "en", currency: "USD", timezone: "America/Mexico_City" });

    expect(config.modules).toEqual(["finance"]);
    expect(config.financeProfile).toBe("business");
    expect(config.units).toEqual([]);

    expect(await core.setup.listCategories("inventory")).toHaveLength(0);
    expect(await core.setup.listCategories("income")).toHaveLength(3);
    expect(await core.setup.listCategories("expense")).toHaveLength(10);
    expect((await core.setup.listFields("transaction")).map((f) => f.label).sort()).toEqual(["Receipt number", "Supplier / customer"]);
  });

  it("a second apply is rejected with ALREADY_CONFIGURED and leaves the first config untouched", async () => {
    await core.setup.applyTemplate({ ...hardwareEs, name: "First" });

    await expect(core.setup.applyTemplate({ type: "personal_finance", locale: "en", currency: "USD", timezone: "UTC" })).rejects.toMatchObject({
      code: "ALREADY_CONFIGURED",
    });
    expect(await core.setup.requireBusiness()).toMatchObject({ name: "First", type: "hardware_store" });
  });

  it("an invalid currency is rejected with VALIDATION and nothing is stored", async () => {
    await expect(core.setup.applyTemplate({ ...hardwareEs, currency: "US" })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await core.setup.getBusiness()).toBeNull();
  });

  it("an unknown IANA timezone is rejected with VALIDATION and nothing is stored", async () => {
    await expect(core.setup.applyTemplate({ ...hardwareEs, timezone: "Mars/Olympus" })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await core.setup.getBusiness()).toBeNull();
  });

  it("skipCategoryKeys leaves out the template categories with those keys", async () => {
    await core.setup.applyTemplate({ ...hardwareEs, skipCategoryKeys: ["hand_tools", "merchandise_purchases"] });

    const inventory = await core.setup.listCategories("inventory");
    expect(inventory).toHaveLength(9);
    expect(inventory.map((c) => c.key)).not.toContain("hand_tools");
    expect(inventory.map((c) => c.key)).toContain("power_tools");

    const expense = await core.setup.listCategories("expense");
    expect(expense).toHaveLength(9);
    expect(expense.map((c) => c.key)).not.toContain("merchandise_purchases");
  });

  it("extraCategories are added next to the template ones as user categories", async () => {
    await core.setup.applyTemplate({
      ...hardwareEs,
      extraCategories: [
        { module: "inventory", name: "Bicicletas", defaultMinStock: 2 },
        { module: "expense", name: "Donaciones" },
      ],
    });

    expect(await core.setup.listCategories("inventory")).toHaveLength(11);
    expect(await core.setup.findCategory("inventory", "bicicletas")).toMatchObject({
      name: "Bicicletas",
      key: null,
      defaultMinStock: 2,
      origin: "user",
    });
    expect(await core.setup.findCategory("expense", "DONACIONES")).toMatchObject({ name: "Donaciones", origin: "user" });
  });

  // Mismo contrato de error que createCategory: DUPLICATE (sin mayúsculas ni acentos), no el 23505 del índice único.
  it("extraCategories that repeat a template category name are rejected with DUPLICATE", async () => {
    await expect(
      core.setup.applyTemplate({ ...hardwareEs, extraCategories: [{ module: "inventory", name: "Plomería" }] }),
    ).rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(
      core.setup.applyTemplate({ ...hardwareEs, extraCategories: [{ module: "inventory", name: "plomeria" }] }),
    ).rejects.toMatchObject({ code: "DUPLICATE" });
    // Nada quedó a medias: el negocio sigue sin configurar.
    expect(await core.setup.getBusiness()).toBeNull();
  });

  it("extraCategories that repeat each other are DUPLICATE and an empty name is VALIDATION", async () => {
    await expect(
      core.setup.applyTemplate({
        ...hardwareEs,
        extraCategories: [
          { module: "inventory", name: "Bicicletas" },
          { module: "inventory", name: " BICICLETAS " },
        ],
      }),
    ).rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(core.setup.applyTemplate({ ...hardwareEs, extraCategories: [{ module: "expense", name: "  " }] })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    // El mismo nombre en otro módulo no choca.
    await core.setup.applyTemplate({ ...hardwareEs, extraCategories: [{ module: "expense", name: "Plomería" }] });
    expect(await core.setup.findCategory("expense", "plomeria")).toMatchObject({ module: "expense", origin: "user" });
  });

  it("template categories are listed in the order of the template", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const expected = core.setup.previewTemplate("hardware_store", "es").inventory!.categories.map((c) => c.name);

    expect((await core.setup.listCategories("inventory")).map((c) => c.name)).toEqual(expected);
  });
});

describe("modules", () => {
  it("enabling sales also enables inventory (and gives the store generic units)", async () => {
    await core.setup.applyTemplate({ type: "business_finance", locale: "es", currency: "USD", timezone: "America/La_Paz" });

    const config = await core.setup.enableModule("sales");

    expect([...config.modules].sort()).toEqual(["finance", "inventory", "sales"]);
    expect(config.units).toEqual(["unidad"]);
  });

  it("disabling inventory also removes sales", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const config = await core.setup.disableModule("inventory");

    expect(config.modules).toEqual(["finance"]);
  });

  it("cannot disable the last active module", async () => {
    await core.setup.applyTemplate({ type: "personal_finance", locale: "es", currency: "USD", timezone: "America/La_Paz" });

    await expect(core.setup.disableModule("finance")).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await core.setup.requireBusiness()).modules).toEqual(["finance"]);
  });

  it("re-enabling finance on a store that still has its finance categories does not duplicate them", async () => {
    await core.setup.applyTemplate(hardwareEs);
    await core.setup.disableModule("finance");

    const config = await core.setup.enableModule("finance");

    expect(config.modules).toContain("finance");
    expect(await core.setup.listCategories("income")).toHaveLength(3);
    expect(await core.setup.listCategories("expense")).toHaveLength(10);
    expect(await core.setup.listFields("transaction")).toHaveLength(2);
  });

  it("enabling finance on a store without a finance profile creates the income and expense categories", async () => {
    await core.setup.applyTemplate(hardwareEs);
    // Estado que los templates no producen (todos traen perfil de finanzas): se simula un negocio sin finanzas.
    await core.db.execute(sql`update setup.business set finance_profile = null, modules = array['inventory', 'sales']`);
    await core.db.execute(sql`delete from setup.categories where module in ('income', 'expense')`);
    await core.db.execute(sql`delete from setup.field_definitions where entity = 'transaction'`);

    const config = await core.setup.enableModule("finance");

    expect(config.financeProfile).toBe("business");
    expect((await core.setup.listCategories("income")).map((c) => c.name).sort()).toEqual(["Otros ingresos", "Servicios", "Ventas"]);
    expect(await core.setup.listCategories("expense")).toHaveLength(10);
    expect(await core.setup.listFields("transaction")).toHaveLength(2);
  });
});

describe("categories", () => {
  it("createCategory rejects a duplicate name regardless of case", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.createCategory({ module: "inventory", name: "HERRAMIENTAS MANUALES" })).rejects.toMatchObject({ code: "DUPLICATE" });
  });

  it("createCategory rejects a duplicate name regardless of accents", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.createCategory({ module: "inventory", name: "tornilleria y FIJACIONES" })).rejects.toMatchObject({ code: "DUPLICATE" });
  });

  it("createCategory stores a trimmed user category with its default minimum", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const category = await core.setup.createCategory({ module: "inventory", name: "  Bicicletas  ", defaultMinStock: 2 });

    expect(category).toMatchObject({ name: "Bicicletas", key: null, defaultMinStock: 2, origin: "user", module: "inventory" });
  });

  it("createCategory rejects an empty name with VALIDATION", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.createCategory({ module: "inventory", name: "   " })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("updateCategory sets and then clears the default minimum stock", async () => {
    await core.setup.applyTemplate(hardwareEs);
    const electrical = (await core.setup.findCategory("inventory", "electrical"))!;
    expect(electrical.defaultMinStock).toBe(10);

    const updated = await core.setup.updateCategory(electrical.id, { defaultMinStock: 4 });
    expect(updated.defaultMinStock).toBe(4);

    const cleared = await core.setup.updateCategory(electrical.id, { defaultMinStock: null });
    expect(cleared.defaultMinStock).toBeNull();
  });

  // Igual que createCategory: DUPLICATE (sin mayúsculas ni acentos), no el 23505 del índice único.
  it("updateCategory rejects renaming to an existing name with DUPLICATE", async () => {
    await core.setup.applyTemplate(hardwareEs);
    const plumbing = (await core.setup.findCategory("inventory", "plumbing"))!;

    await expect(core.setup.updateCategory(plumbing.id, { name: "electricidad" })).rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(core.setup.updateCategory(plumbing.id, { name: "ELECTRICIDAD" })).rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(core.setup.updateCategory(plumbing.id, { name: "   " })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await core.setup.getCategory(plumbing.id)).name).toBe("Plomería");
  });

  it("updateCategory can rename a category to another spelling of its own name, and renames it otherwise", async () => {
    await core.setup.applyTemplate(hardwareEs);
    const plumbing = (await core.setup.findCategory("inventory", "plumbing"))!;

    expect((await core.setup.updateCategory(plumbing.id, { name: "PLOMERIA" })).name).toBe("PLOMERIA");
    const renamed = await core.setup.updateCategory(plumbing.id, { name: "  Sanitarios  " });
    expect(renamed).toMatchObject({ name: "Sanitarios", key: "plumbing" });
  });
});

describe("fields", () => {
  it("addField derives a slug key from the label and stores it as a user field", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const field = await core.setup.addField({ entity: "product", label: "Código de barras", type: "text" });

    expect(field).toMatchObject({ key: "codigo_de_barras", label: "Código de barras", type: "text", origin: "user", entity: "product" });
  });

  it("addField prefixes keys that would start with a digit", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const field = await core.setup.addField({ entity: "product", label: "3D", type: "text" });

    expect(field.key).toBe("f_3d");
  });

  it("addField with type select and no options is rejected with VALIDATION", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.addField({ entity: "product", label: "Color", type: "select" })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await core.setup.listFields("product")).toHaveLength(4);
  });

  it("addField rejects a label that duplicates an existing one, ignoring case and accents", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.addField({ entity: "product", label: "MARCA", type: "text" })).rejects.toMatchObject({ code: "DUPLICATE" });
  });

  it("addField rejects a new label whose slug collides with an existing key", async () => {
    await core.setup.applyTemplate(hardwareEs);

    // "Código del proveedor" es la etiqueta de supplier_code: mismo texto sin acentos.
    await expect(core.setup.addField({ entity: "product", label: "Codigo del proveedor", type: "text" })).rejects.toMatchObject({
      code: "DUPLICATE",
    });
  });

  it("a transaction field without the finance module is rejected with MODULE_INACTIVE", async () => {
    await core.setup.applyTemplate(hardwareEs);
    await core.setup.disableModule("finance");

    await expect(core.setup.addField({ entity: "transaction", label: "Factura", type: "text" })).rejects.toMatchObject({
      code: "MODULE_INACTIVE",
      details: { module: "finance" },
    });
  });

  it("a product field without the inventory module is rejected with MODULE_INACTIVE", async () => {
    await core.setup.applyTemplate({ type: "personal_finance", locale: "es", currency: "USD", timezone: "America/La_Paz" });

    await expect(core.setup.addField({ entity: "product", label: "Marca", type: "text" })).rejects.toMatchObject({ code: "MODULE_INACTIVE" });
  });

  it("addFieldOption appends a new option once and ignores repeats that differ only by case or accents", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const added = await core.setup.addFieldOption("product", "material", "cemento");
    expect(added.options).toContain("cemento");
    const before = added.options.length;

    const again = await core.setup.addFieldOption("product", "material", "CEMÉNTO");
    expect(again.options).toHaveLength(before);
  });

  it("addFieldOption on a text field is rejected with VALIDATION", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.addFieldOption("product", "brand", "Stanley")).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("addFieldOption on an unknown field is rejected with NOT_FOUND", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.addFieldOption("product", "no_existe", "x")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("validateAttributes", () => {
  it("coerces numbers with a decimal comma, yes/no words and accents, dates and select values to canonical form", async () => {
    await core.setup.applyTemplate(hardwareEs);
    await core.setup.addField({ entity: "product", label: "Peso", type: "number" });
    await core.setup.addField({ entity: "product", label: "Importado", type: "boolean" });
    await core.setup.addField({ entity: "product", label: "Vence", type: "date" });

    const attrs = await core.setup.validateAttributes("product", {
      Peso: "3,5",
      Importado: "sí",
      Vence: "2027-03-01",
      Material: "ACERO",
    });

    expect(attrs).toEqual({ peso: 3.5, importado: true, vence: "2027-03-01", material: "acero" });
  });

  it("boolean fields accept 'no' and '0' as false", async () => {
    await core.setup.applyTemplate(hardwareEs);
    await core.setup.addField({ entity: "product", label: "Importado", type: "boolean" });

    expect(await core.setup.validateAttributes("product", { Importado: "NO" })).toEqual({ importado: false });
    expect(await core.setup.validateAttributes("product", { Importado: "0" })).toEqual({ importado: false });
  });

  it("collects every invalid value into one VALIDATION error", async () => {
    await core.setup.applyTemplate(hardwareEs);
    await core.setup.addField({ entity: "product", label: "Peso", type: "number" });
    await core.setup.addField({ entity: "product", label: "Vence", type: "date" });

    const error = await captureError(
      core.setup.validateAttributes("product", { Peso: "mucho", Vence: "01/03/2027", Material: "madera de roble" }),
    );

    expect(error.code).toBe("VALIDATION");
    expect(error.message).toContain('"Peso" must be a number.');
    expect(error.message).toContain("YYYY-MM-DD");
    expect(error.message).toContain("must be one of");
  });

  it("an unknown field is rejected with VALIDATION and the valid fields are returned in details", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const error = await captureError(core.setup.validateAttributes("product", { "Inexistente": "x" }));

    expect(error.code).toBe("VALIDATION");
    expect(error.message).toContain('Unknown field "Inexistente".');
    const fieldKeys = (error.details.fields as { key: string }[]).map((f) => f.key);
    expect(fieldKeys).toEqual(expect.arrayContaining(["brand", "material", "location", "supplier_code"]));
  });

  it("a required field that is missing is reported as VALIDATION", async () => {
    await core.setup.applyTemplate(hardwareEs);
    await core.setup.addField({ entity: "product", label: "Lote", type: "text", required: true });

    await expect(core.setup.validateAttributes("product", {})).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await core.setup.validateAttributes("product", { Lote: "L-1" })).toEqual({ lote: "L-1" });
  });

  it("variant sizes are checked against the category's size system and returned canonically", async () => {
    await core.setup.applyTemplate({ type: "clothing_store", locale: "es", currency: "USD", timezone: "America/Mexico_City" });
    const tshirts = (await core.setup.findCategory("inventory", "tshirts"))!;

    expect(await core.setup.validateAttributes("variant", { Talla: "xl", Color: "negro" }, { category: tshirts })).toEqual({
      size: "XL",
      color: "negro",
    });
    await expect(core.setup.validateAttributes("variant", { Talla: "42" }, { category: tshirts })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("settings, units and templates", () => {
  it("updateSettings accepts summary hours 0 to 23 and rejects anything outside", async () => {
    await core.setup.applyTemplate(hardwareEs);

    await expect(core.setup.updateSettings({ dailySummaryHour: 24 })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(core.setup.updateSettings({ dailySummaryHour: -1 })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await core.setup.updateSettings({ dailySummaryHour: 0 })).dailySummaryHour).toBe(0);
    expect((await core.setup.updateSettings({ dailySummaryHour: 23 })).dailySummaryHour).toBe(23);
  });

  it("updateSettings normalizes the currency and rejects an unknown timezone", async () => {
    await core.setup.applyTemplate(hardwareEs);

    expect((await core.setup.updateSettings({ currency: " eur " })).currency).toBe("EUR");
    await expect(core.setup.updateSettings({ timezone: "Mars/Olympus" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("addUnit appends a unit once, ignoring case", async () => {
    await core.setup.applyTemplate(hardwareEs);

    const first = await core.setup.addUnit("Docena");
    expect(first.units).toContain("Docena");
    const second = await core.setup.addUnit("DOCENA");
    expect(second.units.filter((u) => u.toLowerCase() === "docena")).toHaveLength(1);
  });

  it("previewTemplate returns the template in the requested language without touching the database", () => {
    const preview = core.setup.previewTemplate("hardware_store", "en");

    expect(preview.name).toBe("Hardware store");
    expect(preview.modules).toEqual(["inventory", "sales", "finance"]);
    expect(preview.inventory?.categories[0]).toMatchObject({ key: "hand_tools", name: "Hand tools", defaultMinStock: 3 });
    expect(preview.finance?.income.map((c) => c.name)).toEqual(["Sales", "Services", "Other income"]);
    expect(preview.paymentMethods).toEqual(["Cash", "Card", "Bank transfer", "QR"]);
  });
});
