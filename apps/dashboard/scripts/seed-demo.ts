/**
 * Datos de demostración: una ferretería con dos semanas de historia, para ver el dashboard
 * con vida sin esperar al agente. Usa las mismas funciones de negocio que el agente.
 *
 *   SEED_DATABASE_URL=postgres://eveproy:eveproy@localhost:5433/eveproy_demo node scripts/seed-demo.ts --reset
 *
 * --reset borra y recrea la base indicada (solo si su nombre contiene "demo").
 */
import { createCore, localDateParts } from "@eveproy/core";
import { runMigrations } from "@eveproy/core/migrate";
import pg from "pg";

const url = process.env.SEED_DATABASE_URL;
if (!url) throw new Error("SEED_DATABASE_URL is required.");
const dbName = new URL(url).pathname.slice(1);
const TZ = "America/La_Paz";

if (process.argv.includes("--reset")) {
  if (!dbName.includes("demo")) throw new Error(`Refusing to reset "${dbName}": the name must contain "demo".`);
  const admin = new pg.Client({ connectionString: url.replace(/\/[^/]+$/, "/postgres") });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();
}
await runMigrations(url);

const core = createCore({ databaseUrl: url, poolSize: 3 });
const { setup, inventory, sales, finance, db } = core;

// Generador determinista: la demo se ve igual cada vez.
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)]!;

await setup.applyTemplate({ type: "hardware_store", locale: "es", currency: "BOB", timezone: TZ, name: "Ferretería Don Pepe" });

const catalog = [
  { name: "Martillo de uña 16 oz", category: "Herramientas manuales", unit: "unidad", price: 65, cost: 42, stock: 26, attributes: { brand: "Stanley", material: "acero" } },
  { name: "Destornillador plano 1/4", category: "Herramientas manuales", unit: "unidad", price: 18, cost: 10, stock: 40, attributes: { brand: "Truper", material: "acero" } },
  { name: "Alicate universal 8", category: "Herramientas manuales", unit: "unidad", price: 48, cost: 30, stock: 2, attributes: { brand: "Truper", material: "acero" } },
  { name: "Taladro percutor 650W", category: "Herramientas eléctricas", unit: "unidad", price: 420, cost: 310, stock: 4, attributes: { brand: "Bosch" } },
  { name: "Tornillo autorroscante", category: "Tornillería y fijaciones", unit: "caja", price: 22, cost: 12, attributes: { material: "galvanizado" }, variants: [
    { options: { size: '1"' }, stock: 90 },
    { options: { size: '1 1/2"' }, stock: 80 },
    { options: { size: '2"' }, stock: 70 },
  ] },
  { name: "Pintura látex blanco", category: "Pinturas y accesorios", unit: "galón", price: 95, cost: 68, stock: 18, attributes: { brand: "Monopol" } },
  { name: "Rodillo de pintura 9", category: "Pinturas y accesorios", unit: "unidad", price: 28, cost: 16, stock: 14 },
  { name: "Cable eléctrico 2.5 mm", category: "Electricidad", unit: "metro", price: 6.5, cost: 4, stock: 300, attributes: { material: "cobre" } },
  { name: "Foco LED 12W", category: "Electricidad", unit: "unidad", price: 15, cost: 8, stock: 45 },
  { name: "Tubo PVC 1/2", category: "Plomería", unit: "unidad", price: 24, cost: 15, stock: 34, attributes: { material: "PVC" } },
  { name: "Llave de paso 1/2", category: "Plomería", unit: "unidad", price: 38, cost: 22, stock: 14, attributes: { material: "bronce" } },
  { name: "Cemento 50 kg", category: "Construcción", unit: "bolsa", price: 58, cost: 49, stock: 40 },
  { name: "Silicona transparente", category: "Adhesivos y selladores", unit: "unidad", price: 26, cost: 15, stock: 8 },
  { name: "Guantes de trabajo", category: "Seguridad (EPP)", unit: "par", price: 20, cost: 11, stock: 12 },
];

const products: Awaited<ReturnType<typeof inventory.createProduct>>[] = [];
for (const item of catalog) products.push(await inventory.createProduct(item));
const variants = products.flatMap((p) => p.variants.map((v) => ({ product: p, variant: v })));
const sellable = variants.filter(({ product }) => !product.name.startsWith("Taladro"));

const { date: today, hour: nowHour } = localDateParts(new Date(), TZ);
const dayOffset = (offset: number) => {
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - offset)).toISOString().slice(0, 10);
};
const at = (day: string, hour: number, minute: number) => `${day} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`;

// Compras de hace 20 días: cada producto queda con su proveedor (así /pedido arma un pedido por proveedor).
// El stock inicial de esos productos ya descuenta lo comprado: el resultado es el mismo stock de siempre.
const earlier = [
  { supplier: "Importadora El Sol", invoiceNumber: "ES-3310", lines: [[2, 2, 29], [10, 10, 22], [13, 12, 11]] },
  { supplier: "Distribuidora Ferrosur", invoiceNumber: "F-00790", lines: [[6, 6, 16], [12, 12, 15]] },
] as const;
for (const order of earlier) {
  const recorded = await inventory.recordPurchase({
    supplier: order.supplier,
    invoiceNumber: order.invoiceNumber,
    occurredOn: dayOffset(20),
    paymentMethod: "Transferencia",
    lines: order.lines.map(([index, quantity, unitCost]) => ({ variantId: products[index]!.variants[0]!.id, quantity, unitCost })),
  });
  for (const [index, quantity] of order.lines) products[index]!.variants[0]!.stock += quantity;
  await db.execute(`update activity.activity_log set created_at = '${at(dayOffset(20), 10, 30)}'::timestamp at time zone '${TZ}' where data->>'purchaseId' = '${recorded.id}'`);
}

// Compra de reposición hace 12 días.
const purchase = await inventory.recordPurchase({
  supplier: "Distribuidora Ferrosur",
  invoiceNumber: "F-00821",
  occurredOn: dayOffset(12),
  paymentMethod: "Transferencia",
  lines: [
    { variantId: products[5]!.variants[0]!.id, quantity: 12, unitCost: 68 },
    { variantId: products[11]!.variants[0]!.id, quantity: 30, unitCost: 49 },
    { variantId: products[7]!.variants[0]!.id, quantity: 200, unitCost: 4 },
  ],
});
await db.execute(`update activity.activity_log set created_at = '${at(dayOffset(12), 9, 15)}'::timestamp at time zone '${TZ}' where data->>'purchaseId' = '${purchase.id}'`);

// Ventas: 14 días con más movimiento hacia el fin de semana.
for (let offset = 13; offset >= 0; offset--) {
  const day = dayOffset(offset);
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  // Horario de atención 8:00-20:00; hoy, solo las horas que ya pasaron.
  const closeHour = offset === 0 ? Math.min(nowHour, 20) : 20;
  const count = closeHour <= 8 ? 0 : Math.max(1, Math.round((weekday === 6 ? 7 : weekday === 0 ? 2 : 4) * (0.6 + rand() * 0.8)));
  // Horas ordenadas: el número de venta crece con la hora, como en la vida real.
  const times = Array.from({ length: count }, () => (8 + Math.floor(rand() * (closeHour - 8))) * 60 + Math.floor(rand() * 60)).sort((a, b) => a - b);
  for (let i = 0; i < count; i++) {
    const lineCount = 1 + Math.floor(rand() * 3);
    const lines = new Map<string, number>();
    for (let j = 0; j < lineCount; j++) {
      const { variant, product } = pick(sellable);
      const qty = product.unit === "metro" ? 5 + Math.floor(rand() * 20) : 1 + Math.floor(rand() * 3);
      if (variant.stock > qty + (lines.get(variant.id) ?? 0)) lines.set(variant.id, (lines.get(variant.id) ?? 0) + qty);
    }
    if (lines.size === 0) continue;
    try {
      const { sale } = await sales.createSale({
        lines: [...lines].map(([variantId, quantity]) => ({ variantId, quantity })),
        paymentMethod: pick(["Efectivo", "Efectivo", "QR", "Tarjeta"]),
      });
      const when = `'${at(day, Math.floor(times[i]! / 60), times[i]! % 60)}'::timestamp at time zone '${TZ}'`;
      await db.execute(`update sales.sales set created_at = ${when} where id = '${sale.id}'`);
      await db.execute(`update finance.transactions set occurred_on = '${day}' where source = 'sale' and source_id = '${sale.id}'`);
      await db.execute(`update activity.activity_log set created_at = ${when} where data->>'saleId' = '${sale.id}'`);
    } catch {
      // Sin stock suficiente: se omite, igual que haría el agente.
    }
    for (const v of variants) v.variant.stock = (await inventory.getVariant(v.variant.id)).variant.stock;
  }
}

// Gastos del mes.
const monthStart = `${today.slice(0, 7)}-01`;
for (const [category, amount, description, day] of [
  ["Alquiler", 2500, "Alquiler del local", monthStart],
  ["Servicios básicos", 340, "Luz y agua", dayOffset(Math.min(5, Number(today.slice(8)) - 1))],
  ["Sueldos", 1800, "Ayudante (quincena)", dayOffset(Math.min(2, Number(today.slice(8)) - 1))],
  ["Transporte y fletes", 120, "Flete de cemento", dayOffset(Math.min(4, Number(today.slice(8)) - 1))],
] as const) {
  if (day < monthStart) continue;
  const tx = await finance.recordTransaction({ kind: "expense", category, amount, description, occurredOn: day, paymentMethod: "Transferencia" });
  await db.execute(`update activity.activity_log set created_at = '${at(day, 10, 0)}'::timestamp at time zone '${TZ}' where data->>'transactionId' = '${tx.id}'`);
}

// Lo del dueño: un retiro que va a su meta de ahorro, pendientes del día y algo que pidió recordar.
const drawDay = dayOffset(Math.min(3, Number(today.slice(8)) - 1));
await finance.createSavingsGoal({ name: "Moto", target: 5000, deadline: `${Number(today.slice(0, 4)) + 1}-03-31` });
await finance.recordOwnerDraw({ amount: 1200, description: "Sueldo del dueño", goal: "Moto", occurredOn: drawDay });
await db.execute(`update activity.activity_log set created_at = '${at(drawDay, 19, 0)}'::timestamp at time zone '${TZ}' where type = 'draw.recorded'`);
const { assistant } = core;
await assistant.addNote({ text: "Llamar a Ferrosur por el pedido de cemento", dueOn: today, dueTime: "16:00", remind: false });
await assistant.addNote({ text: "Pagar la patente municipal", dueOn: dayOffset(1) });
await assistant.addNote({ text: "Revisar el stock de pinturas", recurrence: { freq: "weekly", weekdays: [1] } });
await assistant.addNote({ text: "Recoger a Sofía del colegio", scope: "personal", dueOn: today, dueTime: "17:30", remind: false });
await assistant.remember({ text: "Los sábados cierro a las 14:00." });

// Historia coherente en el feed: la configuración inicial al comienzo y cada alerta de stock
// a la hora de la venta que la provocó.
await db.execute(`update activity.activity_log set created_at = '${at(dayOffset(14), 8, 0)}'::timestamp at time zone '${TZ}' + (id || ' seconds')::interval
  where id < (select min(id) from activity.activity_log where type in ('purchase.recorded', 'sale.created'))`);
await db.execute(`update activity.activity_log a set created_at = coalesce((select b.created_at from activity.activity_log b
  where b.id < a.id and b.type = 'sale.created' order by b.id desc limit 1), a.created_at) where a.type in ('stock.low', 'business.settings_updated')
  and a.id > (select min(id) from activity.activity_log where type = 'sale.created')`);

const summary = await inventory.summary();
console.log(`Seeded "${dbName}": ${summary.productCount} products, ${summary.lowStockCount} low-stock variants.`);
await core.close();
