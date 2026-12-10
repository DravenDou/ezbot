import { money, quantity } from "@/lib/format.ts";

export type Tone = "sale" | "purchase" | "money" | "stock" | "warning" | "config" | "void";

type D = Record<string, any>;

/** "Única"/"Default" es la variante implícita de un producto sin variantes: no se muestra. */
const variantSuffix = (label: unknown) => (label && label !== "Única" && label !== "Default" ? ` · ${label}` : "");

/** Convierte un evento de dominio en una línea legible, en el idioma del negocio. */
export function describeEvent(type: string, data: D, locale: string, currency: string): { text: string; tone: Tone } {
  const es = locale === "es";
  const m = (n: unknown) => money(Number(n ?? 0), currency, locale);
  switch (type) {
    case "business.configured":
      return { text: es ? `Negocio configurado (${(data.modules ?? []).join(", ")}) en ${data.currency}` : `Business set up (${(data.modules ?? []).join(", ")}) in ${data.currency}`, tone: "config" };
    case "business.settings_updated":
      return { text: es ? `Configuración actualizada: ${Object.keys(data.changes ?? {}).join(", ")}` : `Settings updated: ${Object.keys(data.changes ?? {}).join(", ")}`, tone: "config" };
    case "module.enabled":
      return { text: es ? `Módulo activado: ${data.module}` : `Module enabled: ${data.module}`, tone: "config" };
    case "module.disabled":
      return { text: es ? `Módulo desactivado: ${data.module}` : `Module disabled: ${data.module}`, tone: "config" };
    case "category.created":
      return { text: es ? `Nueva categoría: ${data.name}` : `New category: ${data.name}`, tone: "config" };
    case "category.updated":
      return { text: es ? `Categoría actualizada: ${data.name}` : `Category updated: ${data.name}`, tone: "config" };
    case "field.added":
      return { text: es ? `Nuevo campo: ${data.label}` : `New field: ${data.label}`, tone: "config" };
    case "field.option_added":
      return { text: es ? `Nueva opción "${data.option}" en ${data.key}` : `New option "${data.option}" in ${data.key}`, tone: "config" };
    case "product.created":
      return { text: es ? `Producto creado: ${data.name}${data.variantCount > 1 ? ` (${data.variantCount} variantes)` : ""}` : `Product created: ${data.name}${data.variantCount > 1 ? ` (${data.variantCount} variants)` : ""}`, tone: "stock" };
    case "product.updated":
      return { text: es ? `Producto actualizado: ${data.name}` : `Product updated: ${data.name}`, tone: "stock" };
    case "prices.changed": {
      const how =
        data.basis === "cost"
          ? es
            ? `costo + ${data.percent ?? 0}%`
            : `cost + ${data.percent ?? 0}%`
          : [data.percent ? `${data.percent > 0 ? "+" : ""}${data.percent}%` : "", data.amount ? `${data.amount > 0 ? "+" : "−"}${m(Math.abs(data.amount))}` : ""]
              .filter(Boolean)
              .join(" ") || (es ? "redondeo" : "rounding");
      const scope = data.scope ? ` · ${data.scope}` : "";
      return { text: es ? `Precios actualizados: ${data.count} (${how})${scope}` : `Prices updated: ${data.count} (${how})${scope}`, tone: "stock" };
    }
    case "stock.adjusted": {
      const sign = data.delta > 0 ? "+" : "";
      return { text: `${data.productName}${variantSuffix(data.variantLabel)}: ${sign}${quantity(data.delta, locale)} → ${quantity(data.stockAfter, locale)}${data.reason ? ` (${data.reason})` : ""}`, tone: "stock" };
    }
    case "stock.low":
      return { text: es ? `Stock bajo: ${data.productName}${variantSuffix(data.variantLabel)} (${quantity(data.stock, locale)} / mín. ${quantity(data.minStock, locale)})` : `Low stock: ${data.productName}${variantSuffix(data.variantLabel)} (${quantity(data.stock, locale)} / min ${quantity(data.minStock, locale)})`, tone: "warning" };
    case "purchase.recorded":
      return { text: es ? `Compra${data.supplier ? ` a ${data.supplier}` : ""}: ${data.lineCount} líneas · ${m(data.total)}` : `Purchase${data.supplier ? ` from ${data.supplier}` : ""}: ${data.lineCount} lines · ${m(data.total)}`, tone: "purchase" };
    case "purchase.voided":
      return { text: es ? `Compra anulada · ${m(data.total)}` : `Purchase voided · ${m(data.total)}`, tone: "void" };
    case "sale.created": {
      const items = (data.lines ?? []).map((l: D) => `${quantity(l.quantity, locale)} ${l.productName}`).join(", ");
      return { text: `${es ? "Venta" : "Sale"} #${data.number}: ${items} · ${m(data.total)}${data.paymentMethod ? ` (${data.paymentMethod})` : ""}`, tone: "sale" };
    }
    case "sale.voided":
      return { text: es ? `Venta #${data.number} anulada · ${m(data.total)}` : `Sale #${data.number} voided · ${m(data.total)}`, tone: "void" };
    case "transaction.recorded":
      return {
        text: `${data.kind === "income" ? (es ? "Ingreso" : "Income") : es ? "Gasto" : "Expense"} · ${data.categoryName}: ${m(data.amount)}${data.description ? ` (${data.description})` : ""}`,
        tone: "money",
      };
    case "recurring.added":
      return {
        text: es
          ? `Nuevo gasto fijo: ${data.description} · ${m(data.amount)} ${data.frequency === "weekly" ? "cada semana" : "cada mes"}`
          : `New fixed expense: ${data.description} · ${m(data.amount)} ${data.frequency === "weekly" ? "every week" : "every month"}`,
        tone: "money",
      };
    case "recurring.cancelled":
      return { text: es ? `Gasto fijo cancelado: ${data.description}` : `Fixed expense cancelled: ${data.description}`, tone: "void" };
    case "draw.recorded":
      return {
        text: es
          ? `Retiro del dueño · ${m(data.amount)}${data.goal ? ` → ${data.goal}` : ""}`
          : `Owner withdrawal · ${m(data.amount)}${data.goal ? ` → ${data.goal}` : ""}`,
        tone: "money",
      };
    case "draw.voided":
      return { text: es ? `Retiro anulado · ${m(data.amount)}` : `Withdrawal voided · ${m(data.amount)}`, tone: "void" };
    case "transaction.voided":
      return { text: es ? `Movimiento anulado · ${m(data.amount)}` : `Movement voided · ${m(data.amount)}`, tone: "void" };
    default:
      return { text: type, tone: "config" };
  }
}
