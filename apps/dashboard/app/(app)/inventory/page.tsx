import { connection } from "next/server";
import { redirect } from "next/navigation";
import { ExportButton } from "@/components/export-button.tsx";
import { InventoryView, type InventoryProduct } from "@/components/inventory-view.tsx";
import { loadInventory } from "@/lib/data.ts";
import { t } from "@/lib/i18n.ts";

type SearchParams = Promise<{ category?: string; low?: string }>;

/**
 * Las columnas salen de la configuración: los campos de producto que tenga el negocio
 * (los de la plantilla y los que el agente agregó después) aparecen aquí sin tocar código.
 */
export default async function InventoryPage({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const data = await loadInventory();
  if (!data) redirect("/");
  const { category, low } = await searchParams;
  const { business, categories, productFields, products, summary, daysLeft } = data;
  const d = t(business.locale);

  const rows: InventoryProduct[] = products.map((p) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    categoryId: p.category.id,
    categoryName: p.category.name,
    attributes: Object.fromEntries(productFields.map((f) => [f.key, formatAttribute(p.attributes[f.key], business.locale)])),
    variants: p.variants.map((v) => ({
      id: v.id,
      label: v.label === "Única" || v.label === "Default" ? null : v.label,
      stock: v.stock,
      minStock: v.minStock,
      price: v.price,
      cost: v.cost,
      isLow: v.isLow,
      daysLeft: daysLeft[v.id] ?? null,
    })),
  }));

  return (
    <div className="space-y-3 sm:space-y-6">
      <div className="flex items-center justify-between gap-3 px-1 sm:px-0">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">{d.inventory}</h1>
        <ExportButton
          report="inventory"
          labels={{ download: d.excel, toChat: d.excel, sending: d.excelSending, sent: d.excelSent, failed: d.excelFailed }}
        />
      </div>
      <InventoryView
        products={rows}
        categories={categories.map((c) => ({ id: c.id, name: c.name }))}
        fields={productFields.map((f) => ({ key: f.key, label: f.label }))}
        summary={{ products: summary.productCount, valueAtPrice: summary.valueAtPrice, valueAtCost: summary.valueAtCost }}
        initialCategory={category ?? null}
        initialLow={low === "1"}
        currency={business.currency}
        locale={business.locale}
      />
    </div>
  );
}

function formatAttribute(value: unknown, locale: string): string {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? (locale === "es" ? "Sí" : "Yes") : "No";
  return String(value);
}
